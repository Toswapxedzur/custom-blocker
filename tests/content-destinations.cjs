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
assert.equal(locales.length, 20);
assert(locales.every(l => l["platform.authorMode.nobody"] && !l["platform.authorMode.nobody"].includes("{noun}") && l["contentType.onlyHelp"]));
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
// Edge search uses a guide action with no href, an independent filter chip
// and grid shelves. A mixed grid must keep its non-Shorts entries.
w.document.body.innerHTML = `
<ytd-guide-entry-renderer><a role="link" title="Shorts">Shorts</a></ytd-guide-entry-renderer>
<ytd-guide-entry-renderer><a title="Shorts" href="/@shorts">Creator</a></ytd-guide-entry-renderer>
<yt-chip-cloud-chip-renderer><button role="tab">Shorts</button></yt-chip-cloud-chip-renderer>
<yt-chip-cloud-chip-renderer><button role="tab">Videos</button></yt-chip-cloud-chip-renderer>
<grid-shelf-view-model><h2>Shorts</h2><ytm-shorts-lockup-view-model-v2><a href="/shorts/a">first</a></ytm-shorts-lockup-view-model-v2></grid-shelf-view-model>
<grid-shelf-view-model><a href="/shorts/b">clip</a><a href="/watch?v=regular">ordinary</a></grid-shelf-view-model>
<grid-shelf-view-model><a href="https://other.example/shorts/a">external</a></grid-shelf-view-model>`;
const shortsUI = () => [...w.document.querySelectorAll("ytd-guide-entry-renderer,yt-chip-cloud-chip-renderer,grid-shelf-view-model")].map(el=>el.style.display === "none");
w.paint(["block-shorts"]);
assert.deepEqual(shortsUI(),[true,false,true,false,true,false,false]);
assert.equal(w.document.querySelector('[href="/shorts/b"]').style.display,"none");
w.document.querySelector("grid-shelf-view-model a").href="/watch?v=reused";
w.document.querySelector("yt-chip-cloud-chip-renderer button").textContent="Live";
w.paint(["block-shorts"]);
assert.deepEqual(shortsUI(),[true,false,false,false,false,false,false]);
w.paint([]);
assert.deepEqual(hidden(),[]);
w.document.body.innerHTML = html;
w.render({groupType:"youtube"}, {surfaceHides:["comments"]}, true, true);
assert(w.document.querySelector('[value="comments"]').disabled);
assert.deepEqual([...w.selected()], ["comments"]);
assert(!w.document.querySelector('[value="block-playables"]').disabled);
w.render({groupType:"youtube"}, {surfaceHides:["comments"]}, true, false);
assert(!w.document.querySelector('[value="comments"]').disabled);
w.document.body.innerHTML = `
<grid-shelf-view-model><ytd-post-renderer><div id="content-text">ordinary post <a href="/shorts/a">citation</a></div></ytd-post-renderer></grid-shelf-view-model>
<grid-shelf-view-model><ytm-shorts-lockup-view-model><a href="/shorts/a">clip</a></ytm-shorts-lockup-view-model><ytd-video-renderer><button>watch</button></ytd-video-renderer></grid-shelf-view-model>
<yt-tab-group-shape><yt-tab-shape tab-title="Live">Unrelated</yt-tab-shape></yt-tab-group-shape>
<ytd-tabbed-page-header><yt-tab-shape tab-title="Live"><a href="/watch?v=abc">Live</a></yt-tab-shape></ytd-tabbed-page-header>`;
w.paint(["block-shorts","block-live"]);
assert.deepEqual(hidden(),["citation","clip"]);
w.paint([]);
w.document.body.innerHTML = '<ytd-tabbed-page-header><yt-tab-group-shape>' +["Home","Shorts","Videos","Playlists","Live","Posts"].map(name=>'<yt-tab-shape tab-title="'+name+'">'+name+'</yt-tab-shape>').join("")+'</yt-tab-group-shape></ytd-tabbed-page-header><yt-tab-shape tab-title="Posts">unrelated</yt-tab-shape>';
w.paint(["block-shorts","block-live","block-playlists","block-posts"]);
assert.deepEqual(hidden(),["Shorts","Playlists","Live","Posts"]);
w.paint(["block-posts"]);
assert.deepEqual(hidden(),["Posts"]);
w.paint([]);
assert.deepEqual(hidden(),[]);
w.document.body.innerHTML = `
<ytd-guide-entry-renderer><a></a><a aria-label="Shorts"></a></ytd-guide-entry-renderer>
<ytd-guide-entry-renderer><a title="ショート"></a><a href="/@author">Creator</a></ytd-guide-entry-renderer>`;
w.paint(["block-shorts"]);
assert.equal(w.document.querySelector("ytd-guide-entry-renderer").style.display,"none");
assert.equal(w.document.querySelector("a[title]").style.display,"none");
assert.equal(w.document.querySelector("a[href]").closest("[data-cb-surface-hidden]"),null);
w.paint([]);
assert.deepEqual(hidden(),[]);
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
for (const [names,labels] of [
  [["ショート","ライブ","再生リスト","投稿"],["ホーム","動画"]],
  [["Shorts","直播","播放清單","貼文"],["首頁","影片"]],
  [["短视频","直播","播放列表","帖子"],["首页","视频"]],
  [["쇼츠","라이브","재생목록","게시물"],["홈","동영상"]],
  [["Shorts","En directo","Listas de reproducción","Publicaciones"],["Inicio","Vídeos"]]
]) {
  const {window:page} = new JSDOM('<ytd-tabbed-page-header>' + [...names,...labels].map(n=>'<yt-tab-shape tab-title="'+n+'">'+n+'</yt-tab-shape>').join("") +
    '</ytd-tabbed-page-header><yt-chip-cloud-chip-renderer><button role="tab">'+names[0]+'</button></yt-chip-cloud-chip-renderer>' +
    '<ytd-guide-entry-renderer><a aria-label="'+names[0]+'"></a></ytd-guide-entry-renderer>' +
    '<ytd-guide-entry-renderer><a href="/@creator" title="'+names[0]+'"></a></ytd-guide-entry-renderer>',
    {url:"https://www.youtube.com/@test",runScripts:"outside-only"});
  page.eval(script);
  for (const [i,id] of ["block-shorts","block-live","block-playlists","block-posts"].entries()) {
    page.paint([id]);
    const hidden = [...page.document.querySelectorAll('[data-cb-surface-hidden]')];
    assert.deepEqual(hidden.map(e=>e.localName),i===0?["yt-tab-shape","yt-chip-cloud-chip-renderer","ytd-guide-entry-renderer"]:["yt-tab-shape"]);
    assert.equal(hidden[0].textContent,names[i]);
  }
  page.paint([]);
  assert.equal(page.document.querySelectorAll('[data-cb-surface-hidden]').length,0);
  page.close();
}
for (const [url,id,markup] of [
  ["https://discord.com/servers", "block-explore",
    '<article id="item" class="guildItemContainer_ab"><h2><a href="/servers/test">Server</a></h2><img></article>' +
    '<article id="keep"><h2><a href="/servers/test">Reference</a></h2></article>'],
  ["https://rumble.com/", "block-videos",
    '<rum-card-video id="item"><rum-video-poster><a href="/v123-title.html"></a></rum-video-poster><footer><a href="/c/abc">Creator</a></footer></rum-card-video>' +
    '<rum-card-video id="keep"><a href="/v145-title.html">Reference</a><rum-video-poster><a href="/shorts/123">Short</a></rum-video-poster></rum-card-video>'],
  ["https://rumble.com/", "block-shorts",
    '<rum-card-short id="item"><rum-video-poster><a href="/shorts/abc"></a></rum-video-poster><footer>Creator</footer></rum-card-short>' +
    '<rum-card-video id="keep"><a href="/shorts/b">Short</a><rum-video-poster><a href="https://other.example/c"></a></rum-video-poster></rum-card-video>'],
  ["https://pixelfed.social/discover", "block-posts",
    '<article><div class="grid"><div id="item" class="aspect-square"><div class="bg-tile"><a href="/p/a/123"><img></a><button></button></div></div>' +
    '<div id="keep" class="aspect-square"><div class="bg-tile"><a href="/p/a/123">Reference</a><a href="/profile">Profile</a></div></div></div></article>']
]) {
  const {window:page} = new JSDOM(markup,{url,runScripts:"outside-only"});
  page.eval(script);
  const item=page.document.querySelector("#item"), keep=page.document.querySelector("#keep");
  item.style.setProperty("display","grid","important");
  page.paint([id]);
  assert.equal(item.style.display,"none",url);
  assert.equal(keep.closest("[data-cb-surface-hidden]"),null,url);
  assert.equal(keep.querySelector("a").style.display,"none",url);
  item.querySelector("a").href="/settings";
  page.paint([id]);
  assert.equal(item.style.display,"grid",url);
  assert.equal(item.style.getPropertyPriority("display"),"important");
  page.paint([]);
  assert.equal(keep.querySelector("a").style.display,"");
  page.close();
}
for(const path of ["/r/popular","/r/ALL/","/r/news/"]) {
  const page={hostname:"www.reddit.com",url:"https://www.reddit.com"+path};
  assert.equal(profiles.matchesContentPage("reddit","block-communities",page),path==="/r/news/");
  assert.equal(profiles.matchesContentPage("reddit","block-popular",page),path!=="/r/news/");
}
async function checkHydration() {
  const {window:page} = new JSDOM(
    '<yt-chip-cloud-chip-renderer><button>Shorts</button></yt-chip-cloud-chip-renderer>' +
    '<ytd-tabbed-page-header><yt-tab-shape>Live</yt-tab-shape></ytd-tabbed-page-header><p>clock</p>',
    {url:"https://www.youtube.com/@test",runScripts:"outside-only"});
  page.eval([
    script,
    section("content.js","changedFeedRoots","applyFeedFilters").replace(/async\s*$/, ""),
    section("content.js","ensureFeedObserver","stopFeedObserver"),
    "let feedObserver, feedObservesLinks=false, feedObservesYouTubeControls=false, latestFeedFilters=[], latestExposedGroupIds=[];",
    "const feedExposureCounts=new Map(); window.scans=0;",
    "function scheduleApplyFeedFilters() { window.scans++; applySurfaceHides(); }",
    "window.stopWatching = () => feedObserver.disconnect();",
    "window.watch = ids => { paint(ids); ensureFeedObserver(); };"
  ].join("\n"));
  const chip = page.document.querySelector("yt-chip-cloud-chip-renderer");
  const tab = page.document.querySelector("yt-tab-shape");
  page.watch(["block-playables"]);
  page.watch(["block-shorts","block-live"]);
  chip.firstChild.setAttribute("role","tab");
  tab.setAttribute("tab-title","Live");
  await Promise.resolve();
  assert.equal(chip.style.display, "none");
  assert.equal(tab.style.display, "none");
  const scans = page.scans;
  page.document.querySelector("p").firstChild.data = "01:23";
  await Promise.resolve();
  assert.equal(page.scans,scans);
  tab.setAttribute("tab-title","Home");
  chip.firstChild.firstChild.data = "Videos";
  await Promise.resolve();
  assert.equal(chip.style.display, "");
  assert.equal(tab.style.display, "");
  page.stopWatching();
  page.close();
}
checkHydration().then(() => {
  console.log("PASS", count, "switches on", Object.keys(examples).length, "platforms,", locales.length, "locales, editor, links, reuse and restoration");
}).catch(error => { console.error(error); process.exitCode = 1; });
