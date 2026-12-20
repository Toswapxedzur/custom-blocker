// Vault Classifier YouTube collection adapter.
//
// This adapter is independent from ordinary platform feed matching. It reads
// only rendered DOM values, asks the paired local app through the authenticated
// shared Vault bridge, and fails closed on any missing evidence, selector drift,
// or transport error.
(function () {
  "use strict";
  if (window.__vaultClassifierYouTube) return;
  window.__vaultClassifierYouTube = true;
  const C = globalThis.VaultClassifierExtensionContract;
  const TagUI = globalThis.VaultClassifierTagUI;
  if (!C || typeof C.youtubeVideoIDFromURL !== "function") return;

  // The same cards the feed filters act on (platform-profiles.js, loaded
  // first in this isolated world).
  const CARD_SELECTOR = PLATFORM_PROFILES.youtube.feed.cardSelectors.join(",");
  // Title element across the old renderers and the new lockup components. The
  // pill anchors after whichever matches first.
  const TITLE_SELECTORS = [
    "#video-title",
    "a#video-title-link",
    "a#video-title",
    ".yt-lockup-metadata-view-model__title",
    "h3.yt-lockup-metadata-view-model__heading a",
    "yt-lockup-metadata-view-model h3",
    "h3 a",
    "#content-text",
    "#content #content-text"
  ];
  const PLATFORM = "youtube";
  const POST_SELECTOR = "ytd-post-renderer, ytd-backstage-post-thread-renderer, ytd-backstage-post-renderer";
  const POST_CAPTIONS = "#home-content-text, #content-text";
  const POST_NESTED = "#attachment, #shared-post, #comments, ytd-comment-thread-renderer, ytd-comment-view-model, ytd-comment-renderer";
  // YouTube often inserts an author image element before assigning its source.
  // Observe every supported lazy-image attribute so a source icon URL reaches the
  // local cache as soon as the feed finishes rendering it.
  const SOURCE_ICON_ATTRIBUTES = Object.freeze([
    "src", "srcset", "data-src", "data-lazy-src", "data-original", "data-srcset"
  ]);
  let collectionEnabled = false;
  // Tagging can be off while collection stays on (tagging schedule / pause):
  // cards are still collected for History but never sent for tags.
  let taggingEnabled = false;
  let evidencePolicy = null;
  let pageTimer = null;
  let activePage = null;
  const watchHeadings = new WeakMap();
  const feedHeadings = new WeakMap();
  // Only waiting cards are held, until the timer or an interrupted render.
  const pendingHeadings = new Map();
  // Reusing the same title is ambiguous while a lockup hydrates. Re-read
  // the live DOM once it settles, even when the titles really are identical.
  const SAME_TITLE_SETTLE_MS = 2500;
  function stableReusedTitle(card, entryID, title) {
    const candidate = pendingHeadings.get(card);
    if (candidate?.entryID === entryID && candidate.title === title) {
      return candidate.ready;
    }
    const next = { entryID, title, ready: false };
    pendingHeadings.set(card, next);
    setTimeout(() => {
      if (pendingHeadings.get(card) !== next) return;
      if (card.isConnected && collectionEnabled) {
        next.ready = true;
        collectCard(card);
      }
      if (pendingHeadings.get(card) === next) pendingHeadings.delete(card);
    }, SAME_TITLE_SETTLE_MS);
    return false;
  }
  let collectionEpoch = 0;
  let lastWatchEvidenceFailure = "missing-watch-root";
  let sourceIconDebugEnabled = false;
  let resolveSourceIconDebugSettings;
  let sourceIconDebugSettingsResolved = false;
  const sourceIconDebugSettingsReady = new Promise((resolve) => {
    resolveSourceIconDebugSettings = resolve;
  });
  // Short-lived in-page de-duplication only. The opted-in Vault Classifier
  // dataset is the sole retained collection store; these identifiers expire so
  // an open tab does not turn into a durable browser-side cache.
  const collectedEntryIDs = new Map();
  const COLLECTION_DEDUPLICATION_MS = 5 * 60 * 1000;
  const MAX_COLLECTED_ENTRY_IDS = 128;
  const reportedDiagnostics = new Set();
  const reportedSourceIconDebugStages = new Set();

  // Source-icon diagnosis stays local to DevTools and is available only through
  // the extension's existing Debug mode. The fixed stage tokens deliberately
  // omit rendered text, creator IDs, URLs, and image data.
  function applySourceIconDebugSettings(settings) {
    sourceIconDebugEnabled = settings?.debugMode === true;
  }

  function resolveSourceIconDebugSettingsOnce(settings) {
    if (sourceIconDebugSettingsResolved) return;
    sourceIconDebugSettingsResolved = true;
    applySourceIconDebugSettings(settings);
    // This fixed token confirms that Debug mode was available before the
    // first collection scan, without disclosing any rendered page data.
    if (sourceIconDebugEnabled) reportSourceIconDebug("debug-ready");
    resolveSourceIconDebugSettings();
  }

  function reportSourceIconDebug(stage, dedupeID = "") {
    if (!sourceIconDebugEnabled || typeof stage !== "string") return;
    const key = `${stage}:${dedupeID}`;
    if (reportedSourceIconDebugStages.has(key)) return;
    reportedSourceIconDebugStages.add(key);
    while (reportedSourceIconDebugStages.size > MAX_COLLECTED_ENTRY_IDS) {
      reportedSourceIconDebugStages.delete(reportedSourceIconDebugStages.values().next().value);
    }
    try {
      console.debug("[VaultClassifier:source-icon]", stage);
    } catch (_) {}
  }

  try {
    if (typeof chrome.storage?.local?.get !== "function") {
      resolveSourceIconDebugSettingsOnce();
    } else {
      const deadline = setTimeout(() => resolveSourceIconDebugSettingsOnce(), 250);
      chrome.storage.local.get("globalSettings", (stored) => {
        clearTimeout(deadline);
        resolveSourceIconDebugSettingsOnce(stored?.globalSettings);
      });
    }
  } catch (_) {
    resolveSourceIconDebugSettingsOnce();
  }

  // Diagnostics are deliberately fixed pipeline tokens. They never carry
  // titles, URLs, creator names, IDs, or any other rendered page content.
  function reportDiagnostic(event, detail) {
    const key = `${event}:${detail || ""}`;
    if (reportedDiagnostics.has(key)) return;
    reportedDiagnostics.add(key);
    try {
      chrome.runtime.sendMessage({
        type: "vault-classifier-diagnostic",
        platform: PLATFORM,
        event,
        ...(detail ? { detail } : {})
      }, () => void chrome.runtime.lastError);
    } catch (_) {}
  }

  function compactText(value, maximum) {
    if (typeof value !== "string") return null;
    const output = value.replace(/\s+/g, " ").trim();
    return output && output.length <= maximum ? output : null;
  }

  function selectorElement(root, selectors) {
    if (!root || typeof root.querySelector !== "function") return null;
    for (const selector of selectors) {
      const element = root.querySelector(selector);
      if (element) return element;
    }
    return null;
  }

  function selectorText(root, selectors, maximum) {
    const element = selectorElement(root, selectors);
    return compactText(element && element.textContent, maximum);
  }

  function findVideoID(root) {
    return C.youtubeCardVideo(root, location.href)?.id || null;
  }

  function isPost(root) {
    return root.matches(POST_SELECTOR) || Boolean(root.querySelector(POST_SELECTOR));
  }

  // A thread can contain a video, a quoted post, and comments with their own
  // #content-text, author and links. None identify the surrounding post.
  function isPostPart(element) {
    return !element.closest(POST_NESTED) && element.closest(CARD_SELECTOR)?.matches(POST_SELECTOR);
  }

  function findPostID(root) {
    for (const link of root.querySelectorAll('a[href*="/post/"]')) {
      if (link.closest(POST_CAPTIONS) || !isPostPart(link)) continue;
      try {
        const url = new URL(link.getAttribute("href"), location.href);
        if (url.protocol !== "https:" || !/(^|\.)youtube\.com$/i.test(url.hostname)) continue;
        const match = url.pathname.match(/^\/post\/([A-Za-z0-9_-]{3,128})\/?$/);
        if (match) return match[1];
      } catch (_) {}
    }
    return null;
  }

  function isAdvertisement(root) {
    if (!root || typeof root.matches !== "function") return false;
    const selectors = [
      "ytd-ad-slot-renderer",
      "ytd-promoted-video-renderer",
      "ytd-promoted-sparkles-web-renderer",
      "ytd-in-feed-ad-layout-renderer",
      "[is-ad]",
      "[is-promoted]"
    ].join(",");
    return root.matches(selectors) || Boolean(root.closest(selectors)) || Boolean(root.querySelector(selectors));
  }

  function cardEntryType(card, metadataLine) {
    const shortSelector = "ytd-reel-item-renderer, yt-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2";
    if (card.matches(shortSelector) || card.querySelector(shortSelector)
      || card.querySelector('a[href*="/shorts/"]')) return "short";
    const badges = Array.from(card.querySelectorAll("ytd-badge-supported-renderer, #badges, [aria-label]"))
      .map((element) => compactText(element.textContent || element.getAttribute("aria-label"), 128))
      .filter(Boolean).slice(0, 16);
    if (card.querySelector('a[href*="/live/"]')
      || [...(metadataLine || []), ...badges].some((value) => /\blive\b/i.test(value))) return "live";
    return "video";
  }

  function findSource(root, post = false) {
    const fallbackName = () => post ? null : selectorText(root, [
      "#channel-name #text",
      "ytd-channel-name #text",
      "#owner #text",
      "ytd-video-owner-renderer #text",
      "#byline #text"
    ], 256);
    const matchLink = (selectors, pattern, idForMatch) => {
      let firstMatch = null;
      for (const selector of selectors) {
        for (const link of root.querySelectorAll(selector)) {
          if (post && (!isPostPart(link) || link.closest(POST_CAPTIONS))) continue;
          const href = link.getAttribute("href") || "";
          const match = href.match(pattern);
          if (!match) continue;
          const candidate = {
            id: idForMatch(match),
            // A generic /channel/.../videos link is often the channel-nav
            // item "Videos", not the creator label. Prefer the nearby owner
            // text whenever the card exposes it.
            name: fallbackName() || compactText(link.textContent, 256),
            url: creatorURL(href),
            link
          };
          if (candidate.name) return candidate;
          if (!firstMatch) firstMatch = candidate;
        }
      }
      return firstMatch;
    };
    const channel = matchLink([
      "#channel-name a[href*='/channel/UC']",
      "ytd-channel-name a[href*='/channel/UC']",
      "#owner a[href*='/channel/UC']",
      "ytd-video-owner-renderer a[href*='/channel/UC']",
      "a[href*='/channel/UC']"
    ], /\/channel\/(UC[0-9A-Za-z_-]{22})(?:[/?#]|$)/, (match) => `youtube:channel:${match[1]}`);
    const handle = matchLink([
      "#channel-name a[href]",
      "ytd-channel-name a[href]",
      "#owner a[href]",
      "ytd-video-owner-renderer a[href]",
      "a[href^='/@']",
      "a[href*='youtube.com/@']"
    ], /\/(\@[^/?#]+)/, (match) => `youtube:handle:${match[1].toLowerCase()}`);
    const primary = channel || handle;
    if (!primary) return { id: null, name: fallbackName(), url: null, aliases: [] };
    // The same owner exposes both a channel/UC and an @handle link. Record the
    // non-primary form as an alias so the native side can union a creator's
    // identity forms and resolve its tags no matter which surface is viewed.
    const aliases = [];
    if (channel && handle && channel.id !== handle.id) {
      aliases.push(primary === channel ? handle.id : channel.id);
    }
    return { ...primary, aliases };
  }

  function creatorURL(value) {
    if (typeof value !== "string" || !value) return null;
    try {
      const url = new URL(value, location.href);
      return url.protocol === "https:" && /(^|\.)youtube\.com$/i.test(url.hostname) && url.href.length <= 512
        ? url.href
        : null;
    } catch (_) {
      return null;
    }
  }

  function imageURLFrom(element) {
    if (!element?.getAttribute) return null;
    for (const attribute of ["src", "data-src", "data-lazy-src", "data-original"]) {
      const value = element.getAttribute(attribute);
      if (value) return value;
    }
    const srcset = element.getAttribute("srcset") || element.getAttribute("data-srcset");
    if (!srcset) return null;
    const firstSource = srcset.split(",")[0]?.trim().split(/\s+/)[0];
    return firstSource || null;
  }

  function creatorIDFromURL(value) {
    const url = creatorURL(value);
    if (!url) return null;
    try {
      const pathname = new URL(url).pathname;
      const channel = pathname.match(/^\/channel\/(UC[0-9A-Za-z_-]{22})(?:\/|$)/);
      if (channel) return `youtube:channel:${channel[1]}`;
      const handle = pathname.match(/^\/(\@[^/?#]+)/);
      return handle ? `youtube:handle:${handle[1].toLowerCase()}` : null;
    } catch (_) {
      return null;
    }
  }

  function sourceIconURL(root, source, post = false) {
    if (!root || !source?.id || typeof C.isTrustedSourceIconURL !== "function") {
      reportSourceIconDebug("source-missing");
      return null;
    }
    const authorAnchors = [];
    const authorImages = [];
    const addAuthorImages = (container) => {
      for (const image of container?.querySelectorAll?.("img") || []) {
        if (!authorImages.includes(image)) authorImages.push(image);
      }
    };
    const linkMatchesSource = (link) => creatorIDFromURL(link?.getAttribute?.("href")) === source.id;
    if (source.link) authorAnchors.push(source.link);
    // YouTube deliberately labels the rendered channel image with
    // #avatar-link. Restricting this search to the verified item/watch root
    // excludes video thumbnails and comments while allowing a handle avatar
    // link to differ from an adjacent /channel/UC creator link.
    for (const link of root.querySelectorAll?.("a#avatar-link[href]") || []) {
      if (post && (!isPostPart(link) || link.closest(POST_CAPTIONS))) continue;
      if (!authorAnchors.includes(link)) authorAnchors.push(link);
    }
    // Current YouTube feed cards use a separate, unlabelled creator link for
    // the image. It is usable only when it resolves to the exact creator that
    // was already verified from the card's text/owner link.
    for (const link of root.querySelectorAll?.("a[href]") || []) {
      if (post && (!isPostPart(link) || link.closest(POST_CAPTIONS))) continue;
      if (!authorAnchors.includes(link) && linkMatchesSource(link)) {
        authorAnchors.push(link);
      }
    }
    for (const authorAnchor of authorAnchors) addAuthorImages(authorAnchor);
    // Modern YouTube video cards render the verified creator avatar as an
    // unlinked yt-avatar-shape. It is still safe to collect only when the
    // immediately owning metadata component contains a link for the exact
    // creator we already resolved from that card.
    for (const image of root.querySelectorAll?.("yt-lockup-metadata-view-model yt-avatar-shape img") || []) {
      if (post) continue;
      const metadata = image.closest?.("yt-lockup-metadata-view-model");
      if ([...metadata?.querySelectorAll?.("a[href]") || []].some(linkMatchesSource) && !authorImages.includes(image)) {
        authorImages.push(image);
      }
    }
    let sawImage = false;
    let sawUntrustedURL = false;
    for (const image of authorImages) {
      sawImage = true;
      const rawURL = imageURLFrom(image);
      if (!C.isTrustedSourceIconURL(PLATFORM, rawURL, location.href)) {
        if (rawURL) sawUntrustedURL = true;
        continue;
      }
      try {
        const url = new URL(rawURL, location.href);
        url.hash = "";
        if (url.href.length <= 512) {
          reportSourceIconDebug("source-ready");
          return url.href;
        }
      } catch (_) {}
    }
    reportSourceIconDebug(sawUntrustedURL ? "source-untrusted" : (sawImage ? "source-pending" : "image-missing"));
    return null;
  }

  function isChannelPage() {
    return /^\/(@|channel\/|c\/|user\/)/.test(location.pathname || "");
  }

  // On a channel/author page every listed video is by the page owner, whose
  // identity is in the URL and canonical link (cards there omit the redundant
  // per-card channel link). Prefer the channel/UC form to match findSource, and
  // record the @handle as an alias when both are known.
  function pageChannelSource() {
    if (!isChannelPage()) return null;
    const canonical = document.querySelector('link[rel="canonical"]');
    const values = [location.pathname, location.href, canonical && canonical.getAttribute("href")];
    let handleID = null;
    let channelID = null;
    for (const value of values) {
      if (typeof value !== "string") continue;
      if (!handleID) { const match = value.match(/\/(@[^/?#]+)/); if (match) handleID = `youtube:handle:${match[1].toLowerCase()}`; }
      if (!channelID) { const match = value.match(/\/channel\/(UC[0-9A-Za-z_-]{22})/); if (match) channelID = `youtube:channel:${match[1]}`; }
    }
    const id = channelID || handleID;
    if (!id) return null;
    const aliases = [];
    if (channelID && handleID) aliases.push(id === channelID ? handleID : channelID);
    return { id, name: "", url: creatorURL(location.href), link: null, aliases };
  }

  // The creator for a card: its own owner link, or the page owner on a channel
  // page where the card omits the redundant channel link.
  function resolveCardSource(card, post = false) {
    const source = findSource(card, post);
    return source.id ? source : (pageChannelSource() || source);
  }

  function cardHeading(card) {
    if (card.matches?.("ytd-channel-video-player-renderer")) return card.querySelector("#metadata-container #title");
    return selectorElement(card, TITLE_SELECTORS);
  }

  // Title evidence and a safe place for controls are different on compact
  // rows. Keep pills out of clamped headings, collapsed text and preview links.
  function pillAnchor(card, type, source) {
    const heading = cardHeading(card);
    if (!heading) return source.link || null;
    if (card.matches?.("ytd-child-video-renderer")) return heading.closest?.("a[href]") || heading;
    if (card.matches?.("ytd-playlist-panel-video-renderer")) return heading.closest?.("h4") || heading;
    if (type === "short") return heading.closest?.("h3") || heading;
    return heading;
  }

  function visiblePostElement(element) {
    if (element.closest("[hidden], [aria-hidden=true]")) return false;
    if (element.checkVisibility) return element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    for (let node = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    }
    return true;
  }

  function postCaptionText(node) {
    // innerText omits display:none descendants, but includes aria-hidden
    // text. Filter these copies explicitly, also on hosts without innerText.
    if (!node.querySelector("[aria-hidden=true]") && "innerText" in node) return node.innerText;
    let text = "";
    for (const child of node.childNodes) {
      if (child.nodeType === 3) text += child.data;
      else if (child.nodeType === 1 && visiblePostElement(child)) {
        text += child.localName === "br" ? " " : postCaptionText(child);
      }
    }
    return text;
  }

  function postTitle(normalized) {
    return normalized.slice(0, 500).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
  }

  function collectPost(card) {
    const id = findPostID(card);
    if (!id) return TagUI?.forget?.(card);
    const entryID = `youtube:post:${id}`;
    // Applying a Vault hide sets aria-hidden. Preserve its verdict until this
    // card is reused, otherwise dropping the tag would immediately unhide it.
    if (card.closest('[data-custom-blocker-feed-hidden="true"]')) return TagUI?.forget?.(card, entryID);
    if (!visiblePostElement(card)) return TagUI?.forget?.(card);
    const direct = location.pathname.match(/^\/post\/([^/]+)\/?$/)?.[1] === id;
    const source = resolveCardSource(card, true);
    let caption = null;
    let raw = "";
    for (const node of card.querySelectorAll(POST_CAPTIONS)) {
      if (!isPostPart(node) || !visiblePostElement(node)) continue;
      raw = postCaptionText(node);
      caption = node;
      if (raw.trim()) break;
    }
    if (taggingEnabled) {
      const excerpt = TagUI?.postExcerpt?.(raw, evidencePolicy.postWordLimit) ?? compactText(raw, 500) ?? "";
      const title = postTitle(excerpt);
      if (direct) activePage = { root: card, entryID, title };
      TagUI?.observe?.({
        platform: PLATFORM, entryID, creatorID: source.id || `${PLATFORM}:collab:${id}`,
        entryType: "post", title, ...(excerpt.length > title.length ? { text: excerpt } : {}),
        evidencePolicy, root: card, kind: direct ? "page" : "card",
        anchor: caption?.closest("ytd-expander") || caption || source.link || null
      });
    }
    // Derive History from the rendered caption so changing the tagging word
    // limit leaves its title and deduplication fingerprint unchanged.
    const title = postTitle(raw.replace(/\s+/gu, " ").trim());
    if (!title || !source.id) return;
    const metadata = {
      sourceName: source.name || "", entryType: "post", canonicalURL: `https://www.youtube.com/post/${id}`
    };
    if (source.url) metadata.sourceURL = source.url;
    const iconURL = sourceIconURL(card, source, true);
    if (iconURL) metadata.sourceIconURL = iconURL;
    void collectEntry({
      platform: PLATFORM, entryID, sourceID: source.id, sourceAliases: source.aliases || [],
      surface: direct ? "page" : "feed", evidence: { title, suppliedTags: [], metadata }
    });
  }

  function feedEvidence(card) {
    if (isAdvertisement(card)) return null;
    const metadataLine = Array.from(card.querySelectorAll("#metadata-line span"))
      .map((item) => compactText(item.textContent, 128)).filter(Boolean).slice(0, 3);
    const entryType = cardEntryType(card, metadataLine);
    const heading = cardHeading(card);
    const title = compactText(heading?.textContent, 500);
    if (!title) {
      pendingHeadings.delete(card);
      return null;
    }
    const source = resolveCardSource(card);
    const videoID = findVideoID(card);
    const entryID = videoID ? `youtube:video:${videoID}` : null;
    if (!videoID) pendingHeadings.delete(card);
    if (videoID) {
      // A recycled thumbnail can change before its title link or text. Keep
      // the new pill provisional until the title belongs to this entry.
      const titleHref = heading.getAttribute?.("href") || heading.closest?.("a[href]")?.getAttribute("href")
        || heading.querySelector?.("a[href]")?.getAttribute("href");
      const linkedVideo = titleHref && C.youtubeVideoIDFromURL(titleHref, location.href);
      if (titleHref && linkedVideo !== videoID) {
        pendingHeadings.delete(card);
        return null;
      }
      const prior = feedHeadings.get(card);
      // Conversely, new text on the same heading can precede the URL.
      // Keep the existing verdict without resubmitting the ambiguous title.
      if (prior?.entryID === entryID && prior.title !== title) {
        pendingHeadings.delete(card);
        return { pendingTitleFor: entryID };
      }
      if (prior && prior.entryID !== entryID && prior.title === title) {
        const tooltip = compactText(heading.getAttribute?.("title"), 500);
        if (tooltip && tooltip !== title) {
          pendingHeadings.delete(card);
          return null;
        }
        if (!stableReusedTitle(card, entryID, title)) return null;
      }
      pendingHeadings.delete(card);
      feedHeadings.set(card, { entryID, title });
    }
    const duration = selectorText(card, ["ytd-thumbnail-overlay-time-status-renderer span", ".ytd-thumbnail-overlay-time-status-renderer"], 64);
    const metadata = {
      sourceName: source.name || "",
      entryType,
      duration: duration || "",
      metadata: metadataLine.join(" · "),
      canonicalURL: videoID ? `https://www.youtube.com/watch?v=${videoID}` : ""
    };
    if (source.url) metadata.sourceURL = source.url;
    const iconURL = sourceIconURL(card, source);
    if (iconURL) metadata.sourceIconURL = iconURL;
    return {
      platform: "youtube",
      entryID,
      sourceID: source.id,
      sourceAliases: source.aliases || [],
      surface: "feed",
      evidence: {
        title,
        suppliedTags: [],
        metadata
      }
    };
  }

  function visibleSummary(root) {
    // This intentionally reads only an already-rendered summary surface. If
    // YouTube changes/removes it, the field simply remains absent.
    return selectorText(root, [
      "ytd-video-summary-renderer",
      "[data-testid='video-summary']",
      "[data-testid='ai-summary']",
      "ytd-engagement-panel-section-list-renderer[target-id*='ai-summary' i] #content-text",
      "ytd-engagement-panel-section-list-renderer[data-target-id*='ai-summary' i] #content-text"
    ], 16000);
  }

  // The page's own video area. On a Short only the active reel (YouTube keeps
  // earlier reels, and a hidden watch page, in the document); on a watch page
  // its metadata.
  function pageVideoRoot() {
    if (location.pathname.startsWith("/shorts/")) {
      return document.querySelector("ytd-reel-video-renderer[is-active] ytd-reel-player-overlay-renderer")
        || document.querySelector("ytd-reel-video-renderer[is-active]")
        || document.querySelector("ytd-shorts");
    }
    return document.querySelector("ytd-watch-metadata") || document.querySelector("#above-the-fold");
  }

  function watchEvidence() {
    const root = document;
    const videoID = C.youtubeVideoIDFromURL(location.href, location.href);
    if (!videoID) {
      lastWatchEvidenceFailure = "missing-video-id";
      return null;
    }
    // Never fall back to a document-wide heading: on a channel/search page it
    // could turn unrelated rendered text into a full-page video decision.
    const watchRoot = pageVideoRoot();
    if (!watchRoot) {
      lastWatchEvidenceFailure = "missing-watch-root";
      return null;
    }
    const heading = selectorElement(watchRoot, ["h1.ytd-watch-metadata", "h1", "h2", ".title"]);
    const title = compactText(heading?.textContent, 500);
    if (!title) {
      lastWatchEvidenceFailure = "missing-title";
      return null;
    }
    const source = findSource(watchRoot);
    // A verified title and video ID suffice for tagging, just as on a
    // collaboration card. collectEntry still requires an actual creator.
    const renderedID = watchRoot.closest?.("ytd-watch-flexy[video-id], ytd-reel-video-renderer[video-id]")?.getAttribute("video-id");
    const prior = watchHeadings.get(heading);
    // SPA navigation can update the URL well before the old heading changes.
    if ((renderedID && renderedID !== videoID)
        || (prior && prior.videoID !== videoID && prior.title === title && prior.child === heading.firstChild)) {
      lastWatchEvidenceFailure = "missing-title";
      return null;
    }
    watchHeadings.set(heading, { videoID, title, child: heading.firstChild });
    const descriptionRoot = selectorElement(watchRoot, ["#description", "#description-inline-expander", "ytd-text-inline-expander#description"]);
    const description = compactText(descriptionRoot && descriptionRoot.textContent, 16000);
    // Hashtags from comments/related videos are not evidence for this video.
    const suppliedTags = Array.from(descriptionRoot ? descriptionRoot.querySelectorAll('a[href*="/hashtag/"]') : [])
      .map((item) => compactText(item.textContent, 256))
      .filter(Boolean)
      .slice(0, 64);
    const details = selectorText(watchRoot, ["#info", "#above-the-fold #info"], 512);
    const subscriberCount = selectorText(watchRoot, ["#owner-sub-count", "ytd-video-owner-renderer #owner-sub-count", "#subscribe-button #subscriber-count"], 64);
    const published = selectorText(watchRoot, ["#info-strings yt-formatted-string", "#date yt-formatted-string", "#info-strings span"], 128);
    const viewCount = selectorText(watchRoot, ["#info #count yt-formatted-string", "#info #count", "ytd-watch-info-text #count"], 128);
    const entryType = location.pathname.startsWith("/shorts/") ? "short"
      : (location.pathname.startsWith("/live/") || /\blive\b/i.test(details || "") ? "live" : "video");
    const metadata = {
      sourceName: source.name || "",
      entryType,
      details: details || "",
      subscriberCount: subscriberCount || "",
      published: published || "",
      viewCount: viewCount || "",
      canonicalURL: `https://www.youtube.com/watch?v=${videoID}`
    };
    if (source.url) metadata.sourceURL = source.url;
    const iconURL = sourceIconURL(watchRoot, source);
    if (iconURL) metadata.sourceIconURL = iconURL;
    lastWatchEvidenceFailure = "";
    return {
      platform: PLATFORM,
      entryID: `youtube:video:${videoID}`,
      sourceID: source.id,
      sourceAliases: source.aliases || [],
      surface: "page",
      evidence: {
        title,
        text: description,
        summary: visibleSummary(root),
        suppliedTags,
        metadata
      }
    };
  }

  function requestCollectionInfo() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "vault-classifier-collection-info" }, (response) => {
          if (chrome.runtime.lastError) return resolve({ enabled: false, tagging: false, failed: true });
          const enabled = Boolean(response && response.ok === true && response.enabled === true);
          resolve({
            enabled,
            tagging: enabled && response.tagging === true,
            evidencePolicy: enabled ? response.evidencePolicy : null,
            failed: !(response && response.ok === true)
          });
        });
      } catch (_) {
        resolve({ enabled: false, tagging: false, failed: true });
      }
    });
  }

  function requestCollection(entry) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "vault-classifier-collect", entry }, (response) => {
          if (chrome.runtime.lastError) return resolve({ accepted: false, queued: false });
          resolve({
            accepted: Boolean(response && response.ok === true && response.accepted === true),
            queued: Boolean(response && response.queued === true)
          });
        });
      } catch (_) {
        resolve({ accepted: false, queued: false });
      }
    });
  }

  async function collectEntry(entry) {
    if (!collectionEnabled || !entry || !entry.entryID || !entry.sourceID) return;
    const stableID = `${entry.platform}:${entry.entryID}`;
    const hasSourceIcon = Boolean(entry.evidence?.metadata?.sourceIconURL);
    const fingerprint = C.entryFingerprint?.(entry) || entry.requestID || stableID;
    const now = Date.now();
    for (const [candidate, prior] of collectedEntryIDs) {
      if (now - prior.timestamp > COLLECTION_DEDUPLICATION_MS) collectedEntryIDs.delete(candidate);
    }
    const prior = collectedEntryIDs.get(stableID);
    // Channel text, descriptions, and source icons commonly arrive in stages.
    // Deliver each distinct bounded evidence state once while suppressing
    // unchanged mutation storms.
    if (prior?.fingerprint === fingerprint) {
      if (hasSourceIcon) reportSourceIconDebug("delivery-suppressed", stableID);
      return;
    }
    // Mark before the asynchronous bridge call so repeated YouTube DOM
    // mutations cannot enqueue the same visible entry.
    collectedEntryIDs.set(stableID, { timestamp: now, fingerprint });
    while (collectedEntryIDs.size > MAX_COLLECTED_ENTRY_IDS) collectedEntryIDs.delete(collectedEntryIDs.keys().next().value);
    if (hasSourceIcon) reportSourceIconDebug(prior ? "enrichment-requested" : "initial-requested", stableID);
    reportDiagnostic("collection-requested");
    const response = await requestCollection(entry);
    if (!response.accepted) {
      collectedEntryIDs.delete(stableID);
      if (hasSourceIcon) reportSourceIconDebug("delivery-rejected", stableID);
      reportDiagnostic("collection-rejected", "rejected");
      return;
    }
    if (hasSourceIcon) reportSourceIconDebug("delivery-accepted", stableID);
    if (!response.queued) reportDiagnostic("collection-accepted");
  }

  const retainedPage = "ytd-browse,ytd-search,ytd-watch-flexy";
  const hiddenPage = retainedPage.split(",").map(tag => tag + "[hidden]").join(",");
  function collectCard(card) {
    // YouTube retains the previous route in the same document. Its cards
    // must not start or retry lookups under the new page's owner.
    if (card.closest?.(hiddenPage)
        || (typeof isYouTubeHomePlaylist === "function" && isYouTubeHomePlaylist(card))) {
      pendingHeadings.delete(card);
      return TagUI?.forget?.(card);
    }
    if (!collectionEnabled) {
      pendingHeadings.delete(card);
      // During a status outage only invalidate obsolete bindings. Do not
      // collect a new title, creator or any other evidence.
      if (taggingEnabled && registeredCards.has(card)) {
        const postCard = isPost(card);
        const video = postCard ? null : findVideoID(card);
        const post = postCard ? findPostID(card) : null;
        const current = video ? `youtube:video:${video}` : post ? `youtube:post:${post}` : null;
        TagUI?.forget?.(card, isAdvertisement(card) ? null : current);
      }
      return;
    }
    if (isAdvertisement(card)) {
      pendingHeadings.delete(card);
      return TagUI?.forget?.(card);
    }
    // Only the outermost card renders a pill. A stale timer (or a nested inner
    // renderer that slipped through) must never draw a second pill next to the
    // one the outer card already owns.
    if (!isOutermostCard(card)) return TagUI?.forget?.(card);
    if (isPost(card)) {
      pendingHeadings.delete(card);
      return collectPost(card);
    }
    // Recognition owns the placeholder; title hydration owns classification.
    // A verified video never waits for an author link (collaborations, Shorts,
    // and partial cards all use a per-video priorless identity until it exists).
    const source = resolveCardSource(card);
    const entry = feedEvidence(card);
    if (entry?.pendingTitleFor) return TagUI?.forget?.(card, entry.pendingTitleFor);
    if (!entry) {
      // A card can expose its durable link before its title hydrates. Keep the
      // provisional pill attached, then re-observe when the title arrives.
      const entryType = cardEntryType(card, []);
      const id = findVideoID(card);
      if (!id) return TagUI?.forget?.(card);
      if (taggingEnabled) TagUI?.observe?.({
        platform: PLATFORM, entryID: `${PLATFORM}:video:${id}`,
        creatorID: source.id || `${PLATFORM}:collab:${id}`, entryType,
        title: "", evidencePolicy,
        root: card, anchor: pillAnchor(card, entryType, source)
      });
      return;
    }
    if (!entry.entryID) return TagUI?.forget?.(card);
    if (taggingEnabled) TagUI?.observe?.({
      platform: PLATFORM, entryID: entry.entryID,
      creatorID: entry.sourceID || `${PLATFORM}:collab:${entry.entryID.slice(entry.entryID.lastIndexOf(":") + 1)}`,
      title: entry.evidence.title, entryType: entry.evidence.metadata.entryType, evidencePolicy,
      root: card, anchor: pillAnchor(card, entry.evidence.metadata.entryType, source)
    });
    void collectEntry(entry);
  }

  function reconcilePageRoot() {
    if (!activePage) return;
    const videoID = C.youtubeVideoIDFromURL(location.href, location.href);
    const current = videoID ? `youtube:video:${videoID}`
      : `youtube:post:${location.pathname.match(/^\/post\/([^/]+)/)?.[1] || ""}`;
    if (current === activePage.entryID && !videoID && activePage.root?.isConnected) return;
    if (current === activePage.entryID && videoID) {
      const root = pageVideoRoot();
      if (!root || root === activePage.root) return;
      const heading = selectorElement(root, ["h1.ytd-watch-metadata", "h1", "h2", ".title"]);
      if (TagUI?.rebindPage?.(activePage.root, root, heading)) {
        // Preserve identity during an outage without reading new title text.
        if (heading) watchHeadings.set(heading, { videoID, title: activePage.title, child: heading.firstChild });
        activePage.root = root;
        return;
      }
    }
    TagUI?.forget?.(activePage.root);
    activePage = null;
  }

  function collectPage() {
    reconcilePageRoot();
    // A direct post is also a rendered card. collectPost owns both the
    // page verdict and its anchor, so a second pass cannot move the pill.
    if (!collectionEnabled || location.pathname.startsWith("/post/")) return;
    const entry = watchEvidence();
    if (!entry) {
      reportDiagnostic("page-evidence-missing", lastWatchEvidenceFailure || "missing-watch-root");
      return;
    }
    reportDiagnostic("page-evidence-ready");
    const watchRoot = pageVideoRoot();
    const source = watchRoot ? findSource(watchRoot) : null;
    const titleElement = watchRoot ? selectorElement(watchRoot, ["h1.ytd-watch-metadata", "h1", "h2", ".title"]) : null;
    // Enqueue real creator aliases first. Its asynchronous acknowledgement
    // must neither delay enforcement nor rebind a reused root after navigation.
    void collectEntry(entry);
    const watchTitle = (entry.evidence && entry.evidence.title) || compactText(titleElement && titleElement.textContent, 500);
    if (entry.entryID && watchTitle && taggingEnabled) {
      activePage = { root: watchRoot, entryID: entry.entryID, title: watchTitle };
      // kind "page": this is the page's OWN entry, so the tag filter's page
      // effect applies — the player is blacked out in place (content.js
      // cbEvaluateTagPage) instead of blacking a thumbnail.
      TagUI?.observe?.({
        platform: PLATFORM,
        entryID: entry.entryID,
        creatorID: entry.sourceID,
        title: watchTitle, evidencePolicy,
        entryType: entry.evidence.metadata.entryType,
        root: watchRoot || document.documentElement,
        anchor: titleElement || source?.link || null,
        kind: "page"
      });
    }
  }

  const cardsToProcess = new Set();
  const registeredCards = new WeakSet();
  let processTimer = null;
  let processDeadline = Infinity;

  function isCardElement(node) {
    return Boolean(node) && node.nodeType === 1 && typeof node.matches === "function" && node.matches(CARD_SELECTOR);
  }

  function closestCard(node) {
    let current = node;
    while (current && current.nodeType === 1) {
      if (isCardElement(current)) return current;
      current = current.parentElement;
    }
    return null;
  }

  // A lockup nested inside a covered renderer is not its own unit — the
  // outermost card owns it, so we never process both and render a duplicate.
  function isOutermostCard(card) {
    return Boolean(card) && !(card.parentElement && closestCard(card.parentElement));
  }

  // The outermost card ancestor of a node. Feed cards nest a covered renderer
  // (e.g. ytd-rich-grid-media / yt-lockup-view-model) inside another covered
  // renderer (ytd-rich-item-renderer), and creators, titles, and avatars all
  // live in the INNER one. The pill belongs to the outermost card, so every
  // mutation must resolve to it — not the nearest card, which would be the inner
  // renderer (pilling it as a duplicate, and leaving the registered outer card
  // un-refreshed so its own pill never appears).
  function outermostCardOf(node) {
    let current = node;
    let outermost = null;
    while (current && current.nodeType === 1) {
      if (isCardElement(current)) outermost = current;
      current = current.parentElement;
    }
    return outermost;
  }

  // Queue a card for processing and inject in FEED (Y) ORDER: cards scheduled in
  // the same window are processed top-of-feed first, so pills fill top-to-bottom
  // where the reader is looking — not in discovery/scheduling order, where a card
  // lower down can pop in before one higher up. A card whose author is not
  // resolvable yet injects no pill here; the per-card mutation observer re-queues
  // it the moment the creator link hydrates.
  function scheduleCardProcess(card, delay = 150) {
    if (!card) return;
    cardsToProcess.add(card);
    const deadline = Date.now() + Math.max(0, delay);
    if (processTimer && deadline >= processDeadline) return;
    if (processTimer) clearTimeout(processTimer);
    processDeadline = deadline;
    processTimer = setTimeout(flushCardProcessing, Math.max(0, delay));
  }

  function cardTop(card) {
    if (!card || typeof card.getBoundingClientRect !== "function") return 0;
    try { return card.getBoundingClientRect().top; } catch (_) { return 0; }
  }

  function flushCardProcessing() {
    processTimer = null;
    processDeadline = Infinity;
    const cards = [...cardsToProcess];
    cardsToProcess.clear();
    // Read every queued card's vertical position in one layout pass, then inject
    // top-to-bottom so the fill follows the feed's visual order.
    const ranked = cards
      .map((card) => ({ card, top: cardTop(card) }))
      .sort((lhs, rhs) => lhs.top - rhs.top);
    for (const { card } of ranked) {
      if (card.isConnected !== false) collectCard(card);
    }
  }

  // A previously registered card can return after virtual scrolling detached it.
  function registerCard(card) {
    if (!card) return;
    if (!isOutermostCard(card)) {
      if (registeredCards.has(card)) TagUI?.forget?.(card);
      return;
    }
    registeredCards.add(card);
    scheduleCardProcess(card);
  }

  function discoverCards(root) {
    if (!root || root.nodeType !== 1) return;
    if (isCardElement(root)) registerCard(root);
    if (typeof root.querySelectorAll === "function") root.querySelectorAll(CARD_SELECTOR).forEach(registerCard);
  }

  // One-time full sweep of the current DOM (start and navigation). Steady-state
  // updates are surgical, handled by the mutation observer below.
  function sweepCards() {
    document.querySelectorAll(CARD_SELECTOR).forEach((card) => {
      if (registeredCards.has(card)) scheduleCardProcess(card);
      else registerCard(card);
    });
  }

  function schedulePageCheck() {
    if (pageTimer) return;
    pageTimer = setTimeout(() => {
      pageTimer = null;
      void collectPage();
    }, 450);
  }

  function refreshCollectionEnabled() {
    const epoch = ++collectionEpoch;
    reportDiagnostic("collection-info-requested");
    requestCollectionInfo().then((nextEnabled) => {
      if (epoch !== collectionEpoch) return;
      if (nextEnabled.failed) {
        // A failed status read conveys no change in activation. Suspend
        // new evidence collection until confirmed, retain existing decisions.
        collectionEnabled = false;
        TagUI?.setAvailable?.(PLATFORM, false);
        reportDiagnostic("collection-info-failed", "runtime-last-error");
        return;
      }
      collectionEnabled = nextEnabled.enabled;
      const policy = C.imageEvidencePolicy?.(nextEnabled.evidencePolicy) ?? nextEnabled.evidencePolicy ?? {};
      const policyChanged = JSON.stringify(policy) !== JSON.stringify(evidencePolicy);
      evidencePolicy = policy;
      TagUI?.setAvailable?.(PLATFORM, true);
      const taggingWas = taggingEnabled;
      taggingEnabled = nextEnabled.tagging;
      // A schedule window closing takes the pills down; one opening just needs
      // the sweep below (every card is re-observed there).
      if (collectionEnabled && taggingWas && (!taggingEnabled || policyChanged)) TagUI?.clearPlatform?.(PLATFORM);
      if (collectionEnabled) {
        reportDiagnostic("collection-info-enabled");
      } else {
        TagUI?.clearPlatform?.(PLATFORM);
        reportSourceIconDebug("collection-disabled");
        reportDiagnostic("collection-info-disabled");
      }
      if (collectionEnabled) {
        sweepCards();
        schedulePageCheck();
      }
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.globalSettings) {
      applySourceIconDebugSettings(changes.globalSettings.newValue);
      if (sourceIconDebugEnabled) reportSourceIconDebug("debug-ready");
    }
  });
  chrome.runtime.onMessage?.addListener?.((message, sender) => {
    if (message?.type === "vault-classifier-state-updated" && message.platform === PLATFORM
      && (!sender?.id || sender.id === chrome.runtime.id)) {
      TagUI?.clearPlatform?.(PLATFORM);
      taggingEnabled = false;
      refreshCollectionEnabled();
    }
    return false;
  });
  window.addEventListener("yt-navigate-finish", () => {
    reconcilePageRoot();
    pendingHeadings.clear();
    collectedEntryIDs.clear();
    reportedDiagnostics.clear();
    reportedSourceIconDebugStages.clear();
    sweepCards();
    schedulePageCheck();
  });
  const observer = new MutationObserver((mutations) => {
    if (!collectionEnabled && !taggingEnabled) return;
    if (activePage?.root?.isConnected === false) reconcilePageRoot();
    for (const mutation of mutations) {
      if (!mutation) continue;
      if (mutation.type === "characterData") {
        const card = outermostCardOf(mutation.target.parentElement);
        if (card) scheduleCardProcess(card);
        continue;
      }
      if (mutation.type === "attributes") {
        if (mutation.attributeName === "hidden") {
          const page = mutation.target;
          if (!page.matches?.(retainedPage)) {
            const card = outermostCardOf(page);
            if (card && isPost(card)) scheduleCardProcess(card);
            continue;
          }
          if (page.hasAttribute("hidden")) {
            // Cancel the pending retry in this mutation turn. Waiting for
            // normal discovery can let a nearly-due recheck fire first.
            for (const card of page.querySelectorAll(CARD_SELECTOR)) {
              cardsToProcess.delete(card);
              pendingHeadings.delete(card);
              TagUI?.forget?.(card);
            }
          } else discoverCards(page);
          continue;
        }
        // A lazy-image source is an explicit signal that the author avatar is now
        // usable. Re-collect just that card without the normal debounce, so the
        // local app starts its bounded icon download at feed-load time. Resolve
        // to the outermost card so the avatar (which lives in a nested renderer)
        // refreshes the pilled card rather than duplicating a pill on the inner.
        const card = outermostCardOf(mutation.target);
        if (card) {
          const linkChanged = mutation.attributeName === "href";
          scheduleCardProcess(card, linkChanged || SOURCE_ICON_ATTRIBUTES.includes(mutation.attributeName) ? 0 : 150);
        }
        continue;
      }
      if (pendingHeadings.size && mutation.removedNodes?.length) {
        for (const card of pendingHeadings.keys()) {
          if (!card.isConnected || Array.from(mutation.removedNodes).some(node => node.contains?.(card))) {
            pendingHeadings.delete(card);
          }
        }
      }
      // New rows arriving during infinite scroll: register just the added cards.
      const added = mutation.addedNodes;
      if (added && added.length) {
        for (const node of added) discoverCards(node);
      }
      // A hydrated or recycled card mutates in place (its creator link appears,
      // or YouTube reuses the element for a different video). Re-process that one
      // card so its pill catches up — no full-page rescan. This is the path that
      // makes the pill appear "once the author is known" for cards whose creator
      // link had not yet rendered when the card was first registered. Resolve to
      // the OUTERMOST card: the mutation usually lands inside a nested renderer,
      // and only the outer card is registered/pilled.
      const card = outermostCardOf(mutation.target);
      if (!card) continue;
      if (registeredCards.has(card)) scheduleCardProcess(card);
      else registerCard(card);
    }
    schedulePageCheck();
  });
  const observeRenderedEvidence = (root) => observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    characterData: true,
    attributeFilter: [...SOURCE_ICON_ATTRIBUTES, "hidden", "aria-hidden", "href", "title", "is-ad", "is-promoted", "video-id", "is-active"]
  });
  if (document.documentElement) observeRenderedEvidence(document.documentElement);
  else document.addEventListener("DOMContentLoaded", () => observeRenderedEvidence(document.documentElement), { once: true });
  reportDiagnostic("collector-started");
  sourceIconDebugSettingsReady.then(() => {
    refreshCollectionEnabled();
    // A collection toggle lives in the local Vault app rather than extension
    // storage. This bounded status poll carries no page metadata; the app still
    // rejects every collection request after a toggle is turned off.
    setInterval(refreshCollectionEnabled, 15_000);
  });
})();
