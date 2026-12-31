// Node 22 + jsdom 26.1.0. Exercise the production verdict ledger and event
// listeners, with no browser profile, network, timers or provider calls.
"use strict";
const { JSDOM } = require("jsdom");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const read = name => fs.readFileSync(path.join(__dirname, "..", name + ".js"), "utf8");
const src = read("content");
function part(a, b) {
  const start = src.indexOf(a), end = src.indexOf(b, start + 1);
  assert(start >= 0 && end > start);
  return src.slice(start, end);
}
const scripts = [
  read("platform-profiles"), read("vault-classifier-contract"),
  part("function normalizeHostname(", "// Entity/mode"),
  part("let feedObserver =", "function isExtensionContextValid"),
  part("function extractCreatorFromHref(", "function applySessionFilters("),
  "window.apply = (card, verdict) => {cbSetCardVerdict(card, 'rule', verdict, 'custom'); cbApplyCard(card)};"
].join("\n");
const cases = [
  ["www.bilibili.com", "div", 'class="bili-video-card"', '<div class="bili-video-card__image"></div>', "/video/BV1abcd12345", "https://space.bilibili.com/11"],
  ["www.reddit.com", "article", "", '<div slot="post-media-container"></div>', "/r/example/comments/123/title", "/user/creator"],
  ["x.com", "div", 'data-testid="cellInnerDiv"', '<div data-testid="tweetPhoto"></div>', "/example/status/123", "/example"],
  ["www.youtube.com", "ytd-post-renderer", "", "<ytd-thumbnail></ytd-thumbnail>", "/post/UgExample", "/@example"]
];
for (const [host, tag, attrs, media, url, creator] of cases) {
  const dom = new JSDOM(`<${tag} ${attrs}>
    <div class="surface" role="link"><a href="${url}">${media}</a><span>padding</span></div>
    <a href="${creator}">author</a><button><i>menu</i></button>
    <div role="button"><i>vote</i></div><input><span class="pill"></span>
    <a href="${url}">open</a></${tag}><div id="outside"></div>`,
    {url:"https://" + host + "/", runScripts:"outside-only"});
  const w = dom.window, d = w.document, c = d.body.firstElementChild;
  w.eval(scripts);
  const pick = s => c.querySelector(s);
  const pill = pick(".pill");
  w.cbRegisterPillHost(pill);
  let seen = 0;
  const types = ["pointerdown","mousedown","pointerup","mouseup","click","auxclick","keydown"];
  for (const type of types) d.addEventListener(type, e => { seen++; e.preventDefault(); }, true);
  function check(el, expected) {
    for (const type of types) {
      const prev = seen;
      const init = { bubbles:true, composed:true, cancelable:true };
      const event = type === "keydown" ? new w.KeyboardEvent(type, {...init, key:"Enter"}) : new w.MouseEvent(type, init);
      el.dispatchEvent(event);
      assert.equal(seen === prev && event.defaultPrevented, expected, host + " " + type + " " + el.localName);
    }
  }
  w.apply(c, "dim");
  assert(pick(".cb-block-panel"));
  for (const el of [c, pick(".surface"), pick(".surface span"), pick(".cb-block-panel"), pick("a:last-child")]) check(el, true);
  for (const el of [pick("button i"), pick('[role="button"] i'), pick("input"), pick("a:nth-child(2)"), pill, d.querySelector("#outside")]) check(el, false);
  if (host === "www.reddit.com") {
    const host = d.createElement("shreddit-post");
    c.insertBefore(host, c.lastElementChild);
    const shadow = host.attachShadow({mode:"open"});
    shadow.innerHTML = '<button>vote</button><a href="/user/creator">name</a><a href="/r/example/comments/123">read</a><div>edge</div>';
    for (const [i, el] of [...shadow.children].entries()) check(el, i >= 2);
  }
  w.cbUnregisterPillHost(pill);
  check(pill, true);
  w.apply(c, "allow");
  check(c, false);
  check(pick(".surface span"), false);
  check(pick("a:last-child"), false);
  assert(!pick(".cb-block-panel"));
  // A page-policy root uses the same visible marker, but is not a feed card.
  const root = d.querySelector("#outside");
  root.dataset.cbContentBlocked = "true";
  check(root, false);
  dom.window.close();
  console.log("PASS", host, "delegated activation, controls, correction and page isolation");
}
