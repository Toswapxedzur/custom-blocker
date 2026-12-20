// Offline worker VM. Use the real consent/bridge code with a fake hub and codec.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = name => fs.readFileSync(path.join(__dirname, "..", "vault-classifier-" + name + ".js"), "utf8");
const jpeg = "/9j/2Q==";
const image = n => "https://yt3.ggpht.com/publicAttachment_" + n + "=s512";
const post = { entryID: "youtube:post:Example", creatorID: "youtube:handle:@example", title: "[Image-only post]",
  entryType: "post", imageOnly: true, imageURLs: [image(0)] };
const allow = { postImages: true, otherImages: true, enabledYouTubeEntryTypes: ["post"] };
const noImages = { ...allow, postImages: false };
const tag = { id: "saved", name: "Saved", lightColorHex: "#111111", darkColorHex: "#EEEEEE" };
const plain = value => JSON.parse(JSON.stringify(value));

function fixture(platform = "youtube") {
  const listeners = [];
  const state = { policy: allow, checks: 0, calls: [], sends: [], records: [], paused: false, failAt: 0 };
  const storage = { get(defaults, cb) { cb(defaults); }, set(value, cb) { state.records.push(plain(value)); cb(); } };
  const hub = { async request(operation, body) {
    if (operation === "collection-info") {
      if (++state.checks === state.failAt) throw Error("disconnected");
      if (state.checks === state.malformedAt) return null;
      return extension({ enabledPlatformIDs: [platform], taggingPlatformIDs: state.paused ? [] : [platform],
        ...(state.policy ? { evidencePolicies: { [platform]: state.policy } } : {}) });
    }
    state.sends.push(plain(body));
    const reply = ({ entryID }) => ({ entryID, tags: [tag] });
    if (operation === "video-tags") return extension({ platformID: platform, ...reply(body) });
    if (operation === "video-tags-batch") return extension({ platformID: platform, items: body.items.map(reply) });
    throw Error("unexpected operation " + operation);
  } };
  const worker = vm.createContext({
    URL, TextEncoder, CBClassifierHub: hub, CBRecordVaultClassifierDiagnostic(entry) { state.records.push(plain(entry)); },
    // Do not run the unrelated periodic collection-queue flush in this fixture.
    setTimeout() {}, chrome: { storage: { session: storage, local: storage }, runtime: {
      id: "fixture", onMessage: { addListener(fn) { listeners.push(fn); } }
    } }
  });
  worker.self = worker;
  function extension(value) {
    worker.payload = JSON.stringify(value);
    return vm.runInContext("JSON.parse(payload)", worker);
  }
  vm.runInContext(source("contract"), worker);
  worker.VaultClassifierExtensionContract = {
    ...worker.VaultClassifierExtensionContract,
    async classificationJPEG(platform, type, url, entryID, budget) {
      state.calls.push({ platform, type, url, entryID, budget });
      return state.codec ? state.codec(state.calls.length) : jpeg;
    }
  };
  vm.runInContext(source("bridge"), worker);
  const sender = extension({ id: "fixture", url: platform === "twitter" ? "https://x.com/home" : "https://www.youtube.com/" });
  state.dispatch = (batch, ...items) => new Promise((resolve, reject) => {
    const message = extension({ platform, type: "vault-classifier-video-tags" + (batch ? "-batch" : ""),
      ...(batch ? { items } : items[0]) });
    const timer = setTimeout(() => reject(Error("bridge did not answer")), 1500);
    const respond = result => {
      clearTimeout(timer);
      resolve(plain(result));
    };
    assert(listeners.some(fn => fn(message, sender, respond)));
  });
  return state;
}

async function exercise(batch) {
  const send = async (state, item = post) => {
    const result = await state.dispatch(batch, item);
    assert(result.ok);
    assert(!JSON.stringify([result, state.records, state.sends]).includes("https://"), "no attachment URL leaves the bridge");
    assert(!JSON.stringify(state.records).includes(jpeg), "no pixels in storage or diagnostics");
    return batch ? result.items[0] : result;
  };
  const sent = state => batch ? state.sends[0].items[0] : state.sends[0];
  for (const scenario of ["no URLs", "denied", "conversion failed", "revoked in flight"]) {
    const state = fixture();
    if (scenario === "denied") state.policy = noImages;
    if (scenario === "conversion failed") state.codec = () => null;
    if (scenario === "revoked in flight") state.codec = () => { state.policy = noImages; return jpeg; };
    const result = await send(state, scenario === "no URLs" ? { ...post, imageURLs: [] } : post);
    assert.equal(result.tags[0].id, "saved", scenario);
    assert.equal(sent(state).imageOnly, true);
    assert.equal(sent(state).imageJPEGs, undefined);
    assert.equal(state.calls.length, ["no URLs", "denied"].includes(scenario) ? 0 : 1);
  }
  const old = fixture();
  old.policy = null;
  assert.equal((await send(old)).skipped, true);
  assert.equal(old.sends.length + old.calls.length, 0, "no placeholder sent to old native");
  const text = { ...post, imageOnly: false, title: "Caption" };
  assert.equal((await send(old, text)).tags[0].id, "saved");
  assert.equal(sent(old).imageOnly, undefined);
  const success = fixture();
  assert.equal((await send(success, { ...post, imageURLs: [image(0), image(0), image(1)] })).tags[0].id, "saved");
  assert.deepEqual(sent(success).imageJPEGs, [jpeg, jpeg]);
  assert.deepEqual(success.calls.map(c => c.budget), [21000, 21000]);
  assert.equal(sent(success).imageOnly, true);

  const malformed = fixture();
  malformed.malformedAt = 2;
  assert.equal((await send(malformed)).failureCode, "connectionIssue");
  assert.equal(malformed.sends.length, 0);
  const carousel = { ...post, imageURLs: Array.from({ length: 4 }, (_, i) => image(i)) };
  for (const scenario of ["disconnect after decode", "disconnect after wait", "revoke while queued", "pause after decode"]) {
    const state = fixture();
    const queued = scenario.endsWith("wait") || scenario.endsWith("queued");
    if (scenario.startsWith("disconnect")) state.failAt = 2;
    state.codec = n => {
      if (scenario === "revoke while queued" && n === 3) state.policy = noImages;
      if (scenario === "pause after decode") state.paused = true;
      return jpeg;
    };
    const result = await send(state, queued ? carousel : post);
    assert.equal(state.calls.length, queued ? 3 : 1, scenario);
    if (scenario.startsWith("disconnect")) {
      assert.equal(result.failureCode, "connectionIssue", scenario);
      assert(!result.skipped && !state.sends.length);
    } else if (queued) {
      assert.equal(sent(state).imageOnly, true);
      assert.equal(sent(state).imageJPEGs, undefined);
    } else assert(result.skipped && !state.sends.length);
  }

  const mixed = { ...post, entryID: "twitter:status:123456", creatorID: "twitter:account:example", entryType: "mixed",
    imageURLs: ["https://pbs.twimg.com/media/ExamplePhoto.jpg", "https://pbs.twimg.com/card_img/123456/ExamplePreview.jpg"] };
  const tweet = fixture("twitter");
  await send(tweet, mixed);
  assert.deepEqual(sent(tweet).imageJPEGs, [jpeg, jpeg]);
  assert.equal(sent(tweet).entryType, "mixed");
  const stale = fixture("twitter");
  stale.policy = { ...allow, otherImages: false };
  await send(stale, mixed);
  assert.equal(stale.calls.length, 0);
  assert.equal(sent(stale).imageOnly, true);
}

(async () => {
  await exercise(false);
  await exercise(true);
  const batch = fixture();
  batch.codec = () => { batch.policy = noImages; return jpeg; };
  const result = await batch.dispatch(true, post, { ...post, entryID: "youtube:post:Second" });
  assert.equal(batch.calls.length, 1, "the next item must not use pre-revocation consent");
  assert.equal(result.items.length, 2);
  assert(batch.sends.flatMap(request => request.items).every(item => item.imageOnly && !item.imageJPEGs));
  console.log("PASS single/batch saved-only, old native, queued and in-flight revocation, disconnect, mixed posts, URL privacy");
})().catch(error => { console.error(error); process.exitCode = 1; });
