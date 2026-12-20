// Vault Classifier extension contract — browser-safe, dependency-free helpers.
//
// This is deliberately separate from ordinary platform feed matching. It accepts
// only bounded DOM evidence and turns a missing/invalid/shared-hub failure
// into a fail-open result. Only an explicit classificationJPEG call fetches media.
(function (global) {
  "use strict";

  const MAX = Object.freeze({
    id: 256,
    platform: 64,
    title: 500,
    text: 16000,
    summary: 16000,
    tags: 64,
    tag: 256,
    metadataKey: 64,
    metadataValue: 512,
    nativeBodyBytes: 46 * 1024,
    nativeKind: 64,
    nativeRequestID: 128,
    nativeNonce: 128,
    nativeMac: 44,
    returnedTags: 64,
    sourceAliases: 8,
    videoTagsBatchItems: 64
  });

  const UNSAFE_METADATA_KEYS = new Set(["__proto__", "prototype", "constructor"]);
  // A verified source icon is the sole remote image type accepted by
  // collection. The source may be a creator, account, subreddit, or server.
  // These reviewed public asset hosts deliberately exclude arbitrary post
  // media, thumbnails, attachments, and comment-author images.
  const SOURCE_ICON_HOSTS = Object.freeze({
    youtube: ["youtube.com", "yt3.ggpht.com", "yt3.googleusercontent.com", "googleusercontent.com"],
    facebook: ["facebook.com", "fbcdn.net", "fbsbx.com"],
    instagram: ["instagram.com", "cdninstagram.com", "fbcdn.net"],
    twitch: ["twitch.tv", "jtvnw.net"],
    reddit: ["reddit.com", "redd.it", "redditstatic.com", "redditmedia.com"],
    discord: ["discord.com", "discordapp.com", "discordapp.net", "discordappcdn.com"],
    twitter: ["x.com", "twitter.com", "twimg.com"],
    bluesky: ["bsky.app", "cdn.bsky.app"],
    threads: ["threads.com", "instagram.com", "cdninstagram.com", "fbcdn.net"],
    substack: ["substack.com", "substackcdn.com"],
    bilibili: ["bilibili.com", "biliimg.com", "hdslb.com"],
    rumble: ["rumble.com", "rumblecdn.com"],
    pinterest: ["pinterest.com", "pinimg.com"],
    tumblr: ["tumblr.com"],
    peertube: ["peertube.tv"],
    pixelfed: ["pixelfed.social"]
  });

  function cleanText(value, maximum) {
    if (typeof value !== "string") return null;
    const compact = value.replace(/\s+/g, " ").trim();
    return compact && compact.length <= maximum ? compact : null;
  }

  function cleanOptional(value, maximum) {
    if (value == null || value === "") return null;
    return cleanText(value, maximum);
  }

  function hostMatches(hostname, suffix) {
    const host = typeof hostname === "string" ? hostname.toLowerCase() : "";
    const candidate = typeof suffix === "string" ? suffix.toLowerCase() : "";
    return Boolean(host && candidate && (host === candidate || host.endsWith(`.${candidate}`)));
  }

  function isTrustedSourceIconURL(platform, value, base) {
    if (typeof platform !== "string" || typeof value !== "string" || value.length > MAX.metadataValue) return false;
    try {
      const url = new URL(value, base);
      if (url.protocol !== "https:" || url.username || url.password) return false;
      return (SOURCE_ICON_HOSTS[platform] || []).some((host) => hostMatches(url.hostname, host));
    } catch (_) {
      return false;
    }
  }

  function cleanTags(tags) {
    if (!Array.isArray(tags)) return [];
    const output = [];
    const seen = new Set();
    for (const candidate of tags) {
      const tag = cleanText(candidate, MAX.tag);
      if (tag && !seen.has(tag)) {
        seen.add(tag);
        output.push(tag);
      }
      if (output.length >= MAX.tags) break;
    }
    return output;
  }

  function randomID(prefix) {
    const bytes = new Uint8Array(12);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(bytes);
    else for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
    return `${prefix}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  }

  // Other identity forms of the same source, each scoped to the platform and
  // distinct from the primary sourceID. The app unions these to link a
  // creator's forms; hostile or malformed values are dropped here and re-checked
  // by the app.
  function cleanSourceAliases(value, platform, sourceID) {
    if (!Array.isArray(value) || !platform) return [];
    const seen = new Set();
    const output = [];
    for (const candidate of value) {
      const alias = cleanText(candidate, MAX.id);
      if (!alias || alias === sourceID || seen.has(alias)) continue;
      if (!alias.startsWith(`${platform}:`)) continue;
      seen.add(alias);
      output.push(alias);
      if (output.length >= MAX.sourceAliases) break;
    }
    return output;
  }

  function normalizeEvidence(raw) {
    if (!raw || typeof raw !== "object") return null;
    const platform = cleanText(raw.platform, MAX.platform);
    const surface = raw.surface === "page" ? "page" : raw.surface === "feed" ? "feed" : null;
    const title = cleanOptional(raw.evidence && raw.evidence.title, MAX.title);
    const text = cleanOptional(raw.evidence && raw.evidence.text, MAX.text);
    const summary = cleanOptional(raw.evidence && raw.evidence.summary, MAX.summary);
    const suppliedTags = cleanTags(raw.evidence && raw.evidence.suppliedTags);
    if (!platform || !surface || (!title && !text && !summary && suppliedTags.length === 0)) return null;
    const entryID = cleanOptional(raw.entryID, MAX.id);
    const sourceID = cleanOptional(raw.sourceID, MAX.id);
    const sourceAliases = cleanSourceAliases(raw.sourceAliases, platform, sourceID);
    return {
      requestID: cleanOptional(raw.requestID, MAX.id) || randomID("vault"),
      platform,
      entryID,
      sourceID,
      sourceAliases,
      surface,
      evidence: {
        title,
        text,
        summary,
        suppliedTags,
        metadata: sanitizeMetadata(raw.evidence && raw.evidence.metadata)
      }
    };
  }

  function sanitizeMetadata(metadata) {
    if (!isPlainRecord(metadata)) return {};
    const result = Object.create(null);
    for (const key of Object.keys(metadata).slice(0, 64)) {
      const cleanKey = cleanText(key, MAX.metadataKey);
      const value = metadata[key];
      if (!cleanKey || UNSAFE_METADATA_KEYS.has(cleanKey)) continue;
      if (typeof value === "string") {
        const cleanValue = cleanText(value, MAX.metadataValue);
        if (cleanValue) result[cleanKey] = cleanValue;
      } else if (typeof value === "number" && Number.isFinite(value)) {
        result[cleanKey] = value;
      } else if (typeof value === "boolean") {
        result[cleanKey] = value;
      }
    }
    return result;
  }

  function isPlainRecord(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }

  function utf8Length(value) {
    const text = typeof value === "string" ? value : String(value);
    let length = 0;
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
        const next = text.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          length += 4;
          index++;
          continue;
        }
      }
      if (code <= 0x7f) length += 1;
      else if (code <= 0x7ff) length += 2;
      else length += 3;
    }
    return length;
  }

  function truncateUTF8(value, maximumBytes) {
    if (typeof value !== "string" || maximumBytes <= 0) return null;
    let output = "";
    let used = 0;
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index);
      let width = 3;
      let end = index + 1;
      if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
        const next = value.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          width = 4;
          end = index + 2;
        }
      } else if (code <= 0x7f) width = 1;
      else if (code <= 0x7ff) width = 2;
      if (used + width > maximumBytes) break;
      output += value.slice(index, end);
      used += width;
      index = end - 1;
    }
    return output || null;
  }

  function nativeBodyByteLength(body) {
    try { return utf8Length(JSON.stringify(body)); }
    catch (_) { return Number.POSITIVE_INFINITY; }
  }

  // Native messaging has a 64 KiB frame limit and the local IPC frame is the
  // same size. Leave room for the envelope's base64 and authentication fields.
  // The app remains the authoritative validator; this keeps hostile DOM input
  // from turning a normal classification into a transport-size failure.
  function fitEntryForNativeTransport(entry) {
    if (!isPlainRecord(entry) || !isPlainRecord(entry.evidence)) return null;
    const result = {
      requestID: entry.requestID,
      platform: entry.platform,
      entryID: entry.entryID,
      sourceID: entry.sourceID,
      sourceAliases: Array.isArray(entry.sourceAliases) ? entry.sourceAliases.slice(0, MAX.sourceAliases) : [],
      surface: entry.surface,
      evidence: {
        title: entry.evidence.title,
        text: entry.evidence.text,
        summary: entry.evidence.summary,
        suppliedTags: Array.isArray(entry.evidence.suppliedTags) ? entry.evidence.suppliedTags.slice() : [],
        metadata: { ...(isPlainRecord(entry.evidence.metadata) ? entry.evidence.metadata : {}) }
      }
    };
    // Collection queue observation fields are added beside `entry` by the
    // background worker. Reserve their worst-case envelope here so a fitted
    // entry cannot become oversized only after those fields are attached.
    const body = () => ({
      entry: result,
      firstObservedAtMilliseconds: Number.MAX_SAFE_INTEGER,
      lastObservedAtMilliseconds: Number.MAX_SAFE_INTEGER,
      observationCount: Number.MAX_SAFE_INTEGER
    });
    const fits = () => nativeBodyByteLength(body()) <= MAX.nativeBodyBytes;
    if (fits()) return result;

    // Metadata and excess tags are lower-value than readable page evidence.
    result.evidence.metadata = {};
    while (!fits() && result.evidence.suppliedTags.length) result.evidence.suppliedTags.pop();

    // A DOM string may be within the character contract yet exceed the byte
    // contract (for example, a long emoji-only description). Trim in a stable
    // order while retaining at least one evidence field where possible.
    for (const field of ["summary", "text", "title"]) {
      while (!fits() && typeof result.evidence[field] === "string") {
        const current = result.evidence[field];
        const excess = nativeBodyByteLength(body()) - MAX.nativeBodyBytes;
        const next = truncateUTF8(current, utf8Length(current) - excess - 64);
        if (!next || next === current) {
          result.evidence[field] = null;
          break;
        }
        result.evidence[field] = next;
      }
    }
    const hasEvidence = Boolean(result.evidence.title || result.evidence.text || result.evidence.summary || result.evidence.suppliedTags.length);
    return hasEvidence && fits() ? result : null;
  }

  function isBoundedText(value, maximum) {
    return typeof value === "string" && value.length > 0 && value.length <= maximum && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
  }

  function normalizeTagList(value) {
    if (!Array.isArray(value) || value.length > MAX.returnedTags) return null;
    const tags = [];
    const seen = new Set();
    for (const item of value) {
      if (!isPlainRecord(item)
        || !isBoundedText(item.id, MAX.tag)
        || !isBoundedText(item.name, MAX.tag)
        || typeof item.lightColorHex !== "string"
        || !/^#[0-9a-f]{6}$/i.test(item.lightColorHex)
        || typeof item.darkColorHex !== "string"
        || !/^#[0-9a-f]{6}$/i.test(item.darkColorHex)
        || seen.has(item.id)) {
        return null;
      }
      seen.add(item.id);
      tags.push({
        id: item.id,
        name: item.name,
        lightColorHex: item.lightColorHex.toUpperCase(),
        darkColorHex: item.darkColorHex.toUpperCase(),
        // Model confidence 1..5 (0 = unknown). Lets custom content-block rules
        // gate on confidence; absent/invalid coerces to 0.
        confidence: Number.isInteger(item.confidence) && item.confidence >= 0 && item.confidence <= 5 ? item.confidence : 0
      });
    }
    return tags;
  }


  const VIDEO_TAG_FAILURE_CODES = new Set([
    "limitReached", "rateLimited", "signInRequired", "accessDenied",
    "modelUnavailable", "serviceUnavailable", "connectionIssue",
    "invalidResponse", "requestRejected", "taggingFailed"
  ]);

  function normalizedFailureCode(value, tags) {
    if (value.failureCode == null) return null;
    if (!VIDEO_TAG_FAILURE_CODES.has(value.failureCode)
      || tags.length || value.pending === true || value.skipped === true) return false;
    return value.failureCode;
  }

  // Local-LLM rework: validates a per-video tags reply, keyed by the video's
  // entryID (not the creator). `pending` is true when the app has queued
  // classification and the caller should re-request shortly.
  function normalizeVideoTagsResponse(value, expectedPlatform, expectedEntryID) {
    if (!isPlainRecord(value)
      || !isBoundedText(expectedPlatform, MAX.platform)
      || !isBoundedText(expectedEntryID, MAX.id)
      || expectedEntryID.indexOf(`${expectedPlatform}:`) !== 0
      || value.platformID !== expectedPlatform
      || value.entryID !== expectedEntryID) {
      return null;
    }
    const tags = normalizeTagList(value.tags);
    if (tags === null) return null;
    const failureCode = normalizedFailureCode(value, tags);
    return failureCode === false ? null : {
      platformID: expectedPlatform,
      entryID: expectedEntryID,
      tags,
      predicted: value.predicted === true,
      pending: value.pending === true,
      skipped: value.skipped === true,
      failureCode
    };
  }

  // Local-LLM rework: batched per-video reply, keyed by entryID, each item
  // carrying a `pending` flag. Any structural problem rejects the whole batch
  // with null.
  function normalizeVideoTagsBatchResponse(value, expectedPlatform, expectedEntryIDs) {
    if (!isPlainRecord(value)
      || !isBoundedText(expectedPlatform, MAX.platform)
      || value.platformID !== expectedPlatform
      || !Array.isArray(value.items)
      || value.items.length > MAX.videoTagsBatchItems) {
      return null;
    }
    const expected = expectedEntryIDs instanceof Set
      ? expectedEntryIDs
      : new Set(Array.isArray(expectedEntryIDs) ? expectedEntryIDs : []);
    const results = new Map();
    for (const item of value.items) {
      if (!isPlainRecord(item)
        || !isBoundedText(item.entryID, MAX.id)
        || item.entryID.indexOf(`${expectedPlatform}:`) !== 0
        || !expected.has(item.entryID)
        || results.has(item.entryID)) {
        return null;
      }
      const tags = normalizeTagList(item.tags);
      if (tags === null) return null;
      const failureCode = normalizedFailureCode(item, tags);
      if (failureCode === false) return null;
      results.set(item.entryID, {
        tags, predicted: item.predicted === true, pending: item.pending === true,
        skipped: item.skipped === true, failureCode
      });
    }
    return results;
  }

  // Validates an unsolicited hub push of freshly resolved video tags. Unlike
  // the batch response there is no expected-entryID set — the push announces
  // completions the browser did not just ask for — but every other bound is the
  // same all-or-nothing check, so a malformed frame drops entirely.
  function normalizeVideoTagsBroadcast(value) {
    if (!isPlainRecord(value)
      || !isBoundedText(value.platformID, MAX.platform)
      || !Array.isArray(value.items)
      || value.items.length === 0
      || value.items.length > MAX.videoTagsBatchItems) {
      return null;
    }
    const platform = value.platformID;
    const items = [];
    const seen = new Set();
    for (const item of value.items) {
      if (!isPlainRecord(item)
        || !isBoundedText(item.entryID, MAX.id)
        || item.entryID.indexOf(`${platform}:`) !== 0
        || seen.has(item.entryID)) {
        return null;
      }
      const tags = normalizeTagList(item.tags);
      if (tags === null) return null;
      const failureCode = normalizedFailureCode(item, tags);
      if (failureCode === false) return null;
      seen.add(item.entryID);
      items.push({
        entryID: item.entryID, tags, predicted: item.predicted === true,
        pending: item.pending === true, skipped: item.skipped === true, failureCode
      });
    }
    return { platformID: platform, items };
  }

  function parseYouTubeURL(value, base) {
    const input = cleanText(value, 2048);
    if (!input) return null;
    if (typeof global.URL === "function") {
      try {
        const url = new global.URL(input, base || "https://www.youtube.com/");
        if (url.protocol !== "http:" && url.protocol !== "https:") return null;
        return { hostname: url.hostname.replace(/\.$/, "").toLowerCase(), pathname: url.pathname || "/", query: url.search || "" };
      } catch (_) { return null; }
    }
    let absolute = input;
    if (!/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(absolute)) {
      const baseMatch = typeof base === "string" && base.match(/^(https?):\/\/([^/?#]+)(?:\/[^?#]*)?/i);
      if (!baseMatch || /[@]/.test(baseMatch[2])) return null;
      absolute = `https://${baseMatch[2]}${absolute.startsWith("/") ? absolute : `/${absolute}`}`;
    }
    const match = absolute.match(/^(https?):\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?(?:#.*)?$/i);
    if (!match || /[@]/.test(match[2])) return null;
    const hostname = match[2].replace(/:\d+$/, "").replace(/\.$/, "").toLowerCase();
    return { hostname, pathname: match[3] || "/", query: match[4] || "" };
  }

  function isTrustedYouTubeURL(value, base) {
    const parsed = parseYouTubeURL(value, base);
    return Boolean(parsed && (parsed.hostname === "youtube.com" || parsed.hostname.endsWith(".youtube.com")));
  }

  // Collection is restricted to the small public-content platform inventory
  // that the extension already has reviewed profiles for. Keep this host
  // check here, beside the evidence normalizer, rather than trusting a page
  // supplied platform string in the background worker.
  function isTrustedCollectionURL(platform, value, base) {
    const parsed = parseYouTubeURL(value, base);
    if (!parsed) return false;
    const host = parsed.hostname;
    switch (platform) {
      case "youtube": return host === "youtube.com" || host.endsWith(".youtube.com");
      case "facebook": return host === "facebook.com" || host.endsWith(".facebook.com");
      case "instagram": return host === "instagram.com" || host.endsWith(".instagram.com");
      case "twitch": return host === "twitch.tv" || host.endsWith(".twitch.tv") || host === "clips.twitch.tv";
      case "reddit": return host === "reddit.com" || host.endsWith(".reddit.com");
      case "discord": return (host === "discord.com" || host.endsWith(".discord.com") || host === "discordapp.com" || host.endsWith(".discordapp.com"))
        && /^\/channels\/[0-9]{6,24}\/[0-9]{6,24}(?:\/[0-9]{6,24})?\/?$/.test(parsed.pathname);
      case "twitter": return host === "twitter.com" || host.endsWith(".twitter.com") || host === "x.com" || host.endsWith(".x.com");
      case "bluesky": return host === "bsky.app" || host.endsWith(".bsky.app");
      case "threads": return host === "threads.com" || host.endsWith(".threads.com");
      case "substack": return host === "substack.com" || host.endsWith(".substack.com");
      case "bilibili": return host === "bilibili.com" || host.endsWith(".bilibili.com");
      case "rumble": return host === "rumble.com" || host.endsWith(".rumble.com");
      case "pinterest": return host === "pinterest.com" || host.endsWith(".pinterest.com");
      case "tumblr": return host === "tumblr.com" || host.endsWith(".tumblr.com");
      case "peertube": return host === "peertube.tv" || host.endsWith(".peertube.tv");
      case "pixelfed": return host === "pixelfed.social" || host.endsWith(".pixelfed.social");
      default: return false;
    }
  }

  // The collector and feed rules must agree on which video a card represents.
  // Keep DOM order even when list or tracking parameters precede v.
  function youtubeCardVideo(root, base) {
    const selector = 'a#thumbnail[href], a#video-title-link[href], a[href*="watch?"], a[href*="/shorts/"], a[href*="/live/"]';
    for (const anchor of root.querySelectorAll(selector)) {
      const href = anchor.getAttribute("href");
      const id = youtubeVideoIDFromURL(href, base);
      if (id) return { id, href };
    }
    return null;
  }

  function youtubeVideoIDFromURL(value, base) {
    const parsed = parseYouTubeURL(value, base);
    if (!parsed || !(parsed.hostname === "youtube.com" || parsed.hostname.endsWith(".youtube.com"))) return null;
    let candidate = null;
    if (parsed.pathname === "/watch") {
      const query = parsed.query.slice(1);
      const match = query.match(/(?:^|&)v=([^&]*)/);
      candidate = match && match[1];
    } else {
      const match = parsed.pathname.match(/^\/(?:shorts|live)\/([A-Za-z0-9_-]{11})\/?$/);
      candidate = match && match[1];
    }
    return typeof candidate === "string" && /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : null;
  }

  // This is transient tagging input, separate from source icons, collection
  // metadata and fingerprints. Keep the card and worker allowlists identical.
  function imageEvidencePolicy(raw) {
    const own = key => raw && Object.hasOwn(raw, key) ? raw[key] : undefined;
    const limit = own("postWordLimit");
    const types = own("enabledYouTubeEntryTypes");
    return {
      videoThumbnails: own("videoThumbnails") === true,
      postImages: own("postImages") === true,
      otherImages: own("otherImages") === true,
      postWordLimit: Number.isInteger(limit) && limit >= 1 && limit <= 1000 ? limit : 100,
      enabledYouTubeEntryTypes: Array.isArray(types)
        ? [...new Set(types.filter(type => ["video", "short", "live", "post"].includes(type)))] : []
    };
  }

  function acceptsImage(policy, platform, entryType) {
    const safe = imageEvidencePolicy(policy);
    if (platform === "youtube") {
      if (!safe.enabledYouTubeEntryTypes.includes(entryType)) return false;
      return entryType === "post" ? safe.postImages : safe.videoThumbnails;
    }
    if (platform === "bilibili") return entryType === "video" && safe.videoThumbnails;
    if (platform === "twitter" && entryType === "other") return safe.otherImages;
    if (platform === "twitter" && entryType === "mixed") return safe.postImages && safe.otherImages;
    return (platform === "reddit" || platform === "twitter") && entryType === "post" && safe.postImages;
  }

  function mediaKind(platform, type, entryID) {
    if (typeof entryID !== "string") return null;
    if (platform === "youtube") {
      if (type === "post" && /^youtube:post:[\w-]{3,128}$/.test(entryID)) return "community";
      if (["video", "short", "live"].includes(type) && /^youtube:video:[\w-]{11}$/.test(entryID)) return "thumbnail";
    }
    if (platform === "bilibili" && type === "video" && /^bilibili:video:BV[\w-]{3,128}$/.test(entryID)) return "cover";
    if (platform === "reddit" && type === "post" && /^reddit:post:[\w-]{3,128}$/.test(entryID)) return "reddit";
    if (platform === "twitter" && /^twitter:status:\d{6,32}$/.test(entryID)) {
      if (type === "post") return "photo";
      if (type === "other") return "preview";
      if (type === "mixed") return "mixed";
    }
    return null;
  }

  function approvedMedia(kind, raw, id) {
    if (kind === "mixed") return approvedMedia("photo", raw, id) || approvedMedia("preview", raw, id);
    if (typeof raw !== "string" || raw.length > 2048 || !raw.startsWith("https://")) return null;
    const url = new URL(raw);
    if (url.href !== raw || url.username || url.password || url.port || raw.includes("#")) return null;
    const { hostname, pathname, search } = url;
    // Never carry through arbitrary query strings. Only Reddit's signed image
    // transformations and Twitter's typed size/format have query semantics here.
    url.search = "";
    switch (kind) {
      case "thumbnail": {
        const match = pathname.match(/^\/(?:vi|vi_webp|vi_live)\/([\w-]{11})\/(?:[0-3]|(?:hq|mq|sd|maxres)?default|hq720|oardefault|sardefault)(?:_(?:live|oar\d|custom_\d))?\.(?:jpg|webp)$/);
        return hostname === "i.ytimg.com" && match?.[1] === id ? url.href : null;
      }
      case "community":
        return hostname === "yt3.ggpht.com"
          && /^\/[\w-]{16,512}=[sw]\d{3,4}(?:-h\d{2,4})?(?:-(?:c|p|rw|nd|df|v1|fcrop64=1,[a-fA-F0-9]{16})){0,10}$/.test(pathname)
          ? url.href : null;
      case "cover":
        return /^i[0-2]\.hdslb\.com$/.test(hostname)
          && /^\/bfs\/archive\/[\w-]{8,128}\.(?:jpg|jpeg|png|webp)(?:@[\w!_-]{1,80}\.(?:webp|avif|jpg))?$/.test(pathname)
          ? url.href.replace(/\.avif$/, ".webp") : null;
      case "reddit": {
        if (!/^\/[\w-]{6,200}\.(?:png|jpe?g|webp)$/i.test(pathname)) return null;
        if (hostname === "i.redd.it") return url.href;
        if (hostname !== "preview.redd.it") return null;
        if (!search) return url.href;
        const parts = search.slice(1).split("&");
        if (parts.length !== new Set(parts.map(pair => pair.split("=")[0])).size) return null;
        return parts.every(pair => /^(?:(?:width|height)=\d{1,4}|crop=(?:smart|center)|auto=webp|format=(?:pjpg|png|webp)|s=[a-f\d]{40})$/.test(pair)) ? raw : null;
      }
      case "photo":
      case "preview": {
        if (hostname !== "pbs.twimg.com") return null;
        const path = kind === "photo" ? /^\/media\/[\w-]{6,80}(?:\.(?:jpg|png|webp))?$/
          : /^\/card_img\/\d{6,24}\/[\w-]{6,80}(?:\.(?:jpg|png|webp))?$/;
        if (!path.test(pathname)) return null;
        if (pathname.includes(".")) return url.href;
        const format = new URLSearchParams(search).get("format");
        return ["jpg", "png", "webp"].includes(format) ? url.href + "?format=" + format + "&name=small" : null;
      }
      default: return null;
    }
  }

  const MEDIA_SELECTORS = Object.freeze({
    thumbnail: 'ytd-thumbnail img, yt-thumbnail-view-model img, a#thumbnail img, a[href*="/shorts/"] img, a[href*="watch?"] img, a[href*="/live/"] img',
    community: "ytd-backstage-image-renderer img",
    cover: 'a[href*="/video/BV"] img',
    reddit: '[slot="post-media-container"] img, [data-post-click-location="image"] img, shreddit-gallery img, gallery-carousel img, img[slot="image"]',
    photo: '[data-testid="tweetPhoto"] img',
    preview: '[data-testid="card.wrapper"] img, [data-testid="card.layoutLarge.media"] img, [data-testid="card.layoutSmall.media"] img'
  });
  const EXCLUDED_MEDIA = [
    "[hidden]", "[is-ad]", "[is-promoted]", "[promoted]", ".promoted", ".ad-report",
    "ytd-ad-slot-renderer", "ytd-promoted-video-renderer", "ytd-promoted-sparkles-web-renderer",
    "ytd-in-feed-ad-layout-renderer", "ytd-comment-thread-renderer", "ytd-comment-renderer", "#comments",
    "ytd-comment-view-model", "#shared-post", "#avatar", "#avatar-link", "yt-avatar-shape", ".avatar",
    "shreddit-comment", "shreddit-crosspost", "blockquote", '[data-testid="quoteTweet"]',
    '[data-testid^="UserAvatar-Container"]', '[data-testid="placementTracking"]'
  ].join(",");

  const COMMUNITY_POST = "ytd-post-renderer, ytd-backstage-post-renderer";

  function communityOwner(root, id) {
    // Match the collector's own permalink. Captions, replies and attachments
    // can link to an entirely different post or contain another post renderer.
    const owner = root.matches(COMMUNITY_POST) ? root : root.querySelector(COMMUNITY_POST) || root;
    for (const link of owner.querySelectorAll('a[href*="/post/"]')) {
      if ((link.closest(COMMUNITY_POST) || root) !== owner
        || link.closest("#content-text, #home-content-text, #attachment, " + EXCLUDED_MEDIA)) continue;
      try {
        const url = new URL(link.getAttribute("href"), "https://www.youtube.com/");
        if (url.protocol !== "https:" || !isTrustedYouTubeURL(url.href)) continue;
        const match = url.pathname.match(/^\/post\/([\w-]{3,128})\/?$/);
        if (match) return match[1] === id ? owner : null;
      } catch (_) { /* Not a permalink. */ }
    }
    return null;
  }

  function ownsMedia(kind, root, image, id) {
    const anchor = image.closest("a[href]");
    const href = anchor && root.contains(anchor) ? anchor.getAttribute("href") : null;
    if (kind === "thumbnail") return !href || youtubeVideoIDFromURL(href, "https://www.youtube.com/") === id;
    if (kind === "community") {
      const embedded = image.closest("ytd-video-renderer, ytd-rich-grid-media, yt-lockup-view-model, #content-text, #home-content-text");
      return (image.closest(COMMUNITY_POST) || root) === root && (!embedded || !root.contains(embedded));
    }
    if (kind === "cover") {
      if (!href) return false;
      const link = new URL(href, "https://www.bilibili.com/");
      return isTrustedCollectionURL("bilibili", link.href) && link.pathname.replace(/\/$/, "") === "/video/" + id;
    }
    if (kind === "reddit") {
      const post = image.closest("shreddit-post");
      if (post !== root || (post.id && post.id !== "t3_" + id)) return false;
      const link = post.getAttribute("permalink");
      if (!link) return !!post.id;
      const url = new URL(link, "https://www.reddit.com/");
      return isTrustedCollectionURL("reddit", url.href) && url.pathname.match(/^\/r\/[^/]+\/comments\/([\w-]+)(?:\/|$)/)?.[1] === id;
    }
    if (image.closest("article") !== root || root.querySelector('[data-testid="promotedIndicator"]')) return false;
    const quote = image.closest('div[role="link"]');
    if (quote && root.contains(quote) && quote.querySelector('[data-testid="User-Name"], [data-testid="tweetText"]')) return false;
    const route = kind === "photo" ? href : root.querySelector('a[href*="/status/"]')?.getAttribute("href");
    if (!route) return false;
    const link = new URL(route, "https://x.com/");
    const match = link.pathname.match(/^\/[\w]+\/status\/(\d+)(\/photo\/[1-4])?\/?$/);
    return isTrustedCollectionURL("twitter", link.href) && match?.[1] === id && (kind !== "photo" || !!match[2]);
  }

  function renderedMedia(image) {
    if (image.closest(EXCLUDED_MEDIA)) return false;
    if (image.checkVisibility) return image.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true });
    const view = image.ownerDocument.defaultView;
    for (let node = image; node; node = node.parentElement) {
      const style = view.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    }
    return true;
  }

  function classificationImageURLs(platform, entryType, root, entryID) {
    const kind = mediaKind(platform, entryType, entryID);
    if (!kind || !root?.isConnected || root.nodeType !== 1) return [];
    if (kind === "mixed") {
      // Keep ownership and CDN checks specific to each attachment. A card
      // preview URL under a tweetPhoto node is invalid even with both enabled.
      const photos = classificationImageURLs(platform, "post", root, entryID);
      const previews = classificationImageURLs(platform, "other", root, entryID);
      return photos.concat(previews).slice(0, 20);
    }
    const limit = kind === "thumbnail" || kind === "cover" ? 1 : 20;
    const images = new Map();
    const id = entryID.split(":")[2];
    if (kind === "community") {
      root = communityOwner(root, id);
      if (!root) return [];
    }
    for (const image of root.querySelectorAll(MEDIA_SELECTORS[kind])) {
      try {
        if (!renderedMedia(image) || !ownsMedia(kind, root, image, id)) continue;
        const src = image.currentSrc || image.getAttribute("src");
        const url = approvedMedia(kind, src?.startsWith("//") ? "https:" + src : src, id);
        if (!url) continue;
        const key = kind === "community" ? url.split("=")[0] : url.split("?")[0];
        if (!images.has(key)) images.set(key, url);
        if (images.size === limit) break;
      } catch (_) { /* Invalid or incomplete rendered candidate. */ }
    }
    return Array.from(images.values());
  }

  const MAX_DOWNLOAD_BYTES = 3 * 1024 * 1024;
  function safeImageSize(width, height) {
    return width >= 32 && height >= 32 && width <= 4096 && height <= 4096 && width * height <= 8000000;
  }

  // Reject oversized rasters before allocating a bitmap. The browser decoder
  // still validates the full file and we recheck its actual output below.
  function safeRaster(bytes, type) {
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (type === "image/png" && data.getUint32(0) === 0x89504e47 && data.getUint32(12) === 0x49484452)
      return safeImageSize(data.getUint32(16), data.getUint32(20));
    if (type === "image/webp" && data.getUint32(0) === 0x52494646 && data.getUint32(8) === 0x57454250) {
      switch (data.getUint32(12)) {
        case 0x56503820: // VP8 (lossy)
          return safeImageSize(data.getUint16(26, true) & 16383, data.getUint16(28, true) & 16383);
        case 0x5650384c: { // VP8L (lossless)
          const bits = data.getUint32(21, true);
          return safeImageSize((bits & 16383) + 1, ((bits >>> 14) & 16383) + 1);
        }
        case 0x56503858: // VP8X (extended, static only)
          return !(bytes[20] & 2) && safeImageSize((data.getUint32(24, true) & 0xffffff) + 1,
            (data.getUint32(27, true) & 0xffffff) + 1);
      }
    }
    if (type === "image/jpeg" && data.getUint16(0) === 0xffd8) {
      for (let i = 2; i + 9 < bytes.length && bytes[i] === 0xff;) {
        if (bytes[i + 1] === 0xff) { i++; continue; }
        const size = data.getUint16(i + 2);
        if (size < 2 || size > bytes.length - i - 2) return false;
        if ([0xc0, 0xc1, 0xc2].includes(bytes[i + 1])) return safeImageSize(data.getUint16(i + 7), data.getUint16(i + 5));
        if (bytes[i + 1] === 0xda) return false;
        i += 2 + size;
      }
    }
    return false;
  }

  async function loadJPEG(url, signal, byteLimit) {
    const response = await global.fetch(url, {
      credentials: "omit", redirect: "error", cache: "no-store", referrer: "", referrerPolicy: "no-referrer",
      headers: { Accept: "image/jpeg,image/webp,image/png" }, signal
    });
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (response.status !== 200 || response.redirected || (response.url && response.url !== url)
      || !["image/jpeg", "image/png", "image/webp"].includes(type)
      || Number(response.headers.get("content-length")) > MAX_DOWNLOAD_BYTES) return null;
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_DOWNLOAD_BYTES || chunks.length >= 4096) return null;
      chunks.push(value);
    }
    if (!length || signal.aborted) return null;
    const blob = new Blob(chunks, { type });
    if (!safeRaster(new Uint8Array(await blob.arrayBuffer()), type) || signal.aborted) return null;
    const bitmap = await global.createImageBitmap(blob);
    try {
      if (signal.aborted || !safeImageSize(bitmap.width, bitmap.height)) return null;
      // Draw pixels only, never forward source bytes or metadata. Retry at a
      // smaller size for complex images that exceed the tagging frame budget.
      const maxEdge = Math.min(512, Math.round(2.5 * Math.sqrt(byteLimit)));
      for (const [edge, quality] of [[maxEdge, 0.78], [maxEdge * 0.75, 0.65], [maxEdge / 2, 0.55]]) {
        const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
        const canvas = new global.OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality });
        if (signal.aborted || jpeg.type !== "image/jpeg") return null;
        if (jpeg.size && jpeg.size <= byteLimit) {
          const bytes = new Uint8Array(await jpeg.arrayBuffer());
          return global.btoa(String.fromCharCode(...bytes));
        }
      }
      return null;
    } finally { bitmap.close(); }
  }

  async function classificationJPEG(platform, entryType, url, entryID, byteLimit = 42000) {
    let timer, controller;
    try {
      const kind = mediaKind(platform, entryType, entryID);
      if (!Number.isInteger(byteLimit) || byteLimit < 2000 || byteLimit > 42000
        || !kind || !url || approvedMedia(kind, url, entryID.split(":")[2]) !== url
        || typeof global.OffscreenCanvas !== "function" || typeof global.createImageBitmap !== "function") return null;
      controller = new AbortController();
      const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), 10000); });
      return await Promise.race([loadJPEG(url, controller.signal, byteLimit), timeout]);
    } catch (_) {
      return null;
    } finally {
      if (controller) controller.abort();
      if (timer != null) clearTimeout(timer);
    }
  }

  function entryFingerprint(entry) {
    if (!isPlainRecord(entry) || !isPlainRecord(entry.evidence)) return null;
    const evidence = entry.evidence;
    const add = (parts, value) => {
      const text = typeof value === "string" ? value : value == null ? "" : String(value);
      parts.push(`${text.length}:${text}`);
    };
    const parts = [];
    add(parts, entry.platform);
    add(parts, entry.surface);
    add(parts, entry.entryID);
    add(parts, entry.sourceID);
    add(parts, evidence.title);
    add(parts, evidence.text);
    add(parts, evidence.summary);
    for (const tag of Array.isArray(evidence.suppliedTags) ? evidence.suppliedTags : []) add(parts, tag);
    const metadata = isPlainRecord(evidence.metadata) ? evidence.metadata : {};
    for (const key of Object.keys(metadata).sort()) {
      add(parts, key);
      add(parts, metadata[key]);
    }
    let hash = 0x811c9dc5;
    const material = parts.join("\u001f");
    for (let index = 0; index < material.length; index++) {
      hash ^= material.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    return `vc1-${(hash >>> 0).toString(16).padStart(8, "0")}`;
  }

  global.VaultClassifierExtensionContract = Object.freeze({
    protocolVersion: 1,
    maximumNativeBodyBytes: MAX.nativeBodyBytes,
    normalizeEvidence,
    fitEntryForNativeTransport,
    nativeBodyByteLength,
    isTrustedYouTubeURL,
    isTrustedCollectionURL,
    isTrustedSourceIconURL,
    imageEvidencePolicy,
    acceptsImage,
    classificationImageURLs,
    classificationJPEG,
    youtubeCardVideo,
    youtubeVideoIDFromURL,
    entryFingerprint,
    normalizeVideoTagsResponse,
    normalizeVideoTagsBatchResponse,
    normalizeVideoTagsBroadcast,
    randomID
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
