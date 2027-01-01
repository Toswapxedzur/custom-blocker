/* What the editor writes (owner 2026-09-26): only what the user changed. It
   writes the groups it edited, by id, into the stored list as it is now; it
   never rewrites other groups, their lines or the runtime state (usage,
   snooze counting, links — the service worker / Mac Vault own those), and a
   change made elsewhere shows at once under the user's unsaved field edits.
   Boots popup.js under the inert DOM of runner-popup-boot.js. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const storage = new Map();
const nativeEditor = process.argv.includes("--native");
let popupGroupWrites = 0;
const inertFn = () => new Proxy(function () {}, { get: (_t, p) => (p === "then" ? undefined : inertFn()), apply: () => undefined });
function makeElement(id) {
  const listeners = [];
  const el = {
    id: id || "", tagName: "DIV", value: "", checked: false, disabled: false, hidden: false, textContent: "", innerHTML: "", innerText: "",
    style: new Proxy({}, { get: (t, p) => (p in t ? t[p] : (typeof p === "string" ? "" : undefined)), set: (t, p, v) => { t[p] = v; return true; } }),
    dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, attributes: [],
    children: [], childNodes: [], firstChild: null, lastChild: null, parentElement: null, parentNode: null, nextElementSibling: null,
    addEventListener: (type, fn) => listeners.push({ type, fn }), removeEventListener() {}, dispatchEvent: () => true,
    appendChild: (c) => c, removeChild: (c) => c, insertBefore: (c) => c, replaceChildren() {}, remove() {}, append() {}, prepend() {}, after() {}, before() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, hasAttribute: () => false, toggleAttribute() {},
    querySelector: () => makeElement(), querySelectorAll: () => [], closest: () => null, contains: () => false, matches: () => false,
    focus() {}, blur() {}, click() {}, select() {}, scrollIntoView() {}, getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }),
    getContext: () => null, cloneNode: () => makeElement(), insertAdjacentHTML() {}, insertAdjacentElement: (p, e) => e, replaceWith() {},
    options: [], selectedIndex: 0, add() {}, scrollTop: 0, scrollHeight: 0, clientHeight: 0, offsetHeight: 0, offsetWidth: 0, ownerDocument: null
  };
  return el;
}
const elements = new Map();
const documentStub = {
  documentElement: makeElement("html"), body: makeElement("body"), head: makeElement("head"),
  readyState: "complete", title: "", hidden: false, visibilityState: "visible", activeElement: null,
  getElementById: (id) => { if (!elements.has(id)) elements.set(id, makeElement(id)); return elements.get(id); },
  querySelector: () => makeElement(), querySelectorAll: () => [], createElement: (tag) => { const e = makeElement(); e.tagName = String(tag).toUpperCase(); return e; },
  createTextNode: (t) => ({ textContent: t }), createDocumentFragment: () => makeElement(),
  addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, execCommand: () => false, hasFocus: () => false
};
const chrome = new Proxy({
  __cbShim: nativeEditor,
  storage: {
    local: {
      get: (keys, cb) => { const out = {}; if (keys && typeof keys === "object" && !Array.isArray(keys)) for (const [k, d] of Object.entries(keys)) out[k] = storage.has(k) ? storage.get(k) : d; else for (const k of [].concat(keys || [])) if (storage.has(k)) out[k] = storage.get(k); if (cb) cb(out); return Promise.resolve(out); },
      set: (obj, cb) => { if (Object.hasOwn(obj, "blockedGroups")) popupGroupWrites++; for (const [k, v] of Object.entries(obj)) storage.set(k, JSON.parse(JSON.stringify(v))); if (cb) cb(); return Promise.resolve(); },
      remove: () => Promise.resolve()
    },
    session: { get: () => Promise.resolve({}), set: () => Promise.resolve() },
    onChanged: { addListener() {}, removeListener() {} }
  },
  runtime: new Proxy({ id: "t", getManifest: () => ({ version: nativeEditor ? "2.2.7" : "0" }), getURL: (p) => `chrome-extension://t/${p}`, lastError: null, sendMessage: (m, cb) => { if (typeof cb === "function") cb({ ok: true }); return Promise.resolve({ ok: true }); } }, { get: (t, p) => (p in t ? t[p] : inertFn()) }),
  i18n: { getMessage: () => "", getUILanguage: () => "en" }
}, { get: (t, p) => (p in t ? t[p] : inertFn()) });

const errors = [];
const context = vm.createContext({
  chrome, document: documentStub, console: { log() {}, warn() {}, error: (...a) => errors.push("console.error " + a.map(String).join(" ").slice(0, 200)), debug() {}, info() {} },
  setTimeout: (fn) => { try { fn(); } catch (e) { errors.push("timer: " + e.message); } return 1; }, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
  requestAnimationFrame: (fn) => { try { fn(); } catch (e) { errors.push("raf: " + e.message); } return 1; }, cancelAnimationFrame() {},
  MutationObserver: class { observe() {} disconnect() {} }, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: { language: "en-US", languages: ["en-US"], clipboard: { writeText: () => Promise.resolve(), readText: () => Promise.resolve("") }, userAgent: "Chrome/999", userAgentData: { brands: [{ brand: "Google Chrome", version: "999" }] } },
  location: { href: "chrome-extension://t/popup.html", search: "", hash: "", hostname: "t", pathname: "/popup.html", origin: "chrome-extension://t" },
  URL, URLSearchParams, TextEncoder, TextDecoder, crypto: globalThis.crypto, fetch: () => Promise.reject(new Error("offline")),
  indexedDB: { open: () => ({ addEventListener() {} }) }, structuredClone: (v) => JSON.parse(JSON.stringify(v)),
  atob: (s) => Buffer.from(s, "base64").toString("binary"), btoa: (s) => Buffer.from(s, "binary").toString("base64"),
  getComputedStyle: () => ({ getPropertyValue: () => "" }), matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
  CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }, Event: class { constructor(type) { this.type = type; } },
  KeyboardEvent: class {}, HTMLElement: class {}, Node: class {}, Blob: class {}, FileReader: class {}, Image: class {}, performance: { now: () => 0 }
});
context.__CB_DESKTOP_PROGRAM_ID = nativeEditor ? "macapp" : undefined;
context.window = context; context.self = context; context.globalThis = context;
context.addEventListener = () => {}; context.removeEventListener = () => {}; context.dispatchEvent = () => true;


// The store before the editor opens: a site group that also names YouTube,
// and a custom group with a site list.
const SEED = [
  { id: "a1", name: "Focus", groupType: "site", enabled: true, mode: "instant", allowedMinutes: 15, resetIntervalHours: 24,
    activeDays: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"], timeWindowsText: "",
    scopes: [
      { id: "site-1", surface: "site", platform: null, action: "block", sites: ["news.example.com"], sitesExcept: false },
      { id: "items-1", surface: "items", platform: "youtube", action: "hide", form: "all", sourceMode: "include", sources: ["somecreator"], tagFilter: null }
    ] },
  { id: "c1", name: "Rule", groupType: "custom", enabled: true, mode: "instant", blockingRulesText: "(m,d,n,h,mi,u,helpers) => false",
    activeDays: ["monday"], timeWindowsText: "",
    scopes: [{ id: "site-1", surface: "site", platform: null, action: "block", sites: ["rule.example.com"], sitesExcept: false }] }
];
if (nativeEditor) SEED[0].scopes.push({ id: "apps-1", surface: "apps", action: "block", apps: [{ id: "old.app" }], appsExcept: false });
storage.set("blockedGroups", JSON.parse(JSON.stringify(SEED)));
if (nativeEditor) {
  storage.set("schemaVersion",3);
  storage.set("storageMetadata",{format:"vault.web-store",schemaVersion:3,product:"mac",writtenByAppVersion:"2.2.7"});
}

// Same script order as popup.html.
const html = fs.readFileSync(path.join(root, "popup.html"), "utf8");
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
let fatal = null;
for (const file of scripts) {
  try { vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file }); }
  catch (e) { fatal = `${file}: ${e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : e}`; break; }
}
// Route actual popup intent through an independently evaluated worker sharing
// this test store. No direct-write substitute: this covers the production IPC
// shape, worker latest-state merge and popup acknowledgement refresh together.
const worker = nativeEditor ? null : require("./runner-first-link.js").boot("chrome", storage);
const requests = [];
chrome.runtime.sendMessage = async message => {
  if (!["editor-definition-edit", "set-group-snooze", "reset-group-runtime"].includes(message?.type)) return {ok:true};
  requests.push(JSON.parse(JSON.stringify(message)));
  if (nativeEditor) {
    // Native transaction model: the canonical helper runs against fresh data,
    // and a reply mirrors committed definitions without an editor storage.set.
    const answer = context.CBGroupScopes.applyEditorRequest(JSON.parse(JSON.stringify(storage.get("blockedGroups"))), message, "desktop", {nowMs:Date.now()});
    storage.set("blockedGroups", JSON.parse(JSON.stringify(answer.groups)));
    return {ok:true, groups:answer.groups};
  }
  return new Promise((resolve, reject) => {
    for (const listener of worker.__messageListeners) {
      try {
        const held = listener(message, {id:'t', url:'chrome-extension://t/popup.html'}, reply=>{if(reply?.ok===false)console.log('EDITOR REPLY ERROR '+String(reply.error));resolve(reply);});
        if (held === true) return;
      } catch (error) { reject(error); return; }
    }
    reject(new Error('Editor IPC listener did not accept the popup request.'));
  });
};
let pass = 0; let fail = 0;
const check = (label, ok, detail) => { if (ok) { pass += 1; console.log(`PASS ${label}`); } else { fail += 1; console.log(`FAIL ${label} — ${JSON.stringify(detail)}`); } };
const run = (code) => vm.runInContext(code, context);
const stored = () => storage.get("blockedGroups");
const byId = (id) => stored().find((g) => g.id === id);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function checkCustomSnoozeConfirmation() {
  context.__originalCustom = run('structuredClone(state.groups.find(g => g.id === "c1"))');
  context.__selectedGroupId = run('state.selectedGroupId');
  context.__realNow = run('Date.now');
  const realSend = chrome.runtime.sendMessage;
  const fired = [];
  let answerNotice;
  context.testNow = Date.now();
  context.holdNotice = () => new Promise(resolve => { answerNotice = resolve; });
  chrome.runtime.sendMessage = async message => {
    if (message?.type === "fire-snooze-press") {
      fired.push(message);
      return { ok: true };
    }
    return realSend(message);
  };
  run(`Date.now = () => globalThis.testNow;
    cbDialog.confirm = () => holdNotice();
    state.selectedGroupId = "c1";
    Object.assign(state.groups.find(g => g.id === "c1"), {
      allowSnooze: true, snoozeConfirmations: 2, activeEventSource: "(on, v) => {}"
    });`);
  const fieldIds = ['snoozeMinutes', 'snoozeActivationDelay', 'snoozeCooldown', 'snoozeConfirmations'];
  const hiddenFields = new Map();
  for (const id of fieldIds) {
    elements.get(id).parentElement = { classList: { toggle: (_name, hidden) => hiddenFields.set(id, hidden) } };
  }
  run('updateSnoozeUI(state.groups.find(g => g.id === "c1"))');
  check('custom Snooze shows confirmations but hides ordinary timing fields',
    fieldIds.slice(0, 3).every(id => hiddenFields.get(id) === true) && hiddenFields.has('snoozeConfirmations') === false);
  run('updateSnoozeUI(state.groups.find(g => g.id === "a1"))');
  check('ordinary Snooze keeps its timing fields visible', fieldIds.slice(0, 3).every(id => hiddenFields.get(id) === false));
  for (const id of fieldIds) elements.get(id).parentElement = null;
  await run('startSnooze()');
  check('custom Snooze starts its configured confirmation steps',
    run('state.unfreezeFlow?.kind') === 'custom-snooze' && run('state.unfreezeFlow.confirmationsLeft') === 2 && fired.length === 0);
  await run('handleUnfreezeConfirm()');
  check('custom Snooze cannot skip the five-second wait', run('state.unfreezeFlow.confirmationsLeft') === 2 && fired.length === 0);
  context.testNow += 5_000;
  await run('handleUnfreezeConfirm()');
  check('first step sends no custom Snooze event', run('state.unfreezeFlow.confirmationsLeft') === 1 && fired.length === 0);
  run('closeUnfreezeFlow()');
  check('cancelling the steps sends no custom Snooze event', fired.length === 0);
  await run('startSnooze()');
  context.testNow += 5_000;
  await run('handleUnfreezeConfirm()');
  context.testNow += 5_000;
  const cancelled = run('handleUnfreezeConfirm()');
  check('final notice opens before the custom rule event', typeof answerNotice === 'function' && fired.length === 0);
  answerNotice(false); await cancelled;
  check('cancelling the final notice sends no custom Snooze event', fired.length === 0);
  await run('startSnooze()');
  context.testNow += 5_000;
  await run('handleUnfreezeConfirm()');
  context.testNow += 5_000;
  const approved = run('handleUnfreezeConfirm()');
  check('custom event still waits for the final notice', fired.length === 0);
  answerNotice(true); await approved;
  check('custom event fires once after all confirmations',
    fired.length === 1 && fired[0].groupId === 'c1' && fired[0].expectedConfirmations === 2);
  await run('startSnooze()');
  context.testNow += 5_000;
  await run('handleUnfreezeConfirm()');
  run('state.groups.find(g => g.id === "c1").snoozeConfirmations = 3');
  context.testNow += 5_000;
  await run('handleUnfreezeConfirm()');
  check('changed confirmation settings cannot dispatch the old request', fired.length === 1);
  run('state.groups.find(g => g.id === "c1").snoozeConfirmations = 0');
  answerNotice = undefined;
  const zeroSteps = run('startSnooze()');
  await new Promise(resolve => setImmediate(resolve));
  check('zero configured steps still opens the final custom Snooze notice', fired.length === 1 && typeof answerNotice === 'function');
  answerNotice(false); await zeroSteps;
  check('canceling the zero-step final notice sends no event', fired.length === 1);
  run('state.groups[state.groups.findIndex(g => g.id === "c1")] = __originalCustom; closeUnfreezeFlow(); Date.now = __realNow;');
  run('state.selectedGroupId = __selectedGroupId');
  chrome.runtime.sendMessage = realSend;
}

async function runNativeEditorControls() {
  check("native fixture uses desktop ownership", run("IS_NATIVE_DESKTOP && LOCAL_OWNER === 'desktop'"));
  await run("loadGroups()");
  await checkCustomSnoozeConfirmation();
  const before = run('structuredClone(state.groups.find(g=>g.id==="a1"))');
  const latest = JSON.parse(JSON.stringify(stored()));
  latest[0].name="New shared name"; latest[0].allowedMinutes=24;
  latest[0].scopes.push({id:"site-2",surface:"site",entryID:"site:linked_0123456789abcdef01234567",action:"pause",sites:["safe.example"],sitesExcept:true});
  storage.set("blockedGroups",latest);
  context.__before=before;
  run('state.groups[0].scopes=CBGroupScopes.mergeFlatIntoScopes(state.groups[0].scopes,{apps:[{id:"new.app"}],appsAllowlist:false},"apps")');
  await run('persistGroups(["a1"],{before:[__before]})');
  check("native Apps edit preserves newer shared name and allowance",byId("a1").name==="New shared name" && byId("a1").allowedMinutes===24);
  check("native Apps edit preserves both read-only Website entries",byId("a1").scopes.filter(l=>l.surface==="site").length===2);
  check("native request has only the Apps intent",requests[0].changes[0].lines.length===1 && Object.keys(requests[0].changes[0].fields.set).length===0);
  check("native producer never saves full blockedGroups",popupGroupWrites===0);
  check("successful reply refreshes native popup from authoritative mirror",run('state.groups[0].allowedMinutes===24 && state.groups[0].name==="New shared name"'));
  const realSend=chrome.runtime.sendMessage;
  let releaseAck;
  const held=new Promise(resolve=>{releaseAck=resolve;});
  let hold=true;
  chrome.runtime.sendMessage=async message=>{const reply=await realSend(message);if(hold){hold=false;await held;}return reply;};
  context.__before=run('structuredClone(state.groups[0])');
  run('state.groups[0].name="First pending"');
  const first=run('persistGroups(["a1"],{before:[__before]})');
  context.__before=run('structuredClone(state.groups[0])');
  run('state.groups[0].allowedMinutes=31');
  const second=run('persistGroups(["a1"],{before:[__before]})');
  check("native final intent submits before prior acknowledgement/teardown",requests.at(-1).changes[0].fields.set.allowedMinutes===31 && requests.length===3);
  releaseAck();await Promise.all([first,second]);await run('editorPersistTail');
  check("native sequential intent preserves both committed fields",byId('a1').name==='First pending' && byId('a1').allowedMinutes===31);
  chrome.runtime.sendMessage=async()=>({ok:false,error:'disk-full'});
  context.__before=run('structuredClone(state.groups[0])');run('state.groups[0].name="Unsaved candidate"');
  await require('node:assert/strict').rejects(run('persistGroups(["a1"],{before:[__before]})'),/disk-full/);
  check("native refusal refreshes saved view without phantom storage commit",run('state.groups[0].name==="First pending" && editorPendingTasks.size===0') && popupGroupWrites===0);
  chrome.runtime.sendMessage=realSend;
  check("native runtime maps remain separate",!requests.some(r=>r.usageTimersMs||r.groupSnoozes||r.groupSnoozeTotalsMs));
  console.log(`NATIVE POPUP INTENT TOTAL ${pass + fail} PASS ${pass} FAIL ${fail}`);
  console.log(fail ? "__CB_TEST_RESULT__: FAIL" : "__CB_TEST_RESULT__: OK");
  if(fail)process.exitCode=1;
}

(async () => {
  check("the popup boots", fatal === null, fatal);
  if (nativeEditor) { await runNativeEditorControls(); return; }
  check("the fixture exercises the browser IPC branch",run("IS_NATIVE_DESKTOP")===false);
  await run("loadGroups()");
  await checkCustomSnoozeConfirmation();
  check("the editor loaded the store", run("state.groups.length") === 2, run("state.groups.length"));
  check("opening the editor writes nothing", same(stored(), SEED), stored());
  const seededC1 = JSON.stringify(byId("c1"));
  const seededLines = JSON.stringify(byId("a1").scopes);

  run(`state.globalSettings = sanitizeGlobalSettings({ defaultSnoozeMinutes: 7 });`);
  check("new editor groups use 30 minutes with a retired stored default", run(`createDefaultGroup("site").snoozeMinutes`) === 30);
  check("Settings no longer displays the snooze default", !html.includes("settingsDefaultSnoozeMinutes"));

  // Save through the real editor conversion even if the mode is chosen
  // before any control, then round-trip through the canonical sanitizer.
  const result = run(`(() => {
    const original = createDefaultGroup("youtube");
    const entry = "youtube:second";
    const peer = JSON.stringify(original.scopes);
    const choose = (old, mode, hides, tag = "all") => {
      const view = viewGroupOnPlatform(old, entry);
      const edit = foldEntryIntoLines({...view, sourceMode:mode, sources:[], platformTagMode:tag, surfaceHides:hides});
      return CBGroupScopes.sanitizeGroups([toStoredGroup(edit)])[0];
    };
    const empty = choose(original,"nobody",[]);
    const play = choose(empty,"nobody",["block-playables"]);
    const clear = choose(play,"nobody",[]);
    const certain = choose(clear,"include",[]);
    const tagged = choose(play,"nobody",["block-playables"],"include");
    const only = choose(tagged,"nobody",["block-playables"]);
    const own = group => group.scopes.filter(line => CBGroupScopes.lineBelongsTo(line,entry));
    const read = group => viewGroupOnPlatform(group,entry);
    return {
      defaults: original.sourceMode === "all",
      retained: [empty,clear].every(g => own(g).length === 1 && own(g)[0].surface === "pages" && own(g)[0].sourceMode === "include" && !own(g)[0].sources.length && read(g).sourceMode === "nobody"),
      play: [play,only].every(g=>own(g).length === 1 && own(g)[0].shelf === "block-playables" && read(g).sourceMode === "nobody" && read(g).platformTagMode === "all"),
      certain: read(certain).sourceMode === "include" && own(certain).length === 2,
      tags: read(tagged).platformTagMode === "include",
      sibling: [empty,play,clear,certain,tagged,only].every(g=>JSON.stringify(g.scopes.filter(l=>!l.entryID)) === peer)
    };
  })()`);
  for (const [name,ok] of Object.entries(result)) check("content-only mode " + name, ok, result);

  // A policy edit on one group.
  run(`state.selectedGroupId = "a1"; state.drafts.a1 = { allowedMinutes: "20", mode: "after-minutes" };`);
  await run("autosaveSelectedGroup()");
  check("the edited field is saved", byId("a1").allowedMinutes === 20 && byId("a1").mode === "after-minutes", byId("a1"));
  check("its lines are untouched (no empty lines, no reordering)", JSON.stringify(byId("a1").scopes) === seededLines, byId("a1").scopes);
  check("the other group is untouched", JSON.stringify(byId("c1")) === seededC1, byId("c1"));
  check("editor IPC contains only definition intent, never runtime state", requests.length === 1 && !requests[0].usageTimersMs && !requests[0].groupSnoozes && !requests[0].groupSnoozeTotalsMs, requests);
  check("the draft is gone once saved", run("!state.drafts.a1"));

  // Viewing another entry keeps the stored type.
  await run(`setGroupPlatformView("youtube")`);
  check("viewing the YouTube entry keeps the stored type", byId("a1").groupType === "site", byId("a1").groupType);
  run(`state.drafts.a1 = { snoozeMinutes: "12" };`);
  await run("autosaveSelectedGroup()");
  check("…also after a save from that view", byId("a1").groupType === "site" && byId("a1").snoozeMinutes === 12, byId("a1"));

  // A change made elsewhere shows at once; the unsaved edit stays on top.
  run(`state.drafts.a1 = { allowedMinutes: "25" };`);
  const outside = JSON.parse(JSON.stringify(stored()));
  outside.find((g) => g.id === "c1").name = "Rule (renamed elsewhere)";
  outside.find((g) => g.id === "a1").snoozeMinutes = 40;
  storage.set("blockedGroups", outside);
  run(`syncExternalState(${JSON.stringify({ blockedGroups: { newValue: outside } })})`);
  check("an outside change shows", run(`state.groups.find((g) => g.id === "c1").name`) === "Rule (renamed elsewhere)");
  check("the unsaved edit survives it", run(`state.drafts.a1 && state.drafts.a1.allowedMinutes`) === "25");
  await run("autosaveSelectedGroup()");
  check("saving keeps the outside change of another field", byId("a1").allowedMinutes === 25 && byId("a1").snoozeMinutes === 40, byId("a1"));
  check("…and of the other group", byId("c1").name === "Rule (renamed elsewhere)", byId("c1"));

  // A custom group keeps its site list.
  run(`state.selectedGroupId = "c1"; state.drafts.c1 = { blockingRulesText: "(m,d,n,h,mi,u,helpers) => true" };`);
  await run("autosaveSelectedGroup()");
  check("a custom group's rule is saved and its site list kept", byId("c1").blockingRulesText.endsWith("=> true") && same(byId("c1").scopes, JSON.parse(seededC1).scopes), byId("c1"));

  // A rename is saved when it is finished.
  run(`state.selectedGroupId = "a1"; state.nameEditing = { id: "a1", name: "Focus" }; state.drafts.a1 = { name: "Foc" };`);
  await run("autosaveSelectedGroup()");
  check("a half-typed name is not saved", byId("a1").name === "Focus", byId("a1").name);
  run(`state.drafts.a1 = { name: "Focus time" };`);
  await run("commitNameEdit()");
  check("the finished name is", byId("a1").name === "Focus time", byId("a1").name);

  // Two asynchronous storage reads finish in reverse order. The earlier
  // request has captured an obsolete copy, so it must not roll back the UI.
  // storage-schema captures raw methods. Decorate the final API the popup
  // actually uses, after its serialized read completes: delayed reply delivery
  // must not hold the registry queue or alter the worker's separate API.
  const popupChrome = context.chrome;
  const popupLocal = popupChrome.storage.local;
  const realGet = popupLocal.get.bind(popupLocal);
  let readReplyHook = null;
  const delayedLocal = new Proxy(popupLocal, { get(target, key) {
    if (key === "get") return async (...args) => {
      const result = await realGet(...args);
      return readReplyHook ? readReplyHook(args[0], result) : result;
    };
    return Reflect.get(target, key);
  } });
  const delayedStorage = new Proxy(popupChrome.storage, { get(target, key) { return key === "local" ? delayedLocal : Reflect.get(target, key); } });
  context.chrome = new Proxy(popupChrome, { get(target, key) { return key === "storage" ? delayedStorage : Reflect.get(target, key); } });
  const enteredWithin = async promise => { let timer; try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Held popup read was not observed")), 1000); })]); } finally { clearTimeout(timer); } };
  await run("editorPersistTail");
  check("held-read controls begin after prior editor intents settle", run("editorPendingTasks.size") === 0);
  let releaseRead, enterRead;
  const readEntered = new Promise(resolve => {enterRead=resolve;});
  const readHeld = new Promise(resolve => {releaseRead=resolve;});
  let holdRead=true;
  readReplyHook=async (keys, value) => {
    const result=JSON.parse(JSON.stringify(value));
    if(holdRead && keys && Object.hasOwn(keys,"blockedGroups")){holdRead=false;enterRead();await readHeld;}
    return result;
  };
  const oldRead=run("refreshPopupDefinitionStorage()");await enteredWithin(readEntered);
  check("final guarded API held an actual blockedGroups reply", !holdRead);
  const currentGroups=JSON.parse(JSON.stringify(stored()));currentGroups.find(group=>group.id==="a1").name="Latest read";
  storage.set("blockedGroups",currentGroups);
  await run("refreshPopupDefinitionStorage()");releaseRead();await oldRead;
  check("older popup storage read cannot overwrite the latest group state",run('state.groups.find(group=>group.id==="a1").name')==="Latest read");
  readReplyHook=null;

  // An old read begun before a submitted edit cannot replace its local view.
  let releaseOldRead, enterOldRead, releaseAck, enterAck;
  const oldReadEntered=new Promise(resolve=>{enterOldRead=resolve;});
  const oldReadHeld=new Promise(resolve=>{releaseOldRead=resolve;});
  const ackEntered=new Promise(resolve=>{enterAck=resolve;});
  const ackHeld=new Promise(resolve=>{releaseAck=resolve;});
  let heldRead=true;
  readReplyHook=async (keys,value)=>{
    const result=JSON.parse(JSON.stringify(value));
    if(heldRead && keys && Object.hasOwn(keys,'blockedGroups')) {heldRead=false;enterOldRead();await oldReadHeld;}
    return result;
  };
  const readBeforeAction=run('refreshPopupDefinitionStorage()');await enteredWithin(oldReadEntered);
  check('second held control observed an actual blockedGroups reply', !heldRead);
  const messageBeforeAction=chrome.runtime.sendMessage;
  chrome.runtime.sendMessage=async message=>{const result=await messageBeforeAction(message);if(message.type==='editor-definition-edit'){enterAck();await ackHeld;}return result;};
  run('updateGroupEnabled("a1",false)');await ackEntered;
  releaseOldRead();await readBeforeAction;
  await run('refreshPopupDefinitionStorage({blockedGroups:{newValue:[]},usageTimersMs:{newValue:{a1:123}}})');
  check('held old read and group notification cannot overwrite submitted local intent while runtime pushes still apply',run('state.groups.find(g=>g.id==="a1").enabled')===false && run('state.usageTimersMs.a1')===123);
  releaseAck();await run('editorPersistTail');
  check('final acknowledgement refreshes current committed groups',run('state.groups.find(g=>g.id==="a1").enabled')===false);
  readReplyHook=null;chrome.runtime.sendMessage=messageBeforeAction;
  chrome.runtime.sendMessage=async message=>message.type==='editor-definition-edit'?{ok:false,error:'disk-full'}:messageBeforeAction(message);
  run('updateGroupEnabled("a1",true)');await run('editorPersistTail');
  check('failed final editor intent restores current saved group view and clears pending refresh guard',run('state.groups.find(g=>g.id==="a1").enabled')===false && run('editorPendingTasks.size')===0);
  chrome.runtime.sendMessage=messageBeforeAction;

  // A create and edit are submitted while the create acknowledgement is held.
  const realMessage=chrome.runtime.sendMessage;
  let releaseCreate, enterCreate;
  const createEntered=new Promise(resolve=>{enterCreate=resolve;});
  const createHeld=new Promise(resolve=>{releaseCreate=resolve;});
  let holdCreate=true;
  chrome.runtime.sendMessage=async message=>{
    const result=await realMessage(message);
    if(holdCreate && message?.type==="editor-definition-edit"){holdCreate=false;enterCreate();await createHeld;}
    return result;
  };
  const creating=run('addGroup("site")');await createEntered;
  const createdId=run("state.selectedGroupId");
  run(`updateGroupEnabled(${JSON.stringify(createdId)},false)`);
  check("second intent is submitted while first acknowledgement is still held", requests.at(-1).changes.some(change=>change.id===createdId && !change.create && change.fields.set.enabled===false));
  run(`state.drafts[${JSON.stringify(createdId)}]={allowedMinutes:"37"};flushAutosaveOnExit()`);
  check("closing popup submits its final draft before the earlier acknowledgement",requests.at(-1).changes.some(change=>change.id===createdId && change.fields.set.allowedMinutes===37));
  releaseCreate();await creating;await run("editorPersistTail");
  check("pending create, edit and close flush survive as one create plus field updates",byId(createdId)?.enabled===false && byId(createdId)?.allowedMinutes===37 && requests.filter(request=>request.changes.some(change=>change.id===createdId && change.create)).length===1,requests.slice(-3));
  chrome.runtime.sendMessage=realMessage;
  run(`state.selectedGroupId=${JSON.stringify(createdId)}`);await run("deleteSelectedGroup()");

  // A deleted group leaves the list; the others stay as stored.
  const before = JSON.stringify(byId("a1"));
  run(`state.selectedGroupId = "c1";`);
  await run("deleteSelectedGroup()");
  check("delete writes the list without it", !byId("c1") && JSON.stringify(byId("a1")) === before, stored());

  // Execute the actual editor snooze flow with a held final dialog. Reading
  // the summary must consume neither the activation delay nor the duration.
  context.testNow = Date.now();
  run(`Date.now = () => globalThis.testNow;
    cbDialog.confirm = () => new Promise(resolve => { globalThis.answerNotice = resolve; });
    Object.assign(state.groups[0], { allowSnooze: true, snoozeKind: "time", snoozeMinutes: 5, snoozeActivationDelayMinutes: 2, snoozeCooldownMinutes: 0, snoozeConfirmations: 0 });
    state.groupSnoozes = {};`);
  let snooze = run("applySnoozeStart(state.groups[0])");
  check("the final notice opens before any snooze is stored", !run("state.groupSnoozes.a1") && !storage.get("groupSnoozes")?.a1);
  context.testNow += 90_000;
  run("answerNotice(true)"); await snooze;
  const entry = storage.get("groupSnoozes")?.a1;
  check("activation delay starts at final confirmation", entry?.startsAtMs === context.testNow + 120_000, entry);
  check("the complete snooze duration remains after confirmation", entry?.untilMs - entry?.startsAtMs === 300_000, entry);
  run("state.groupSnoozes = {}"); storage.delete("groupSnoozes");
  snooze = run("applySnoozeStart(state.groups[0])"); run("answerNotice(false)"); await snooze;
  check("Cancel stores no snooze", !storage.get("groupSnoozes")?.a1);
  snooze = run("applySnoozeStart(state.groups[0])");
  run("state.groups[0].snoozeMinutes = 10; answerNotice(true)"); await snooze;
  check("changed settings invalidate the displayed confirmation", !storage.get("groupSnoozes")?.a1);
  snooze = run("applySnoozeStart(state.groups[0])");
  run(`state.groupSnoozes.a1 = { startsAtMs: Date.now(), untilMs: Date.now()+300000, cooldownUntilMs: Date.now()+300000 }; answerNotice(true)`);
  await snooze;
  check("a linked snooze arriving during the notice is not replaced", !storage.get("groupSnoozes")?.a1 && run("state.groupSnoozes.a1.untilMs") === context.testNow + 300_000);

  // The real popup request reaches the worker's pause gate even if a status
  // push has not reached the editor yet. Failed IPC restores the saved UI map.
  context.__english=JSON.parse(fs.readFileSync(path.join(root,"translation/en.json"),"utf8"));
  run('state.translationMessages.en=__english;state.language="en"');
  const pausedCluster={id:"identity-paused",members:[{program:"chrome",groupId:"a1",contributed:true},{program:"macapp",groupId:"native",contributed:true}],shared:{browserIdentityStatus:{state:"upgrade-required",generation:"paused",canonicalEnabled:true,affectsBrowserBudget:true}}};
  worker.__paused=pausedCluster;
  vm.runInContext('cbConnection.clusters=[__paused];cbConnection.desktopRouteIsReady=()=>true;cbSaveClusterCopy([__paused])',worker);
  run('state.groupSnoozes={};state.clusters=[];state.linkCopy=[]');storage.delete("groupSnoozes");
  context.__entry={startsAtMs:context.testNow,untilMs:context.testNow+300000,cooldownUntilMs:context.testNow+300000};
  let refused=false;
  try { await run('persistSnooze("a1",__entry,"Incorrect success")'); } catch(error) { refused=/Update the browser Vault extension/.test(error.message); }
  check("popup snooze uses actual gate-aware IPC and exposes the worker refusal",refused && requests.at(-1)?.type==="set-group-snooze");
  check("refused popup snooze changes neither saved entry nor optimistic UI",!storage.get("groupSnoozes")?.a1 && !run('state.groupSnoozes.a1') && elements.get("statusMessage").textContent!=="Incorrect success");
  context.__paused=pausedCluster;
  run('state.clusters=[__paused];state.linkCopy=[__paused]');
  check("selected affected budget refuses edits with an update explanation",run('refuseWhileDesktopVaultAway(state.groups[0])') && elements.get("statusMessage").textContent.includes("settings and usage are preserved"));
  vm.runInContext('cbConnection.clusters=[];cbSaveClusterCopy([])',worker);
  run('state.clusters=[];state.linkCopy=[]');
  await run('persistSnooze("a1",__entry,"Snooze saved")');
  check("ordinary unlinked snooze still commits through the same request",storage.get("groupSnoozes")?.a1?.untilMs===context.__entry.untilMs && elements.get("statusMessage").textContent==="Snooze saved");

  console.log(`POPUP WRITES TOTAL ${pass + fail} PASS ${pass} FAIL ${fail}`);
  console.log(fail === 0 ? "__CB_TEST_RESULT__: OK" : "__CB_TEST_RESULT__: FAIL");
  if (fail) process.exitCode = 1;
})().catch((error) => { console.log("FAIL harness —", error && error.stack); console.log("__CB_TEST_RESULT__: FAIL"); process.exitCode = 1; });
