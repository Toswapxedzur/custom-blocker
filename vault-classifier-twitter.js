// X/Twitter status cards carry the account in their status URL. The dedicated
// collector verifies a matching in-card account anchor before accepting an
// account avatar or display name.
(function (global) {
  "use strict";
  const core = global.VaultClassifierCollectorCore;
  if (!core) return;

  function matchesPage(location) { return /(^|\.)(x|twitter)\.com$/i.test(location?.hostname || ""); }
  function isStatus(anchor) { return /^\/[^/]+\/status\/[0-9]+/i.test(new URL(anchor.href).pathname); }
  function statusRoute(value) {
    let pathname;
    try { pathname = new URL(value, global.location.href).pathname; }
    catch (_) { return null; }
    const match = String(pathname || "").match(/^\/([^/]+)\/status\/([0-9]{6,32})\/?$/i);
    return match ? { handle: match[1], statusID: match[2] } : null;
  }
  // Some image-only cards expose only the photo's status link. Use it for
  // tagging while leaving the canonical History permalink rule unchanged.
  function photoRoute(href) {
    const url = new URL(href, global.location.href);
    if (!/\/photo\/[1-4]\/?$/.test(url.pathname)) return null;
    return statusRoute(url.pathname.replace(/\/photo\/[1-4]\/?$/, ""));
  }
  function pageRoute(location) { return statusRoute(location?.href || location?.pathname || ""); }
  function profileAnchor(root, handle) {
    const expectedPath = `/${handle}`.toLowerCase();
    return core.firstAnchor(root, [
      '[data-testid="User-Name"] a[href]',
      '[data-testid^="UserAvatar-Container"] a[href]',
      'a[href]'
    ], (anchor) => {
      try {
        const url = new URL(anchor.href, global.location.href);
        return /(^|\.)(x|twitter)\.com$/i.test(url.hostname)
          && url.pathname.replace(/\/+$/, "").toLowerCase() === expectedPath;
      } catch (_) {
        return false;
      }
    });
  }
  // The account image sits under the avatar-container link, not the User-Name
  // link (verified live 2026-09-23), and is accepted only when that link
  // resolves to the same account as the status.
  function avatarAnchor(root, handle) {
    const expectedPath = `/${handle}`.toLowerCase();
    return core.firstAnchor(root, ['[data-testid^="UserAvatar-Container"] a[href]'], (anchor) => {
      try {
        const url = new URL(anchor.href, global.location.href);
        return /(^|\.)(x|twitter)\.com$/i.test(url.hostname)
          && url.pathname.replace(/\/+$/, "").toLowerCase() === expectedPath;
      } catch (_) {
        return false;
      }
    });
  }
  function tweetTextElement(root) {
    return core.firstElement(root, ['[data-testid="tweetText"]']);
  }
  function suppliedTags(element) {
    return [...element?.querySelectorAll?.('a[href*="/hashtag/"]') || []].map((tag) => tag.textContent);
  }

  function tagInput({ presentationRoot: root, entryID }, policy) {
    const own = selector => core.selectorElements(root, selector).find(node => {
      const article = node.closest?.("article");
      const quote = node.closest?.('div[role="link"]');
      if (quote && root.contains(quote) && quote.querySelector('[data-testid="User-Name"], [data-testid="tweetText"]')) return false;
      return (!article || article === root) && !node.closest?.('blockquote, [data-testid="quoteTweet"], [hidden], [aria-hidden="true"]');
    });
    // A status view can briefly leave only a reply mounted during navigation.
    const permalink = own('a[href*="/status/"]');
    if (permalink) {
      const route = statusRoute(permalink.href) || photoRoute(permalink.href);
      if (!route || "twitter:status:" + route.statusID !== entryID) return null;
    }
    const text = own('[data-testid="tweetText"]');
    const caption = text?.innerText ?? text?.textContent ?? "";
    const photo = own('[data-testid="tweetPhoto"]');
    const preview = own('[data-testid="card.wrapper"], [data-testid="card.layoutLarge.media"], [data-testid="card.layoutSmall.media"]');
    if (!caption.trim() && !photo && !preview) return null;
    // Only a card with both attachments and both opt-ins may use both
    // sets of selectors. With neither enabled, retain the ordinary post type.
    if (photo && preview && policy?.otherImages === true) {
      return { caption, entryType: policy.postImages === true ? "mixed" : "other" };
    }
    return { caption, entryType: preview && !photo ? "other" : "post" };
  }

  core.start({
    platform: "twitter",
    matchesPage,
    tagInput,
    cardSelector: "article[data-testid=\"tweet\"], [data-testid=\"cellInnerDiv\"]:has(article[data-testid=\"tweet\"])",
    async scan({ document, collect, observe }) {
      const candidates = core.uniqueElements([
        ...core.selectorElements(document, 'article[data-testid="tweet"]'),
        ...core.selectorElements(document, '[data-testid="cellInnerDiv"]:has(article[data-testid="tweet"])')
      ]);
      // A timeline cell wraps its <article>; both match, so keep only the
      // innermost of any nested pair — one pill per tweet, on the article
      // (the element the tag filter resolves a cell to).
      const candidateSet = new Set(candidates), outer = new Set();
      for (const card of candidates) for (let parent = card.parentElement; parent; parent = parent.parentElement) if (candidateSet.has(parent)) outer.add(parent);
      const cards = candidates.filter(card => !outer.has(card));
      // On a post's own page every other article in the conversation is a
      // reply, a thread parent or a recommendation — comments, not feed cards
      // (owner 2026-09-24: "every comment also gets a tag, should not happen").
      // Only the page's post is tagged there; the timelines tag everything.
      const page = pageRoute(global.location);
      let scanned = 0;
      for (const card of cards) {
        if (++scanned % 32 === 0) await core.yieldScan();
        const entry = core.firstAnchor(card, ['a[href*="/status/"]'], isStatus);
        if (!entry) continue;
        const canonical = statusRoute(entry.href);
        const route = canonical || photoRoute(entry.href);
        if (!route || (!canonical && !observe)) continue;
        if (page && route.statusID !== page.statusID) continue;
        const sourceURL = `${new URL(entry.href).origin}/${route.handle}`;
        const source = profileAnchor(card, route.handle);
        const textRoot = tweetTextElement(card);
        const text = core.compactText(textRoot?.textContent, 16000);
        const publish = canonical ? collect : observe;
        publish({
          presentationRoot: card,
          presentationAnchor: source,
          entryID: `twitter:status:${route.statusID}`,
          sourceKind: "account",
          entryURL: entry.href,
          sourceURL,
          // The profile link's text is the display name (an aria-label inside it
          // is the "Verified account" badge, not the name).
          sourceName: core.compactText(source?.textContent, 256) || `@${route.handle}`,
          title: core.compactText(text, 500) || core.compactText(entry.getAttribute("aria-label") || entry.textContent, 500),
          text,
          suppliedTags: suppliedTags(textRoot),
          sourceIconURL: core.sourceIconFromVerifiedSource("twitter", avatarAnchor(card, route.handle) || source, global.location.href),
          entryType: "post"
        });
      }
    },
    scanPage({ document, collect, observe }) {
      const route = pageRoute(global.location);
      if (!route) return { ready: false, reason: "missing-content-id" };
      const root = core.matchingContentRoot("twitter", document, [
        'article[data-testid="tweet"]',
        "article"
      ], global.location.href, global.location.href);
      if (!root) return { ready: false, reason: "missing-content-root" };
      const sourceURL = `${new URL(global.location.href).origin}/${route.handle}`;
      const source = profileAnchor(root, route.handle);
      const textRoot = tweetTextElement(root);
      const text = core.compactText(textRoot?.textContent, 16000);
      const title = core.compactText(text, 500) || core.firstText(root, ['[data-testid="User-Name"]', "h1"]);
      const publish = title || text ? collect : observe;
      if (!publish) return { ready: false, reason: "missing-title" };
      publish({
        presentationRoot: root,
        presentationAnchor: source,
        entryID: `twitter:status:${route.statusID}`,
        surface: "page",
        sourceKind: "account",
        entryURL: global.location.href,
        sourceURL,
        sourceName: core.compactText(source?.textContent, 256) || `@${route.handle}`,
        title,
        text,
        suppliedTags: suppliedTags(textRoot),
        sourceIconURL: core.sourceIconFromVerifiedSource("twitter", avatarAnchor(root, route.handle) || source, global.location.href),
        entryType: "post"
      });
      return title || text ? { ready: true } : { ready: false, reason: "missing-title" };
    }
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
