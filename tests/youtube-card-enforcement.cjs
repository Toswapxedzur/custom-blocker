// Run with Node 22 and jsdom 26.1.0. No browser profile, hub or network.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");
const read = name => fs.readFileSync(path.join(__dirname, "..", name + ".js"), "utf8");
const content = read("content");
function section(start, end) {
  const a = content.indexOf(start), b = content.indexOf(end, a + 1);
  assert(a >= 0 && b > a, start);
  return content.slice(a, b);
}
const scripts = [
  read("platform-profiles"), read("content-items"), read("vault-classifier-contract"),
  section("function normalizeHostname(", "// Entity/mode"),
  section("let feedObserver =", "function isExtensionContextValid"),
  "let exitAttempted=false, cbDebugMode=false; function __cb_maybeReplenishFeed(){} function cbScheduleRuleItems(){}",
  section("function extractCreatorFromHref(", "function applySessionFilters("),
  section("function applySurfaceHides(", "function collectYouTubeCreatorIdentifiers("),
  "window.featureEvent = cbFeaturedPlayback; window.featureState = cbYoutubeLateFilters;",
  "window.blockVideos = on => { latestSurfaceHides = getSurfaceHideSelectors('youtube', on ? ['block-videos'] : [], 'app'); };",
  "window.hideHome = on => { latestSurfaceHides = getSurfaceHideSelectors('youtube', on ? ['home-playlists'] : [], 'app'); applySurfaceHides(); };",
  "window.filters = async filters => { latestFeedFilters = filters; await applyFeedFilters(); ensureFeedObserver(); };",
  read("vault-classifier-tag-ui"), read("vault-classifier-youtube")
].join("\n");

async function exercise(w) {
  const shadow = new WeakMap(), attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (options) {
    const result = attach.call(this, options);
    shadow.set(this, result);
    return result;
  };
  const doc = w.document, requests = [], history = [], errors = [];
  const wait = ms => new Promise(resolve => w.setTimeout(resolve, ms));
  async function until(test, message, timeout = 4000) {
    const start = Date.now();
    while (!test()) {
      assert(Date.now() - start < timeout, message);
      await wait(25);
    }
  }
  const tag = { id: "game", name: "Games", confidence: 5, lightColorHex: "#9EC5E8", darkColorHex: "#1A4775" };
  const id = n => "YT" + String(n).padStart(9, "0");
  const key = n => "youtube:video:" + id(n);
  const watch = n => "/watch?v=" + id(n);
  w.addEventListener("error", e => errors.push(e.message));
  w.chrome = { storage: { onChanged: { addListener() {} } }, runtime: {
    id: "fixture", onMessage: { addListener() {} },
    sendMessage(message, done) {
      // Chrome deserializes messages into the content script's own realm.
      const reply = value => done?.(w.JSON.parse(JSON.stringify(value)));
      if (message.type === "vault-classifier-collection-info") return reply({ok:true, enabled:true, tagging:true});
      if (message.type === "vault-classifier-video-tags-batch") {
        requests.push(...message.items);
        return reply({ok:true, platformID:"youtube", items:message.items.map(({entryID}) =>
          ({entryID, tags:entryID === key(1) ? [] : [tag]}))});
      }
      if (message.entry) history.push(message.entry);
      reply?.({ok:true, accepted:true});
    }
  }};
  const urls = [watch(1), watch(2), "/live/" + id(3), "/watch?list=PL123&v=" + id(4),
    watch(5) + "&list=PL123", "https://www.youtube.com" + watch(6), "/shorts/" + id(7),
    "https://notyoutube.com" + watch(8), watch(9)];
  const cards = urls.map((url, i) => {
    const card = doc.createElement("ytd-rich-item-renderer");
    card.innerHTML = '<yt-lockup-view-model><a class="ytLockupViewModelContentImage"></a>' +
      '<h3><a id="video-title"><span>Same title</span></a></h3><a href="/@example">Creator</a></yt-lockup-view-model>';
    const [thumb, title, author] = card.querySelectorAll("a");
    thumb.href = title.href = url;
    if (i !== 8) thumb.append(doc.createElement("yt-thumbnail-view-model"));
    doc.body.append(card);
    return {card, thumb, title, author, panel: () => card.querySelector(".cb-block-panel")};
  });
  function stopped(node, type = "click") {
    const e = new w.MouseEvent(type, {bubbles:true, cancelable:true, composed:true, button:type === "auxclick" ? 1 : 0});
    let reached = false;
    const handle = event => { reached = true; event.preventDefault(); };
    doc.addEventListener(type, handle);
    node.dispatchEvent(e);
    doc.removeEventListener(type, handle);
    return !reached && e.defaultPrevented;
  }
  const location = new w.URL("https://www.youtube.com/");
  new w.Function("location", scripts)(location);
  const filter = {site:"youtube", id:"g␟line", tagFilter:{mode:"include", tags:[{name:"Games"}]}, effectVerdict:"dim"};
  await w.filters([filter]);
  await until(() => cards.every((item, i) => i === 7 ||
    (w.vaultTagsSettledForCard(item.card) && (i === 0 || item.panel()))), "initial cards");
  for (const [i, item] of cards.entries()) {
    const blocked = i !== 0 && i !== 7;
    assert.equal(!!item.panel(), blocked, urls[i]);
    for (const type of ["pointerdown","mousedown","click","auxclick"]) {
      assert.equal(stopped(item.title.firstChild, type), blocked, urls[i] + " " + type);
      assert.equal(stopped(item.thumb, type), blocked, urls[i] + " thumb");
      assert.equal(stopped(item.author, type), false);
    }
  }
  assert(!requests.some(r => r.entryID === key(8)));
  const fallback = cards[8];
  fallback.thumb.append(doc.createElement("ytd-thumbnail"));
  await wait(100);
  assert.equal(fallback.card.querySelectorAll(".cb-block-panel").length, 1);
  assert.equal(fallback.panel().parentElement.localName, "ytd-thumbnail");

  fallback.thumb.className = "";
  fallback.thumb.replaceChildren(doc.createElement("img"));
  await until(fallback.panel, "plain image link uncovered");
  const [allowed, blocked] = cards;
  // Rounded thumbnails expose their parent anchor and a larger delegated
  // click surface. Even handlers registered at document capture must not run.
  const outer = blocked.thumb.parentElement;
  const edge = doc.createElement("div");
  edge.setAttribute("role", "link");
  outer.append(edge);
  const menu = doc.createElement("button");
  menu.innerHTML = "<span>More</span>";
  outer.append(menu);
  const nested = menu.cloneNode(true);
  blocked.thumb.append(nested);
  const capture = [];
  const observe = e => capture.push(e.type);
  doc.addEventListener("click", observe, true);
  for (const kind of ["pointerdown","mousedown","pointerup","mouseup","click","auxclick"]) {
    for (const el of [blocked.card, outer, edge, blocked.panel(), blocked.thumb, blocked.title]) {
      assert(stopped(el, kind), kind + " leaked via " + el.localName);
    }
    assert(!stopped(allowed.card, kind));
    assert(!stopped(menu.firstChild, kind));
    assert(!stopped(nested.firstChild, kind));
    assert(!stopped(blocked.author, kind));
  }
  doc.removeEventListener("click", observe, true);
  assert.equal(capture.length, 4);
  nested.remove();
  const keyStopped = (node, key) => !node.dispatchEvent(new w.KeyboardEvent("keydown", {
    key, bubbles:true, cancelable:true, composed:true
  }));
  assert(keyStopped(edge, "Enter") && keyStopped(edge, " "));
  assert(!keyStopped(edge, "Tab") && !keyStopped(menu, "Enter"));
  assert(!keyStopped(blocked.author, "Enter") && !keyStopped(allowed.title, "Enter"));
  const before = requests.length;
  allowed.title.href = watch(2);
  blocked.title.href = watch(1);
  assert(stopped(allowed.title));
  assert(!stopped(blocked.title));
  assert(stopped(blocked.panel()), "thumbnail still points to the blocked ID");
  assert(!stopped(allowed.thumb));
  assert(stopped(blocked.thumb));
  assert.equal(requests.length, before);
  await wait(1400);
  assert.equal(requests.length, before, "conflicting title and thumbnail must not dispatch");
  allowed.thumb.href = allowed.title.href;
  blocked.thumb.href = blocked.title.href;
  assert(stopped(allowed.card), "newly blocked wrapper before paint");
  assert(!stopped(blocked.card), "recycled wrapper before paint");
  assert(!stopped(blocked.panel()), "old panel must not block a known allowed target");
  await wait(220);
  assert(allowed.panel() && !blocked.panel());
  const target = cards[2];
  target.thumb.href = target.title.href = watch(10);
  await wait(320);
  assert(!requests.some(r => r.entryID === key(10)));
  await until(target.panel, "same-title card did not settle");
  assert.equal(requests.filter(r => r.entryID === key(10)).length, 1);
  assert(target.panel() && stopped(target.title));
  target.title.href = target.thumb.href = watch(11);
  await wait(260);
  target.title.href = target.thumb.href = watch(12);
  target.title.firstChild.textContent = "New title";
  await wait(1400);
  assert(!requests.concat(history).some(r => r.entryID === key(11)));
  assert.deepEqual(requests.filter(r => r.entryID === key(12)).map(r => r.title), ["New title"]);
  const late = cards[5];
  late.thumb.href = late.title.href = watch(22);
  late.title.replaceChildren(late.title.firstChild.cloneNode(true));
  await wait(1450);
  late.title.firstChild.textContent = "Actual new title";
  await until(() => requests.some(r => r.entryID === key(22)), "new title missing");
  assert.deepEqual(requests.filter(r => r.entryID === key(22)).map(r => r.title), ["Actual new title"]);
  assert.deepEqual(history.filter(r => r.entryID === key(22)).map(r => r.evidence.title), ["Actual new title"]);
  const sibling = cards[6];
  const media = doc.createElement("ytd-thumbnail");
  sibling.thumb.before(media);
  sibling.thumb.replaceChildren(doc.createElement("img"));
  media.append(sibling.thumb);
  await until(() => sibling.panel()?.parentElement === media, "sibling panel");
  assert(stopped(sibling.panel()));
  sibling.thumb.href = sibling.title.href = watch(1);
  assert(!stopped(sibling.panel()));
  const interrupted = cards[4];
  interrupted.thumb.href = interrupted.title.href = watch(40);
  await wait(250);
  interrupted.title.firstChild.textContent = "";
  await wait(1900);
  interrupted.title.firstChild.textContent = "Same title";
  await wait(700);
  assert(!requests.concat(history).some(r => r.entryID === key(40)));
  interrupted.title.firstChild.textContent = "After interruption";
  await until(() => requests.some(r => r.entryID === key(40)), "interrupted title");
  assert.deepEqual(requests.filter(r => r.entryID === key(40)).map(r => r.title), ["After interruption"]);
  const relative = cards[7];
  for (const link of [relative.thumb, relative.title]) link.setAttribute("href", watch(44).slice(1));
  await until(relative.panel, "page-relative link missing");
  assert(stopped(relative.title));
  await w.filters([{...filter, tagCoverUntilTagged:true}]);
  target.title.href = watch(13);
  assert(stopped(target.title));
  await w.filters([{...filter, enforce:false}]);
  assert(!stopped(target.title));
  assert(!doc.querySelector(".cb-block-panel"));
  const hosts = el => el.querySelectorAll('span[style*="margin-inline-start: 6px"]');
  function fixture(kind, html) {
    const card = doc.createElement(kind);
    card.innerHTML = html;
    doc.body.append(card);
    return card;
  }
  const retained = fixture("ytd-browse",
    `<ytd-rich-item-renderer><h3><a href="${watch(50)}">Retained</a></h3></ytd-rich-item-renderer>`);
  retained.hidden = true;
  await wait(360);
  assert(!requests.concat(history).some(r => r.entryID === key(50)));
  retained.hidden = false;
  await until(() => hosts(retained).length === 1 && requests.some(r => r.entryID === key(50)), "route restored");
  retained.hidden = true;
  await Promise.resolve();
  assert.equal(hosts(retained).length, 0, "unsubscribed before any pending retry timer fires");
  const collection = fixture("ytd-rich-item-renderer",
    `<yt-lockup-view-model><yt-collection-thumbnail-view-model></yt-collection-thumbnail-view-model>
     <h3><a href="${watch(51)}&list=PL1">Playlist</a></h3></yt-lockup-view-model>`);
  const video = fixture("ytd-rich-item-renderer",
    `<h3><a href="${watch(52)}&list=PL1">Actual video</a></h3>`);
  await w.filters([{...filter, tagCoverUntilTagged:true}]);
  await until(() => hosts(video).length === 1 && stopped(video.querySelector("a")), "individual video with list");
  assert.equal(hosts(collection).length, 0);
  assert(!collection.dataset.cbContentBlocked && !stopped(collection.querySelector("a")));
  assert(!requests.concat(history).some(r => r.entryID === key(51)));
  w.hideHome(true);
  assert.equal(collection.style.display, "none");
  assert.equal(video.style.display, "");
  w.hideHome(false);
  assert.equal(collection.style.display, "");
  location.pathname = "/feed/subscriptions";
  w.hideHome(true);
  assert.equal(collection.style.display, "");
  w.dispatchEvent(new w.Event("yt-navigate-finish"));
  await until(() => hosts(collection).length === 1, "Home rule leaked to subscriptions");
  location.pathname = "/";
  w.dispatchEvent(new w.Event("yt-navigate-finish"));
  await until(() => !hosts(collection).length && !collection.dataset.cbContentBlocked, "reused Home collection");
  w.hideHome(false);

  const queue = fixture("ytd-playlist-panel-video-renderer",
    `<a id="wc-endpoint" href="${watch(53)}&list=PL2"><ytd-thumbnail></ytd-thumbnail>
     <div id="meta"><h4><span id="video-title">Queue item</span></h4></div></a>`);
  const child = fixture("ytd-child-video-renderer",
    `<a id="title" href="${watch(54)}"><span id="video-title">Preview</span></a>`);
  const feature = fixture("ytd-channel-video-player-renderer",
    `<div id="player-container"><video></video></div><div id="metadata-container">
     <div id="title"><a href="${watch(55)}">Featured</a></div></div>`);
  const short = fixture("ytm-shorts-lockup-view-model-v2",
    `<h3><a href="/shorts/${id(56)}">Line clamped</a></h3>`);
  const post = fixture("ytd-post-renderer",
    '<a href="/post/UgkxPost123"></a><ytd-expander hidden><div id="content-text">Hidden</div></ytd-expander><div id="home-content-text">Visible</div>');
  const thread = fixture("ytd-backstage-post-thread-renderer",
    '<a href="/post/UgkxPost456"></a><ytd-expander><div id="content-text">Collapsed</div></ytd-expander>');
  await until(() => [queue, child, feature, short, post, thread].every(c => hosts(c).length === 1), "new card types");
  await until(() => [53,54,55,56].every(n => requests.some(x => x.entryID === key(n))), "lookups");
  for (const c of [queue, child, feature]) {
    assert.equal(c.querySelectorAll(".cb-block-panel").length, 1);
    for (const type of ["pointerdown","mousedown","click","auxclick"]) assert(stopped(c.querySelector("a"),type));
    assert(!hosts(c)[0].closest(".cb-block-panel"));
  }
  assert.equal(hosts(queue)[0].parentElement.id, "meta");
  assert(!hosts(child)[0].closest("a"));
  assert(!hosts(short)[0].closest("h3"));
  assert(!hosts(thread)[0].closest("ytd-expander"));
  assert.equal(hosts(post)[0].previousElementSibling.id, "home-content-text");
  let activations = 0;
  queue.addEventListener("keydown", () => activations++);
  const enter = new w.KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true});
  hosts(queue)[0].dispatchEvent(enter);
  assert.equal(activations, 0);
  assert(!enter.defaultPrevented);
  const chip = shadow.get(hosts(queue)[0]).querySelector(".chip");
  for (const event of ["click", "auxclick"]) assert(stopped(chip, event), "click through queue pill");
  const trailer = feature.querySelector("video");
  let pauses = 0;
  trailer.pause = () => { pauses++; };
  trailer.dispatchEvent(new w.Event("playing"));
  assert.equal(pauses, 1, "blocked trailer audio");
  await w.filters([]);
  trailer.dispatchEvent(new w.Event("playing"));
  assert.equal(pauses, 1, "released trailer");
  Object.defineProperty(trailer, "paused", {get: () => false});
  Object.defineProperty(trailer, "readyState", {get: () => 3});
  w.blockVideos(true);
  await w.filters([]);
  assert(pauses > 1, "destination hides pause currently playing trailers");
  const beforeReplay = pauses;
  trailer.dispatchEvent(new w.Event("playing"));
  assert.equal(pauses, beforeReplay + 1, "destination also stops autoplay");
  w.blockVideos(false);
  await w.filters([]);
  trailer.dispatchEvent(new w.Event("playing"));
  assert.equal(pauses, beforeReplay + 1, "released destination");
  await w.filters([filter]);
  assert(pauses > beforeReplay + 1, "reactivated rule pauses current media");
  const update = {platform:"youtube", entryID:key(55)};
  w.dispatchEvent(new w.Event("yt-navigate-finish"));
  const container = trailer.parentNode;
  trailer.remove();
  w.featureState(feature, {...update, settled:false});
  container.append(trailer);
  w.featureEvent({type:"playing", target:trailer, isTrusted:true});
  w.featureState(feature, {...update, settled:true});
  await w.filters([filter]);
  assert(!feature.querySelector(".cb-block-panel"), "late answer interrupted playback");
  assert(!stopped(trailer) && !stopped(container), "late tag disabled in-progress player");
  assert(stopped(feature.querySelector("a")), "late result should still prevent a new visit");
  await w.filters([]);
  await w.filters([filter]);
  assert(feature.querySelector(".cb-block-panel"), "re-enabled rule inherited earlier exemption");
  w.dispatchEvent(new w.Event("yt-navigate-finish"));
  w.featureState(feature, {...update, settled:false});
  w.featureState(feature, {...update, settled:true});
  await w.filters([filter]);
  assert(!feature.querySelector(".cb-block-panel"));
  w.featureEvent({type:"ended", target:trailer, isTrusted:true});
  await until(() => feature.querySelector(".cb-block-panel"), "late match ignored on replay");
  await w.filters([]);
  for (const c of [queue, child, feature]) {
    assert(!c.querySelector(".cb-block-panel"));
    assert(!stopped(c.querySelector("a")));
  }
  assert.deepEqual(errors, []);
  console.log("PASS YouTube card URLs, media fallback, synchronous clicks, title reuse and policy changes");
}
const dom = new JSDOM("", {url:"https://www.youtube.com/", runScripts:"outside-only", pretendToBeVisual:true});
Object.assign(dom.window, {TextEncoder, TextDecoder});
exercise(dom.window).finally(() => dom.window.close());
