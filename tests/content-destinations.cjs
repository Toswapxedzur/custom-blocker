// Node 22 + jsdom 26.1.0, offline. One address per platform switch, in editor order.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");
const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const profiles = require("../platform-profiles.js");
const examples = require("./content-destination-urls.json");
assert.deepEqual(Object.keys(examples).sort(), [...profiles.PLATFORM_GROUP_TYPES].sort());
function section(file, start, end) {
  const s = read(file), a = s.indexOf("function " + start + "("), b = s.indexOf("function " + end + "(", a);
  assert(a >= 0 && b > a);
  return s.slice(a,b);
}
const script = [
  read("platform-profiles.js"),
  section("popup.js", "getProfileSurfaceHideEntries", "handleSurfaceHideChange"),
  section("content.js", "updateHiddenDisplay", "cbContentBlockProfile"),
  "window.feedHide = hideElement; window.feedShow = showElement;",
  section("content.js", "applySurfaceHides", "ensureFeedObserver"),
  "const t = k => k, getCurrentFeedSite = () => getPlatformGroupTypeForHost(location.hostname);",
  "let latestSurfaceHides = []; window.paint = ids => { latestSurfaceHides = getSurfaceHideSelectors(getCurrentFeedSite(), ids, 'app'); applySurfaceHides(); };",
  "window.render = renderSurfaceHides; window.selected = readSurfaceHidesFromForm;"
].join("\n");
const html = '<section id="surfaceHidesSection"><p id="surfaceHidesTitle"></p><p id="surfaceHidesHelp"></p><div id="surfaceHidesList"></div></section><a id="item" style="display:flex!important"></a>';
const locales = fs.readdirSync(path.join(root,"translation")).filter(f=>f.endsWith(".json")).map(f=>JSON.parse(read("translation/"+f)));
let count = 0;
for (const [site, row] of Object.entries(examples)) {
  const [host, ...paths] = row.split(" ");
  const {window:w} = new JSDOM(html, {url:"https://"+host+"/", runScripts:"outside-only"});
  w.eval(script);
  const link = w.document.getElementById("item");
  w.render({ groupType:site }, null, true);
  assert.equal(w.selected().length, 0);
  const entries = profiles.getSurfaceHideEntries(site).filter(e => e.blocksPage);
  assert.equal(entries.length, paths.length, site);
  entries.forEach(({id,labelKey}, i) => {
    const url = new URL(paths[i], w.location.href);
    const page = { hostname:url.hostname, url:url.href };
    assert(profiles.matchesContentPage(site,id,page), site+" "+id+" "+url);
    assert(!profiles.matchesContentPage(site,id,{ hostname:host, url:"https://"+host+".example.org"+url.pathname }));
    assert(!profiles.matchesContentPage(site,id,{ hostname:host, url:"https://"+host+"/settings?return="+url }));
    assert(locales.every(l => l[labelKey] && l["contentType.help"]),labelKey);
    assert.deepEqual(profiles.normalizeSurfaceHides([id,id,"block-bad"],site), [id]);
    w.render({groupType:site}, {surfaceHides:[id]}, false);
    assert.deepEqual([...w.selected()], [id]);
    assert(w.document.querySelector("input:checked").disabled);
    link.href = url.href;
    w.paint([id]);
    assert.equal(link.style.display, "none", site+" "+id);
    link.href = "/settings";
    w.paint([id]);
    assert.equal(link.style.display, "flex");
    assert.equal(link.style.getPropertyPriority("display"), "important");
    count++;
  });
  w.close();
}
const {window:w} = new JSDOM(html, {url:"https://www.youtube.com/",runScripts:"outside-only"});
w.eval(script);
w.document.body.insertAdjacentHTML("beforeend", '<ytd-rich-item-renderer id="game"><mini-game-card-view-model><a href="/playables/id">game</a></mini-game-card-view-model></ytd-rich-item-renderer><a href="/playables">hub</a><a href="/playables-extra">other</a><a href="//example.org/playables/1">external</a><a href="/watch?v=x&list=l">item</a><a href="/playlist?list=l">list</a>');
const hidden = () => [...w.document.querySelectorAll("[data-cb-surface-hidden]")].map(n=>n.textContent);
w.paint(["block-playables","block-playlists"]);
assert.deepEqual(hidden(),["game","hub","list"]);
w.document.querySelector("#game a").href="/watch?v=x";
w.paint(["block-playables"]);
assert.deepEqual(hidden(),["hub"]);
w.paint([]);
assert.deepEqual(hidden(),[]);
const card = w.document.querySelector("#game");
card.querySelector("a").href="/playables/test";
card.style.setProperty("display","grid","important");
for (const first of ["feed","switch"]) for (const last of ["feed","switch"]) {
  if (first === "feed") w.feedHide(card);
  w.paint(["block-playables"]);
  w.feedHide(card);
  if (last === "feed") w.paint([]); else w.feedShow(card);
  assert.equal(card.style.display, "none");
  w.paint([]);
  w.feedShow(card);
  assert.equal(card.style.display, "grid");
  assert.equal(card.style.getPropertyPriority("display"), "important");
}
for (const [url,id] of [["https://facebook.com/share/v/1","block-videos"],["https://facebook.com/watch/reel/2","block-reels"]]) {
  assert(profiles.matchesContentDestination("facebook",id,new URL(url)));
  assert(!profiles.matchesContentDestination("facebook",id==="block-videos"?"block-reels":"block-videos",new URL(url)));
}
w.document.body.innerHTML = `
<ytd-channel-video-player-renderer><video></video><a href="/watch?v=feature">feature</a></ytd-channel-video-player-renderer>
<ytd-backstage-post-thread-renderer><a href="/post/1"></a><div>post</div></ytd-backstage-post-thread-renderer>
<ytd-post-renderer><div id="home-content-text">body<a href="/playables/a">citation</a></div></ytd-post-renderer>
<ytd-rich-item-renderer><yt-collection-thumbnail-view-model></yt-collection-thumbnail-view-model><a href="/watch?v=first&list=l">mix</a></ytd-rich-item-renderer>`;
w.paint(["block-playables","block-videos","block-posts"]);
assert.deepEqual(hidden(),["feature","post","citation","mix"]);
assert.equal(w.document.querySelector("ytd-post-renderer").style.display,"");
assert.equal(w.document.querySelector("ytd-rich-item-renderer").style.display,"");
w.paint(["block-playlists"]);
assert.equal(w.document.querySelector("ytd-rich-item-renderer").style.display,"none");
w.history.replaceState(null,"","/results");
w.document.body.innerHTML = '<ytd-video-renderer><a id="thumbnail" href="/watch?v=x">video</a><a href="/playlist?list=y">more</a></ytd-video-renderer><ytd-playlist-renderer><a href="/playlist?list=y">list</a><a href="/watch?v=x&list=y">item</a></ytd-playlist-renderer>';
w.paint(["block-playlists"]);
assert.equal(w.document.querySelector("ytd-video-renderer").style.display,"");
assert.equal(w.document.querySelector("ytd-playlist-renderer").style.display,"none");
w.paint(["block-videos"]);
assert.equal(w.document.querySelector("ytd-video-renderer").style.display,"none");
assert.equal(w.document.querySelector("ytd-playlist-renderer").style.display,"");
w.close();
const {window:reddit} = new JSDOM('<shreddit-post><a href="/gallery/abc"></a><div slot="post-media-container"></div></shreddit-post><shreddit-post><p slot="text-body"><a href="/gallery/def"></a></p></shreddit-post>', {url:"https://www.reddit.com/",runScripts:"outside-only"});
reddit.eval(script);
reddit.paint(["block-photos"]);
assert.deepEqual([...reddit.document.querySelectorAll("shreddit-post")].map(el => el.style.display), ["none",""]);
reddit.close();
for (const [host, attrs, href] of [
  ["facebook.com",'role="article"',"/a/posts/3"],
  ["bsky.app",'data-testid="feedItem-by-test"',"/profile/a/post/b"],
  ["bsky.app",'data-testid="feedItem"',"/profile/a/post/b"],
  ["threads.com",'role="article"',"/@a/post/3"]
]) {
  const {window:page} = new JSDOM('<div '+attrs+'><a href="'+href+'"></a><p>body</p></div>',{url:"https://"+host+"/",runScripts:"outside-only"});
  page.eval(script);
  page.paint(["block-posts"]);
  assert.equal(page.document.querySelector("div").style.display,"none",host);
  page.paint([]);
  assert.equal(page.document.querySelector("div").style.display,"");
  page.close();
}
for (const [host,markup,id,selector] of [
  ["x.com",'<li><div role="article"><a href="/a/status/1"></a><article role="none">text</article></div></li>', "block-posts", "div"],
  ["facebook.com",'<div role="list"><div role="listitem"><a href="/a/videos/1"><img></a><div>body</div></div></div>', "block-videos", '[role="listitem"]']
]) {
  const {window:page} = new JSDOM(markup,{url:"https://"+host+"/",runScripts:"outside-only"});
  page.eval(script);
  page.paint([id]);
  assert.equal(page.document.querySelector(selector).style.display,"none",host);
  page.close();
}
console.log("PASS", count, "switches on", Object.keys(examples).length, "platforms,", locales.length, "locales, editor, links, reuse and restoration");
