// Vault Classifier collection route over the shared local Vault hub.
//
// The browser sends bounded rendered entries only after its collection setting
// and the corresponding local Vault Classifier platform binding are both on.
(function () {
  "use strict";
  if (self.__vaultClassifierBridge) return;
  self.__vaultClassifierBridge = true;

  const C = self.VaultClassifierExtensionContract;
  if (!C || typeof C.fitEntryForNativeTransport !== "function" || typeof C.isTrustedCollectionURL !== "function" || typeof chrome === "undefined" || !chrome.runtime) return;

  const COLLECTION_QUEUE_KEY = "__vault_classifier_collection_queue_v1__";
  const COLLECTION_QUEUE_VERSION = 1;
  const COLLECTION_QUEUE_MAX_ITEMS = 512;
  const COLLECTION_QUEUE_MAX_BYTES = 8 * 1024 * 1024;
  const COLLECTION_QUEUE_TTL_MS = 24 * 60 * 60 * 1000;
  const DIAGNOSTIC_EVENTS = new Set([
    "collector-started",
    "collection-info-requested",
    "collection-info-enabled",
    "collection-info-disabled",
    "collection-info-failed",
    "page-evidence-ready",
    "page-evidence-missing",
    "collection-requested",
    "collection-accepted",
    "collection-rejected"
  ]);
  const DIAGNOSTIC_DETAILS = new Set([
    "missing-video-id",
    "missing-watch-root",
    "missing-content-id",
    "missing-content-root",
    "missing-title",
    "missing-creator",
    "missing-source",
    "runtime-last-error",
    "bridge-unavailable",
    "rejected",
    "timeout"
  ]);
  let collectionQueueState = null;
  let collectionQueueMutation = Promise.resolve();
  let collectionQueueFlush = null;
  let collectionQueueFlushScheduled = false;

  function sessionStorageGet(defaults) {
    return new Promise((resolve) => {
      if (typeof chrome.storage?.session?.get !== "function") {
        resolve(defaults);
        return;
      }
      try {
        chrome.storage.session.get(defaults, (result) => {
          if (chrome.runtime.lastError) return resolve(defaults);
          resolve(result || defaults);
        });
      } catch (_) {
        resolve(defaults);
      }
    });
  }

  function sessionStorageSet(value) {
    return new Promise((resolve) => {
      if (typeof chrome.storage?.session?.set !== "function") {
        resolve(false);
        return;
      }
      try {
        chrome.storage.session.set(value, () => resolve(!chrome.runtime.lastError));
      } catch (_) {
        resolve(false);
      }
    });
  }

  // Activation belongs to the native Classifier, including new group defaults.
  function hubRequest(operation, body) {
    const hub = self.CBClassifierHub;
    if (!hub || typeof hub.request !== "function") {
      return Promise.reject(new Error("The shared Vault bridge is unavailable."));
    }
    return hub.request(operation, body);
  }

  function publishDiagnostic(entry) {
    try {
      if (typeof self.CBRecordVaultClassifierDiagnostic === "function") {
        self.CBRecordVaultClassifierDiagnostic(entry);
      }
    } catch (_) {}
  }

  function queueDiagnostic(event, state, outcome) {
    publishDiagnostic({
      platform: "bridge",
      event,
      detail: `pending-${state.items.length}`,
      outcome
    });
  }

  function queueEntryKey(entry) {
    return `${entry.platform}\u001f${entry.entryID}`;
  }

  function cleanQueuePlatformIDs(value) {
    return Array.isArray(value)
      ? [...new Set(value.filter((id) => typeof id === "string" && /^[a-z0-9-]{1,64}$/.test(id)))].sort()
      : [];
  }

  function boundedObservation(value, fallback) {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : fallback;
  }

  function defaultQueueState() {
    return {
      version: COLLECTION_QUEUE_VERSION,
      authorizedPlatformIDs: [],
      items: [],
      droppedCount: 0
    };
  }

  function sanitizeQueueItem(value, now) {
    if (!value || typeof value !== "object") return null;
    const normalized = C.normalizeEvidence(value.entry);
    const entry = normalized && C.fitEntryForNativeTransport(normalized);
    if (!entry || !entry.platform || !entry.entryID || !entry.sourceID) return null;
    const firstObservedAtMilliseconds = boundedObservation(value.firstObservedAtMilliseconds, now);
    const lastObservedAtMilliseconds = Math.max(
      firstObservedAtMilliseconds,
      boundedObservation(value.lastObservedAtMilliseconds, firstObservedAtMilliseconds)
    );
    if (now - lastObservedAtMilliseconds > COLLECTION_QUEUE_TTL_MS) return null;
    return {
      key: queueEntryKey(entry),
      entry,
      firstObservedAtMilliseconds,
      lastObservedAtMilliseconds,
      observationCount: Math.min(Number.MAX_SAFE_INTEGER, boundedObservation(value.observationCount, 1)),
      revision: Math.min(Number.MAX_SAFE_INTEGER, boundedObservation(value.revision, 1))
    };
  }

  function queueByteLength(state) {
    return C.nativeBodyByteLength(state);
  }

  function enforceQueueBounds(state, now = Date.now()) {
    const priorDropped = state.droppedCount;
    const items = [];
    const indexes = new Map();
    for (const rawItem of state.items) {
      const item = sanitizeQueueItem(rawItem, now);
      if (!item) {
        state.droppedCount = Math.min(Number.MAX_SAFE_INTEGER, state.droppedCount + 1);
        continue;
      }
      const existingIndex = indexes.get(item.key);
      if (existingIndex === undefined) {
        indexes.set(item.key, items.length);
        items.push(item);
      } else if (items[existingIndex].revision <= item.revision) {
        items[existingIndex] = item;
      }
    }
    items.sort((lhs, rhs) =>
      lhs.firstObservedAtMilliseconds - rhs.firstObservedAtMilliseconds
      || lhs.key.localeCompare(rhs.key)
    );
    state.items = items;
    while (state.items.length > COLLECTION_QUEUE_MAX_ITEMS || queueByteLength(state) > COLLECTION_QUEUE_MAX_BYTES) {
      state.items.shift();
      state.droppedCount = Math.min(Number.MAX_SAFE_INTEGER, state.droppedCount + 1);
    }
    if (state.droppedCount > priorDropped) {
      queueDiagnostic("collection-dropped", state, "bounded");
    }
    return state;
  }

  async function loadQueueState() {
    if (collectionQueueState) return collectionQueueState;
    const stored = await sessionStorageGet({ [COLLECTION_QUEUE_KEY]: null });
    const raw = stored[COLLECTION_QUEUE_KEY];
    const state = defaultQueueState();
    if (raw && typeof raw === "object") {
      state.authorizedPlatformIDs = cleanQueuePlatformIDs(raw.authorizedPlatformIDs);
      state.items = Array.isArray(raw.items) ? raw.items : [];
      state.droppedCount = Math.min(
        Number.MAX_SAFE_INTEGER,
        Math.max(0, Number.isSafeInteger(raw.droppedCount) ? raw.droppedCount : 0)
      );
    }
    collectionQueueState = enforceQueueBounds(state);
    return collectionQueueState;
  }

  function mutateQueue(mutator) {
    const operation = collectionQueueMutation
      .catch(() => {})
      .then(async () => {
        const state = await loadQueueState();
        const result = await mutator(state);
        enforceQueueBounds(state);
        await sessionStorageSet({ [COLLECTION_QUEUE_KEY]: state });
        return result;
      });
    collectionQueueMutation = operation.catch(() => {});
    return operation;
  }

  function richerText(existing, incoming) {
    if (typeof incoming !== "string" || !incoming) return existing || null;
    if (typeof existing !== "string" || !existing) return incoming;
    return incoming.length >= existing.length ? incoming : existing;
  }

  function mergeQueuedEntries(existing, incoming) {
    if (existing.platform !== incoming.platform
      || existing.entryID !== incoming.entryID
      || existing.sourceID !== incoming.sourceID) {
      return incoming;
    }
    const oldEvidence = existing.evidence || {};
    const newEvidence = incoming.evidence || {};
    const tags = [...new Set([
      ...(Array.isArray(oldEvidence.suppliedTags) ? oldEvidence.suppliedTags : []),
      ...(Array.isArray(newEvidence.suppliedTags) ? newEvidence.suppliedTags : [])
    ])].slice(0, 64);
    return C.fitEntryForNativeTransport(C.normalizeEvidence({
      ...existing,
      ...incoming,
      requestID: incoming.requestID || existing.requestID,
      surface: existing.surface === "page" || incoming.surface === "page" ? "page" : "feed",
      evidence: {
        title: newEvidence.title || oldEvidence.title,
        text: richerText(oldEvidence.text, newEvidence.text),
        summary: richerText(oldEvidence.summary, newEvidence.summary),
        suppliedTags: tags,
        metadata: {
          ...(oldEvidence.metadata || {}),
          ...(newEvidence.metadata || {})
        }
      }
    })) || incoming;
  }

  async function replaceAuthorizedPlatforms(enabledPlatformIDs) {
    const enabled = cleanQueuePlatformIDs(enabledPlatformIDs);
    const enabledSet = new Set(enabled);
    return mutateQueue((state) => {
      const previousCount = state.items.length;
      state.authorizedPlatformIDs = enabled;
      state.items = state.items.filter((item) => enabledSet.has(item.entry.platform));
      const removed = previousCount - state.items.length;
      if (removed > 0) {
        state.droppedCount = Math.min(Number.MAX_SAFE_INTEGER, state.droppedCount + removed);
        queueDiagnostic("collection-dropped", state, "disabled");
      }
      return state;
    });
  }

  async function enqueueCollection(entry) {
    if (typeof chrome.storage?.session?.set !== "function") {
      return { accepted: false, reason: "session-storage-unavailable" };
    }
    return mutateQueue((state) => {
      if (!state.authorizedPlatformIDs.includes(entry.platform)) {
        return { accepted: false, reason: "collection-not-authorized" };
      }
      const now = Date.now();
      const key = queueEntryKey(entry);
      const index = state.items.findIndex((item) => item.key === key);
      if (index >= 0) {
        const prior = state.items[index];
        state.items[index] = {
          key,
          entry: mergeQueuedEntries(prior.entry, entry),
          firstObservedAtMilliseconds: Math.min(prior.firstObservedAtMilliseconds, now),
          lastObservedAtMilliseconds: now,
          observationCount: Math.min(Number.MAX_SAFE_INTEGER, prior.observationCount + 1),
          revision: Math.min(Number.MAX_SAFE_INTEGER, prior.revision + 1)
        };
      } else {
        state.items.push({
          key,
          entry,
          firstObservedAtMilliseconds: now,
          lastObservedAtMilliseconds: now,
          observationCount: 1,
          revision: 1
        });
      }
      enforceQueueBounds(state, now);
      queueDiagnostic("collection-queued", state, "session");
      return {
        accepted: true,
        queued: true,
        queueDepth: state.items.length,
        droppedCount: state.droppedCount
      };
    });
  }

  async function flushCollectionQueue() {
    if (collectionQueueFlush) return collectionQueueFlush;
    collectionQueueFlush = (async () => {
      let info;
      try {
        info = await hubRequest("collection-info", {});
      } catch (_) {
        return { flushed: 0 };
      }
      const enabledPlatformIDs = Array.isArray(info?.enabledPlatformIDs) ? info.enabledPlatformIDs : [];
      await replaceAuthorizedPlatforms(enabledPlatformIDs);
      let flushed = 0;
      for (;;) {
        const candidate = await mutateQueue((state) => state.items[0]
          ? JSON.parse(JSON.stringify(state.items[0]))
          : null);
        if (!candidate) break;
        let response;
        try {
          response = await hubRequest("collect", {
            entry: candidate.entry,
            firstObservedAtMilliseconds: candidate.firstObservedAtMilliseconds,
            lastObservedAtMilliseconds: candidate.lastObservedAtMilliseconds,
            observationCount: candidate.observationCount
          });
        } catch (_) {
          break;
        }
        const acknowledged = Boolean(response && typeof response.accepted === "boolean");
        if (!acknowledged) break;
        await mutateQueue((state) => {
          const index = state.items.findIndex((item) => item.key === candidate.key);
          if (index < 0 || state.items[index].revision !== candidate.revision) return;
          state.items.splice(index, 1);
          if (response.accepted !== true) {
            state.droppedCount = Math.min(Number.MAX_SAFE_INTEGER, state.droppedCount + 1);
            queueDiagnostic("collection-dropped", state, "rejected");
          }
        });
        if (response.accepted === true) {
          flushed += 1;
          const state = await loadQueueState();
          queueDiagnostic("collection-flushed", state, "vault");
        }
      }
      return { flushed };
    })().finally(() => {
      collectionQueueFlush = null;
    });
    return collectionQueueFlush;
  }

  function scheduleCollectionQueueFlush() {
    if (collectionQueueFlushScheduled) return;
    collectionQueueFlushScheduled = true;
    setTimeout(() => {
      collectionQueueFlushScheduled = false;
      void flushCollectionQueue();
    }, 0);
  }

  self.CBFlushVaultClassifierCollectionQueue = flushCollectionQueue;
  self.CBVaultClassifierCollectionQueueStatus = async () => {
    const state = await loadQueueState();
    return {
      pendingCount: state.items.length,
      droppedCount: state.droppedCount,
      bytes: queueByteLength(state)
    };
  };

  function validDiagnostic(event, detail) {
    return DIAGNOSTIC_EVENTS.has(event) && (detail == null || DIAGNOSTIC_DETAILS.has(detail));
  }

  async function forwardDiagnostic(platform, event, detail) {
    if (!validDiagnostic(event, detail)) return { ok: false, accepted: false };
    publishDiagnostic({ platform, event, detail, outcome: "extension" });
    try {
      const body = await hubRequest("diagnostic", {
        platformID: platform,
        event,
        ...(detail ? { detail } : {})
      });
      const accepted = Boolean(body && body.accepted === true);
      publishDiagnostic({ platform, event, detail, outcome: accepted ? "vault-received" : "rejected" });
      return { ok: accepted, accepted };
    } catch (_) {
      publishDiagnostic({ platform, event, detail: "bridge-unavailable", outcome: "unavailable" });
      return { ok: false, accepted: false };
    }
  }

  // The adapter requests this before it reads or sends any rendered entry.
  // This makes the app-owned opt-in authoritative: absent or unavailable
  // settings mean no platform metadata leaves the page at all.
  async function collectionInfo(platform, { recheckOnly = false } = {}) {
    try {
      const body = await hubRequest("collection-info", {});
      if (recheckOnly && (!Array.isArray(body?.enabledPlatformIDs) || !Array.isArray(body?.taggingPlatformIDs))) {
        return { ok: false, enabled: false };
      }
      const enabledPlatformIDs = Array.isArray(body && body.enabledPlatformIDs)
        ? body.enabledPlatformIDs.filter((id) => typeof id === "string" && id.length > 0 && id.length <= 64)
        : [];
      // A carousel can recheck consent for each queued slot. These reads
      // must not trigger a storage rewrite or a queue flush per attachment.
      if (!recheckOnly) {
        await replaceAuthorizedPlatforms(enabledPlatformIDs);
        // Mirror the app's dev-env flag so content scripts auto-enable dev logging.
        await syncDevMode(body && body.developmentMode === true);
        scheduleCollectionQueueFlush();
      }
      const enabled = enabledPlatformIDs.includes(platform);
      const tagging = enabled && cleanQueuePlatformIDs(body?.taggingPlatformIDs).includes(platform);
      const policy = tagging && body?.evidencePolicies?.[platform];
      return { ok: true, enabled, tagging,
        ...(policy && typeof policy === "object" && !Array.isArray(policy)
          ? { evidencePolicy: C.imageEvidencePolicy(policy) } : {}) };
    } catch (error) {
      return { ok: false, enabled: false, reason: String(error && error.message || error) };
    }
  }

  async function collect(rawEntry, expectedPlatform) {
    const normalized = C.normalizeEvidence(rawEntry);
    if (!normalized || normalized.platform !== expectedPlatform || !normalized.entryID || !normalized.sourceID) {
      return { ok: false, accepted: false, reason: "invalid-collection-entry" };
    }
    const entry = C.fitEntryForNativeTransport(normalized);
    if (!entry) return { ok: false, accepted: false, reason: "oversized-collection-entry" };
    const queued = await enqueueCollection(entry);
    if (queued.accepted) scheduleCollectionQueueFlush();
    return { ok: Boolean(queued.accepted), ...queued };
  }

  // Local-LLM rework: resolves ONE video's tags, keyed by the video's entryID +
  // evidence (the pill is now per-video). Returns pending:true when the app has
  // queued classification and the caller should re-request shortly.
  // Keep media out of the history queue, diagnostics, storage and model URLs.
  // Limit simultaneous decodes across all tabs, including carousel items.
  const POLICY_UNAVAILABLE = Symbol("policy-unavailable");
  const mediaWaiters = [];
  let decoding = 0;
  async function encodeAttachment(platform, item, url, limit) {
    const queued = decoding >= 3;
    if (queued) {
      if (mediaWaiters.length >= 96) return null;
      await new Promise(resolve => mediaWaiters.push(resolve));
    } else decoding++;
    try {
      if (queued) {
        const current = await collectionInfo(platform, { recheckOnly: true });
        if (!current.ok) return POLICY_UNAVAILABLE;
        if (!current.tagging || !C.acceptsImage(current.evidencePolicy, platform, item.entryType)) return null;
      }
      return await C.classificationJPEG(platform, item.entryType, url, item.entryID, limit);
    } finally {
      if (mediaWaiters.length) mediaWaiters.shift()();
      else decoding--;
    }
  }

  function frameSize(body) {
    // Foundation escapes slashes when serializing incoming JSON again.
    return C.nativeBodyByteLength(body) + (JSON.stringify(body).match(/\//g) || []).length;
  }

  async function prepareEvidence(platform, item, raw, info) {
    if (!info.ok) return POLICY_UNAVAILABLE;
    if (!info.tagging) return null;
    const urls = Array.isArray(raw?.imageURLs)
      ? [...new Set(raw.imageURLs.slice(0, 20).filter(u => typeof u === "string" && u.length <= 2048))] : [];
    const only = raw?.imageOnly === true;
    if (only && !["post", "other", "mixed"].includes(item.entryType)) return null;
    // Only capable native versions recognize a lookup with no image as
    // saved-only. An older version might classify the placeholder as text.
    const fallback = current => {
      if (!only) return item;
      return current.evidencePolicy ? { ...item, imageOnly: true } : null;
    };
    if (!urls.length || !C.acceptsImage(info.evidencePolicy, platform, item.entryType)) return fallback(info);
    if (["video", "short", "live"].includes(item.entryType)) urls.splice(1);
    const budget = Math.floor(42000 / urls.length);
    const images = (await Promise.all(urls.map(u => encodeAttachment(platform, item, u, budget)))).filter(Boolean);
    if (images.includes(POLICY_UNAVAILABLE)) return POLICY_UNAVAILABLE;
    // Check again even after conversion failure: a confirmed pause removes a
    // pill, whereas losing the connection must retain the previous verdict.
    const current = await collectionInfo(platform, { recheckOnly: true });
    if (!current.ok) return POLICY_UNAVAILABLE;
    if (!current.tagging) return null;
    if (!images.length || !C.acceptsImage(current.evidencePolicy, platform, item.entryType)) return fallback(current);
    const withImages = { ...item, imageJPEGs: images, ...(only ? { imageOnly: true } : {}) };
    return frameSize({ platformID: platform, items: [withImages] }) <= 88000 ? withImages : fallback(current);
  }

  async function videoTags(platform, entryID, creatorID, title, summary, text, entryType, newAppearance, raw) {
    if (typeof entryID !== "string" || entryID.length === 0 || entryID.length > 256 || !entryID.startsWith(`${platform}:`)
      || typeof creatorID !== "string" || creatorID.length === 0 || creatorID.length > 256 || !creatorID.startsWith(`${platform}:`)
      || typeof title !== "string" || title.length === 0 || title.length > 500) {
      return { ok: false, tags: [], pending: false };
    }
    try {
      const info = await collectionInfo(platform);
      if (!info.tagging) {
        return { ok: true, platformID: platform, entryID, tags: [], pending: false,
          ...(info.ok ? { skipped: true } : { failureCode: "connectionIssue" }) };
      }
      const item = await prepareEvidence(platform, {
        platformID: platform, entryID, creatorID, title,
        ...(typeof entryType === "string" && /^[a-z-]{1,32}$/.test(entryType) ? { entryType } : {}),
        ...(newAppearance === true ? { newAppearance: true } : {}),
        ...(typeof summary === "string" && summary ? { summary: summary.slice(0, 4000) } : {}),
        ...(typeof text === "string" && text ? { text: text.slice(0, 4000) } : {})
      }, raw, info);
      if (!item || item === POLICY_UNAVAILABLE) {
        return { ok: true, platformID: platform, entryID, tags: [], pending: false,
          ...(item === POLICY_UNAVAILABLE ? { failureCode: "connectionIssue" } : { skipped: true }) };
      }
      const body = await hubRequest("video-tags", item);
      const normalized = C.normalizeVideoTagsResponse?.(body, platform, entryID);
      return normalized
        ? { ok: true, platformID: normalized.platformID, entryID: normalized.entryID, tags: normalized.tags, predicted: normalized.predicted, pending: normalized.pending, skipped: normalized.skipped, failureCode: normalized.failureCode }
        : { ok: false, tags: [], pending: false };
    } catch (_) {
      return { ok: false, tags: [], pending: false };
    }
  }

  // Batched per-video tags: a viewport of cards resolved in one hub round-trip.
  // Each item may come back pending:true (classification queued); the caller
  // re-requests shortly and the pill fills in from the decision cache.
  async function videoTagsBatch(platform, rawItems) {
    if (typeof platform !== "string" || !Array.isArray(rawItems) || rawItems.length === 0) {
      return { ok: false, items: [] };
    }
    const items = [];
    const sources = new Map();
    for (const raw of rawItems) {
      const entryID = raw && typeof raw.entryID === "string" ? raw.entryID : null;
      const creatorID = raw && typeof raw.creatorID === "string" ? raw.creatorID : null;
      const title = raw && typeof raw.title === "string" ? raw.title : null;
      if (!entryID || entryID.length === 0 || entryID.length > 256 || !entryID.startsWith(`${platform}:`)
        || !creatorID || creatorID.length === 0 || creatorID.length > 256 || !creatorID.startsWith(`${platform}:`)
        || !title || title.length === 0 || title.length > 500
        || sources.has(entryID)) {
        continue;
      }
      sources.set(entryID, raw);
      const item = { entryID, creatorID, title };
      if (typeof raw.entryType === "string" && /^[a-z-]{1,32}$/.test(raw.entryType)) item.entryType = raw.entryType;
      if (raw.newAppearance === true) item.newAppearance = true;
      if (typeof raw.summary === "string" && raw.summary) item.summary = raw.summary.slice(0, 4000);
      if (typeof raw.text === "string" && raw.text) item.text = raw.text.slice(0, 4000);
      items.push(item);
      if (items.length >= 64) break;
    }
    if (!items.length) return { ok: true, platformID: platform, items: [] };
    try {
      const info = await collectionInfo(platform);
      if (!info.tagging) {
        // An unavailable activation check authorizes no inference, but is
        // distinct from a confirmed pause, which intentionally removes pills.
        const status = info.ok ? { skipped: true } : { failureCode: "connectionIssue" };
        return { ok: true, platformID: platform, items: items.map(({ entryID }) => ({ entryID, tags: [], ...status })) };
      }
      const results = new Map();
      const send = async group => {
        const body = await hubRequest("video-tags-batch", { platformID: platform, items: group });
        const expected = new Set(group.map(item => item.entryID));
        const replies = C.normalizeVideoTagsBatchResponse?.(body, platform, expected);
        if (!replies) throw new Error("Invalid batch reply");
        for (const [id, value] of replies) results.set(id, value);
      };
      let group = [];
      let bytes = 128;
      for (const item of items) {
        const raw = sources.get(item.entryID);
        // A preceding carousel can take several seconds. Authorize each later
        // download afresh and send its pixels immediately after the final check.
        const current = item !== items[0] && Array.isArray(raw.imageURLs) && raw.imageURLs.length
          ? await collectionInfo(platform, { recheckOnly: true }) : info;
        const prepared = await prepareEvidence(platform, item, raw, current);
        if (!prepared || prepared === POLICY_UNAVAILABLE) {
          results.set(item.entryID, { tags: [], ...(prepared === POLICY_UNAVAILABLE
            ? { failureCode: "connectionIssue" } : { skipped: true }) });
          continue;
        }
        if (prepared.imageJPEGs) {
          await send([prepared]);
          continue;
        }
        const size = frameSize(prepared) + 1;
        if (group.length && bytes + size > 88000) {
          await send(group);
          group = [];
          bytes = 128;
        }
        group.push(prepared);
        bytes += size;
      }
      if (group.length) await send(group);
      return {
        ok: true,
        platformID: platform,
        items: [...results.entries()].map(([entryID, value]) => ({ entryID, tags: value.tags, predicted: value.predicted, pending: value.pending, skipped: value.skipped, failureCode: value.failureCode }))
      };
    } catch (_) {
      return { ok: false, items: [] };
    }
  }

  // The predictable tag choices for a platform's classifier types — used by the
  // in-page pill UI to offer add-a-tag options. Read-only.
  function validTag(tag) {
    return tag && typeof tag.id === "string" && tag.id.length > 0 && tag.id.length <= 256
      && typeof tag.name === "string" && tag.name.length > 0 && tag.name.length <= 200
      && typeof tag.lightColorHex === "string" && typeof tag.darkColorHex === "string";
  }
  async function classifierTaxonomy(platform) {
    try {
      const byType = new Map();
      let offset = 0;
      for (;;) {
        const body = await hubRequest("classifier-taxonomy", { platformID: platform, offset, limit: 128 });
        if (!body || body.platformID !== platform || !Array.isArray(body.types)) return { ok: false, types: [] };
        for (const type of body.types) {
          if (typeof type.typeID !== "string" || !type.typeID) continue;
          let entry = byType.get(type.typeID);
          if (!entry) { entry = { typeID: type.typeID, name: String(type.name || "").slice(0, 200), tags: [], ids: new Set() }; byType.set(type.typeID, entry); }
          for (const tag of Array.isArray(type.tags) ? type.tags : []) {
            if (validTag(tag) && !entry.ids.has(tag.id)) { entry.ids.add(tag.id); entry.tags.push(tag); }
          }
        }
        if (body.nextOffset == null) break;
        if (!Number.isSafeInteger(body.nextOffset) || body.nextOffset <= offset) return { ok: false, types: [] };
        offset = body.nextOffset;
      }
      const types = [...byType.values()].filter(type => type.tags.length).map(({ ids, ...type }) => type);
      return { ok: true, platformID: platform, types };
    } catch (_) {
      return { ok: false, types: [] };
    }
  }

  // Apply a user correction: the authoritative tag set for one video under one
  // classifier type. Returns the resolved tags; the app also broadcasts the
  // update so every open tab's pill for this video refreshes.
  async function submitCorrection(platform, entryID, creatorID, typeID, correctTagIDs) {
    if (typeof entryID !== "string" || !entryID.startsWith(`${platform}:`) || entryID.length > 256
      || typeof creatorID !== "string" || !creatorID.startsWith(`${platform}:`) || creatorID.length > 256
      || typeof typeID !== "string" || typeID.length === 0 || typeID.length > 256
      || !Array.isArray(correctTagIDs) || correctTagIDs.length > 32
      || !correctTagIDs.every((id) => typeof id === "string" && id.length > 0 && id.length <= 256)) {
      return { ok: false };
    }
    try {
      const uniqueTagIDs = [...new Set(correctTagIDs)];
      const body = await hubRequest("submit-correction", { platformID: platform, entryID, creatorID, typeID, correctTagIDs: uniqueTagIDs });
      if (!body || body.platformID !== platform || body.entryID !== entryID || !Array.isArray(body.tags)) return { ok: false };
      return { ok: true, platformID: platform, entryID, tags: body.tags.filter(validTag).slice(0, 16) };
    } catch (_) {
      return { ok: false };
    }
  }

  // Mirrors the native app's dev-env flag into local storage so content scripts
  // (tag-ui, collector) auto-enable dev logging without a manual "debug mode"
  // toggle. Only writes on change.
  let cbVaultDevMode = false;
  async function syncDevMode(dev) {
    const next = dev === true;
    if (next === cbVaultDevMode) return;
    cbVaultDevMode = next;
    try {
      await new Promise((resolve) => {
        chrome.storage.local.set({ vaultDevMode: next }, () => { void chrome.runtime.lastError; resolve(); });
      });
    } catch (_) {}
  }

  // Dev-only: forward a structured log line from an extension layer into the
  // native unified dev log. Fire-and-forget; the native side only persists it in
  // the development environment.
  async function forwardDevLog(layer, event, fields) {
    try {
      await hubRequest("dev-log", {
        layer: String(layer || "ext").slice(0, 32),
        event: String(event || "").slice(0, 200),
        fields: fields && typeof fields === "object" && !Array.isArray(fields) ? fields : {}
      });
    } catch (_) {}
  }

  function collectionPlatformForSender(sender, requestedPlatform) {
    if (!sender || (sender.id && sender.id !== chrome.runtime.id)) return null;
    const pageURL = typeof sender.url === "string" ? sender.url : sender.tab && sender.tab.url;
    if (typeof requestedPlatform !== "string" || requestedPlatform.length === 0 || requestedPlatform.length > 64) return null;
    return C.isTrustedCollectionURL(requestedPlatform, pageURL) ? requestedPlatform : null;
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== "vault-classifier-collection-info") return false;
    const platform = collectionPlatformForSender(sender, typeof message.platform === "string" ? message.platform : "youtube");
    if (!platform) return false;
    collectionInfo(platform)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, enabled: false }));
    return true;
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== "vault-classifier-diagnostic") return false;
    const platform = collectionPlatformForSender(sender, message.platform);
    const event = typeof message.event === "string" ? message.event : "";
    const detail = typeof message.detail === "string" ? message.detail : null;
    if (!platform || !validDiagnostic(event, detail)) return false;
    forwardDiagnostic(platform, event, detail)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, accepted: false }));
    return true;
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const platform = message && message.entry && typeof message.entry.platform === "string" ? message.entry.platform : null;
    if (!message || message.type !== "vault-classifier-collect" || !collectionPlatformForSender(sender, platform)) return false;
    publishDiagnostic({ platform, event: "collection-requested", detail: null, outcome: "extension" });
    collect(message.entry, platform)
      .then((response) => {
        if (!response.accepted) {
          publishDiagnostic({ platform, event: "collection-rejected", detail: "rejected", outcome: "rejected" });
        }
        sendResponse(response);
      })
      .catch(() => sendResponse({ ok: false, accepted: false }));
    return true;
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const platform = message && typeof message.platform === "string" ? message.platform : null;
    const entryID = message && typeof message.entryID === "string" ? message.entryID : null;
    const creatorID = message && typeof message.creatorID === "string" ? message.creatorID : null;
    if (!message
      || message.type !== "vault-classifier-video-tags"
      || !collectionPlatformForSender(sender, platform)
      || !entryID
      || !entryID.startsWith(`${platform}:`)
      || entryID.length > 256) {
      return false;
    }
    videoTags(platform, entryID, creatorID, typeof message.title === "string" ? message.title : "", message.summary, message.text, message.entryType, message.newAppearance, message)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, tags: [], pending: false }));
    return true;
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const platform = message && typeof message.platform === "string" ? message.platform : null;
    if (!message
      || message.type !== "vault-classifier-video-tags-batch"
      || !collectionPlatformForSender(sender, platform)
      || !Array.isArray(message.items)) {
      return false;
    }
    videoTagsBatch(platform, message.items)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, items: [] }));
    return true;
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const platform = message && typeof message.platform === "string" ? message.platform : null;
    if (!message || message.type !== "vault-classifier-classifier-taxonomy" || !collectionPlatformForSender(sender, platform)) return false;
    classifierTaxonomy(platform)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, types: [] }));
    return true;
  });

  // The popup's tag-filter editor offers the classifier's own tag names as
  // suggestions. Read-only and answered ONLY to this extension's own pages: our
  // id AND a sender URL on our own origin. A content script's sender.url is the
  // WEB page it runs in, so it can never pass — and the editor must still work
  // when it is opened as a full tab (sender.tab is set then), which an earlier
  // "no tab" check wrongly refused (found by the live end-to-end run).
  function isOwnExtensionPage(sender) {
    if (!sender || sender.id !== chrome.runtime.id) return false;
    const origin = chrome.runtime.getURL("");
    return typeof sender.url === "string" && sender.url.startsWith(origin);
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== "vault-classifier-tag-names") return false;
    const platform = typeof message.platform === "string" ? message.platform : "";
    if (!isOwnExtensionPage(sender) || !platform || platform.length > 64) return false;
    classifierTaxonomy(platform)
      .then((result) => {
        const names = [];
        const seen = new Set();
        for (const type of (result && result.types) || []) {
          for (const tag of type.tags) {
            const key = tag.name.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            names.push(tag.name);
          }
        }
        sendResponse({ ok: Boolean(result && result.ok), names });
      })
      .catch(() => sendResponse({ ok: false, names: [] }));
    return true;
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const platform = message && typeof message.platform === "string" ? message.platform : null;
    if (!message || message.type !== "vault-classifier-submit-correction" || !collectionPlatformForSender(sender, platform)) return false;
    submitCorrection(
      platform,
      typeof message.entryID === "string" ? message.entryID : "",
      typeof message.creatorID === "string" ? message.creatorID : "",
      typeof message.typeID === "string" ? message.typeID : "",
      Array.isArray(message.correctTagIDs) ? message.correctTagIDs : []
    )
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false }));
    return true;
  });

  // Unsolicited hub push: classification finished for one or more videos.
  // After contract validation, fan the resolved tags out to every tab trusted
  // for the platform; tag-ui swaps provisional pills in place without another
  // request round-trip.
  function handleClassifierBroadcast(frame) {
    if (frame?.operation === "classifier-state-updated") {
      if (!frame.body || typeof frame.body !== "object" || Array.isArray(frame.body)) return;
      chrome.tabs?.query?.({}, (tabs) => {
        if (chrome.runtime.lastError) return;
        for (const tab of tabs || []) {
          if (typeof tab?.id !== "number" || typeof tab.url !== "string") continue;
          const platform = ["youtube", "reddit", "twitter", "bilibili"].find(id => C.isTrustedCollectionURL(id, tab.url));
          if (!platform) continue;
          try { chrome.tabs.sendMessage(tab.id, { type: "vault-classifier-state-updated", platform }, () => { void chrome.runtime.lastError; }); } catch (_) {}
        }
      });
      return;
    }
    if (!frame || frame.operation !== "video-tags-updated") return;
    const normalized = C.normalizeVideoTagsBroadcast?.(frame.body);
    if (!normalized || typeof chrome.tabs?.query !== "function") return;
    chrome.tabs.query({}, (tabs) => {
      if (chrome.runtime.lastError) return;
      for (const tab of tabs || []) {
        if (!tab || typeof tab.id !== "number" || typeof tab.url !== "string"
          || !C.isTrustedCollectionURL(normalized.platformID, tab.url)) {
          continue;
        }
        try {
          chrome.tabs.sendMessage(
            tab.id,
            { type: "vault-classifier-video-tags-updated", platform: normalized.platformID, items: normalized.items },
            () => { void chrome.runtime.lastError; }
          );
        } catch (_) {}
      }
    });
  }
  self.CBClassifierBroadcastReceive = handleClassifierBroadcast;

  // Dev-only unified log forwarding from content-script layers. Fire-and-forget.
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (!message || message.type !== "vault-classifier-dev-log"
      || (sender && sender.id && sender.id !== chrome.runtime.id)) {
      return false;
    }
    forwardDevLog(message.layer, message.event, message.fields);
    return false;
  });

  scheduleCollectionQueueFlush();

})();
