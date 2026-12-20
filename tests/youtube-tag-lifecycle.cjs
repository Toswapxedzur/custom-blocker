// Run with Node 22 and jsdom 26.1.0 on NODE_PATH. No live browser, hub or provider required.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.join(__dirname, "..", file + ".js"), "utf8");
const content = read("content");
function section(start, end) {
  const a = content.indexOf(start), b = content.indexOf(end, a + 1);
  if (a < 0 || b < 0) throw Error(start);
  return content.slice(a, b);
}
const scripts = [
  read("platform-profiles"), read("content-items"), read("vault-classifier-contract"),
  "let latestFeedFilters = filters, latestSurfaceHides = []; const cbScheduleRuleItems = () => {}, scheduleApplyFeedFilters = () => {};",
  section("function getFeedCardTags(", "function getFeedCardData("),
  section("function matchesTagFilter(", "function restoreHiddenFeedCards("),
  section("function cbEnsureRelative(", "function dimElement("),
  "function cbContentBlockProfile(){return CONTENT_BLOCK_PROFILES.youtube;}",
  section("const CB_PAGE_BLOCK_RETRY_MS", "function collectNavElementsToHide("),
  read("vault-classifier-tag-ui"), read("vault-classifier-youtube")
].join("\n");

async function exercise(w, source) {
  const doc = w.document, results = [], requests = [], history = [], listeners = [];
  const check = (name, ok) => results.push({name, ok: !!ok});
  const loc = new w.URL("https://www.youtube.com/");
  const wait = ms => new Promise(resolve => w.setTimeout(resolve, ms));
  const tags = [{id:"games",name:"Games",confidence:5,lightColorHex:"#9EC5E8",darkColorHex:"#1A4775"}];
  const filters = [{site:"youtube",tagFilter:{mode:"include",tags:[{name:"Games"}]},pageEffect:"block",enforce:true}];
  const a = "AAA111bbb22", b = "BBB222ccc33", c = "CCC333ddd44";
  const id = v => "youtube:video:" + v;
  const link = v => '<a id="video-title" href="/watch?v='+v+'">Game '+v+'</a>';
  const creator = '<a href="/@example">Example</a>';
  const card = v => '<ytd-rich-item-renderer><yt-lockup-view-model>'+link(v)+creator+'</yt-lockup-view-model></ytd-rich-item-renderer>';
  const states = new WeakMap();
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function(options) {
    const shadow = attach.call(this, options);
    states.set(this, shadow);
    return shadow;
  };
  const hosts = root => [...root.querySelectorAll("span")].filter(el => states.has(el));
  const chips = root => hosts(root).flatMap(el => [...states.get(el).querySelectorAll(".chip")].map(el => el.textContent)).join(",");
  let refresh, failed = false, tagging = true, held = null, hold = "", offset = 0;
  const now = w.Date.now;
  w.Date.now = () => now() + offset;
  let reply = {}, collections = 0;
  const chrome = {storage:{onChanged:{addListener(){}}}, runtime:{
    id:"fixture",onMessage:{addListener(fn){listeners.push(fn);}},
    sendMessage(msg, done) {
      if (msg.type === "vault-classifier-collection-info") return done({ok:!failed, enabled:!failed, tagging});
      if (msg.type === "vault-classifier-collect") { collections++; history.push(msg.entry); }
      if (msg.type === "vault-classifier-collect" && msg.entry.entryID === hold) {held = done; return;}
      if (msg.type === "vault-classifier-video-tags-batch") {
        requests.push(...msg.items);
        return done({ok:true,platformID:"youtube",items:msg.items.map(item=>({entryID:item.entryID,tags,...reply}))});
      }
      done?.({ok:true,accepted:true});
    }
  }};
  const emit = msg => listeners.forEach(fn => fn(msg, {id:"fixture"}));
  const push = (v, item) => emit({type:"vault-classifier-video-tags-updated",platform:"youtube",items:[{entryID:id(v),tags,...item}]});
  doc.body.innerHTML = card(a)+card(a);
  if (w.chrome) Object.defineProperty(w.chrome,"runtime",{value:chrome.runtime,configurable:true});
  else Object.defineProperty(w,"chrome",{value:chrome,configurable:true});
  new w.Function("chrome","location","filters","setInterval",source)(chrome,loc,filters,fn=>{refresh=fn;});
  const first = doc.body.firstElementChild, second = first.nextElementSibling;
  await wait(350);
  check("two cards share one request and each has one closed pill", requests.length === 1 && chips(first)==="Games" && chips(second)==="Games" && !hosts(first)[0].shadowRoot);
  push(a,{tags:[],pending:true});
  check("late pending broadcast keeps settled tags and verdict", chips(first)==="Games" && w.vaultTagsSettledForCard(first));
  const beforePoll = requests.length;
  await wait(2900);
  check("lost final push forces one fresh lookup despite cached answer",requests.length===beforePoll+1 && chips(first)==="Games");
  push(a,{tags:[{...tags[0],confidence:2}]});
  check("confidence-only change reaches blocking", w.vaultTagsForCard(first)[0]?.confidence === 2);
  push(a,{});
  check("confidence can increase with unchanged label",w.vaultTagsForCard(first)[0]?.confidence === 5);
  const beforeSweep = requests.length;
  offset += 16000;
  refresh(); await wait(250);
  check("quiet unchanged cards do not resubmit after cache expiry", requests.length === beforeSweep);
  const initial = hosts(first)[0];
  initial?.remove(); await wait(20);
  check("host removal restores chips immediately after expiry", chips(first)==="Games");
  failed = true; refresh(); await wait(30);
  check("transport outage preserves settled classification",chips(first)==="Games" && w.vaultTagsSettledForCard(first));
  const beforeOffline = [requests.length,collections].join();
  const original = second.querySelector("#video-title");
  original.href="/watch?v=DDD444eee55"; await wait(310);
  check("offline recycled card drops old verdict without dispatch", !chips(second) && !w.vaultTagsSettledForCard(second)
    && beforeOffline===[requests.length,collections].join() && chips(first)==="Games");
  original.href="/watch?v="+a;
  failed = false; refresh(); await wait(280);
  check("recovery refreshes both copies with one lookup",requests.length===beforeSweep+1 && chips(second)==="Games");
  tagging = false; refresh(); await wait(25);
  check("confirmed pause removes pill AND blocking data", !hosts(first).length && !w.vaultTagsSettledForCard(first));
  push(a,{}); tagging = true; refresh(); await wait(270);
  check("resume obtains fresh state", chips(first)==="Games");
  first.remove(); await wait(25); doc.body.prepend(first); await wait(250);
  check("reinserted renderer regains pill without periodic rescan", chips(first)==="Games");
  const anchor = first.querySelector("#video-title");
  anchor.href="/watch?list=PLtest&v="+b;
  await wait(310);
  check("new URL waits for title before either history or tagging",!requests.some(r=>r.entryID===id(b))
    && !history.some(r=>r.entryID===id(b)) && !w.vaultTagsSettledForCard(first) && hosts(first).length===1);
  anchor.firstChild.data="New game";
  await wait(300);
  check("href and text-only recycle uses new ID even when v is not first",requests.filter(r=>r.entryID===id(b)).length===1
    && requests.some(r=>r.entryID===id(b) && r.title==="New game")
    && history.some(r=>r.entryID===id(b) && r.evidence.title==="New game") && chips(first)==="Games");
  offset += 16000;
  const nextID = "EEE555fff66", beforeTitle = requests.length;
  anchor.firstChild.data="Title first";
  await wait(310);
  check("new title waits for URL even after cache expiry", !history.some(r=>r.entryID===id(b) && r.evidence.title==="Title first")
    && requests.length===beforeTitle && chips(first)==="Games");
  anchor.href="/watch?v="+nextID;
  await wait(310);
  check("title-first recycle sends only the new pair", requests.filter(r=>r.entryID===id(nextID)).length===1
    && requests.some(r=>r.entryID===id(nextID) && r.title==="Title first")
    && history.some(r=>r.entryID===id(nextID) && r.evidence.title==="Title first") && chips(first)==="Games");
  first.setAttribute("is-ad",""); await wait(250);
  check("recycled ad loses old verdict", !hosts(first).length && !w.vaultTagsSettledForCard(first));
  const inner = second.firstElementChild;
  doc.body.append(inner); await wait(250);
  const wrapper = doc.createElement("ytd-rich-item-renderer");
  doc.body.append(wrapper); wrapper.append(inner); await wait(300);
  check("nested wrapper takes ownership without duplicate",chips(wrapper)==="Games" && !hosts(second).length);
  const go = v => {loc.href="https://www.youtube.com/watch?v="+v; w.dispatchEvent(new w.Event("yt-navigate-finish"));};
  doc.body.innerHTML='<div id="movie_player"><video></video></div><ytd-watch-metadata><h1>Game C</h1></ytd-watch-metadata>';
  let root = doc.querySelector("ytd-watch-metadata");
  const video=doc.querySelector("video");
  let pauses = 0;
  video.pause = ()=>{pauses++;};
  go(c); await wait(650);
  check("watch title alone supports creatorless video", chips(root)==="Games" && requests.some(r=>r.entryID===id(c)));
  check("matching page pauses and covers player", pauses>0 && !!doc.querySelector(".cb-block-panel"));
  push(c,{tags:[{...tags[0],confidence:2}]});
  check("lower confidence uncovers player without changing tag name", !doc.querySelector(".cb-block-panel"));
  push(c,{});
  offset += 16000;
  reply = {tags:[],failureCode:"connectionIssue"};
  root.querySelector("h1").firstChild.data="Hydrated C"; await wait(600);
  check("transport failure during revalidation keeps settled block", chips(root)==="Games" && !!doc.querySelector(".cb-block-panel"));
  async function replaceMetadata() {
    const fresh = doc.createElement("ytd-watch-metadata");
    fresh.innerHTML="<h1>Hydrated C</h1>";
    root.replaceWith(fresh); root=fresh;
    await wait(30);
    check("cover remains continuously during metadata replacement",!!doc.querySelector(".cb-block-panel"));
    await wait(600);
    return chips(root)==="Games" && !!doc.querySelector(".cb-block-panel");
  }
  check("replacement metadata keeps block during outage",await replaceMetadata());
  offset+=16000;
  reply={tags:[],pending:true};
  check("replacement metadata keeps block during revalidation",await replaceMetadata());
  check("remount during pending refresh inherits decision",await replaceMetadata());
  failed=true; refresh(); await wait(50);
  check("offline status and detached heading keep verdict",await replaceMetadata());
  failed=false; refresh(); await wait(10);
  reply = {};
  go(b); await wait(10);
  check("navigation releases previous video before next metadata", !doc.querySelector(".cb-block-panel"));
  const beforeHydration = requests.length;
  await wait(650);
  check("stale watch heading cannot classify a newly navigated ID", requests.length===beforeHydration);
  hold = id(b); root.innerHTML="<h1>Game B</h1>"+creator;
  await wait(550);
  go(a); root.innerHTML="<h1>Game A</h1>"+creator; await wait(600);
  const count = requests.length;
  held?.({ok:true,accepted:true}); await wait(50);
  push(b,{tags:[]});
  check("late collection cannot replace newer page", !!held && chips(root)==="Games" && requests.length===count);
  // Exercise the full collector, including the initial local lookup placeholder.
  let playing = true;
  Object.defineProperties(video, {
    paused:{configurable:true,get:()=>!playing},readyState:{configurable:true,get:()=>playing?4:0}
  });
  const late = "FFF666ggg77", known = "GGG777hhh88";
  reply={tags:[],pending:true};
  go(late); root.innerHTML="<h1>Late</h1>"+creator; await wait(630);
  check("fresh classification is visibly pending", chips(root)==="Tagging");
  push(late,{}); reply={};
  check("late result updates the pill without interrupting playback", chips(root)==="Games" && !doc.querySelector(".cb-block-panel"));
  const flexy = doc.createElement("ytd-watch-flexy");
  doc.body.append(flexy); flexy.append(root);
  flexy.setAttribute("video-id", known);
  go(known); await wait(650);
  check("new video-id alone cannot bind old heading",!requests.some(item=>item.entryID===id(known)));
  root.querySelector("h1").firstChild.data="Saved"; await wait(650);
  check("delayed heading is the only title sent",requests.filter(item=>item.entryID===id(known)).map(item=>item.title).join()==="Saved");
  flexy.removeAttribute("video-id");
  check("immediate saved match during autoplay still blocks", chips(root)==="Games" && !!doc.querySelector(".cb-block-panel"));
  offset+=16000;
  go(late); root.innerHTML="<h1>Late</h1>"+creator; await wait(600);
  check("next visit after TTL enforces earlier late match", chips(root)==="Games" && !!doc.querySelector(".cb-block-panel"));
  // Separate views with the same stable media node, like YouTube SPA playback.
  root.replaceChildren();
  const readTags = w.vaultTagsForCard, isSettled = w.vaultTagsSettledForCard;
  w.vaultTagsForCard = el => el===root ? tags : readTags(el);
  w.vaultTagsSettledForCard = el => el===root || isSettled(el);
  let sequence = 0;
  const cover = () => !!doc.querySelector(".cb-block-panel");
  function begin(overrides = {}) {
    const v = "VIEW" + String(++sequence).padStart(7,"0");
    go(v);
    const rule = {id:"one",site:"youtube",tagFilter:{mode:"include",tags:[{name:"Games"}]},
      pageEffect:"block",enforce:true,...overrides};
    filters.splice(0,filters.length,rule);
    const evaluate = (settled,correction=false)=>w.cbEvaluateTagPage(root,{entryID:id(v),platform:"youtube",settled,correction});
    return {evaluate,rule};
  }
  playing = false;
  let trial = begin();
  trial.evaluate(false); playing = true; trial.evaluate(true);
  check("late block lets current playback continue",!cover());
  playing = false; trial.evaluate(true);
  check("pause and subsequent tag refresh preserve current viewing", !cover());
  trial.evaluate(true,true);
  check("explicit local correction takes effect immediately",cover());
  trial = begin(); trial.evaluate(false); trial.evaluate(true);
  check("settled before starting blocks normally",cover());
  trial = begin({tagCoverUntilTagged:true}); playing=true; trial.evaluate(false);
  check("cover until tagged remains enforced",cover());
  trial.evaluate(true); check("matching covered content stays blocked",cover());
  trial = begin({enforce:false}); trial.evaluate(false); trial.evaluate(true);
  check("timer allowance remains usable",!cover());
  trial.rule.enforce=true; trial.evaluate(true);
  check("timer expiry still blocks", cover());
  trial = begin(); trial.evaluate(false); trial.evaluate(true);
  filters.push({...trial.rule,id:"two"});
  trial.evaluate(true);
  check("newly activated second rule still blocks",cover());
  trial = begin(); trial.evaluate(false); trial.evaluate(true);
  check("new viewing can qualify independently",!cover());
  const prior = loc.href;
  go("NEXT0000001"); loc.href=prior; w.dispatchEvent(new w.Event("yt-navigate-finish"));
  trial.evaluate(true);
  check("return to same URL is a new viewing",cover());
  trial = begin(); trial.evaluate(true);
  check("already known match wins even during autoplay",cover());
  delete video.paused; delete video.readyState;
  if (w.MediaRecorder && w.HTMLCanvasElement.prototype.captureStream) {
    // A short silent WAV drives native playing and ended events in Chromium.
    delete video.pause;
    const bytes = new Uint8Array(8044).fill(128), view = new DataView(bytes.buffer);
    for(const [at,text] of [[0,"RIFF"],[8,"WAVEfmt "],[36,"data"]]) bytes.set(new w.TextEncoder().encode(text),at);
    for(const [at,n] of [[4,8036],[16,16],[24,8000],[28,8000],[40,8000]]) view.setUint32(at,n,true);
    for(const [at,n] of [[20,1],[22,1],[32,1],[34,8]]) view.setUint16(at,n,true);
    const url=w.URL.createObjectURL(new w.Blob([bytes],{type:"audio/wav"}));
    try {
      w.vaultTagsForCard=readTags; w.vaultTagsSettledForCard=isSettled;
      const mediaID="MMM111aaa22";
      reply={tags:[],pending:true};
      go(mediaID); root.innerHTML="<h1>Real media</h1>"+creator;
      await wait(700);
      check("native media begins with a pending classification", chips(root)==="Tagging" && !cover());
      video.muted=true; video.src=url;
      const ended = new Promise(resolve=>video.addEventListener("ended",()=>resolve(true),{once:true}));
      await video.play(); await wait(120);
      reply={}; push(mediaID,{});
      check("real media runs past late match", video.currentTime>0 && !video.paused && !cover() && chips(root)==="Games");
      check("native ended restores blocking for replay",await Promise.race([ended,wait(4000)]) && cover());
    } finally { w.URL.revokeObjectURL(url); }
  }
  const firstRequest = requests.length;
  loc.href = "https://www.youtube.com/";
  w.dispatchEvent(new w.Event("yt-navigate-finish"));
  doc.body.innerHTML=Array.from({length:80},(_,i)=>card("BULK"+String(i%40).padStart(7,"0"))).join("");
  await wait(900);
  const bulk = [...doc.body.children];
  check("80 cards share exactly 40 lookups across batches", requests.length===firstRequest+40
    && bulk.every(el=>chips(el)==="Games"));
  offset+=16000;
  for (const el of bulk) {
    hosts(el)[0]?.remove();
    el.querySelector("#video-title").firstChild.data += " ";
  }
  refresh(); await wait(900);
  check("redraw after TTL keeps 80 pills and submits no duplicate items",
    requests.length===firstRequest+40 && bulk.every(el=>chips(el)==="Games"));
  return results;
}
module.exports = {exercise,scripts};
if (require.main === module) {
  const {JSDOM} = require("jsdom");
  const dom = new JSDOM("", {url:"https://www.youtube.com/",runScripts:"outside-only"});
  Object.assign(dom.window,{TextEncoder,TextDecoder});
  dom.window.eval("("+exercise.toString()+")")(dom.window,scripts).then(results=>{
    for (const {name,ok} of results) {console.log(ok?"PASS":"FAIL",name); if(!ok)process.exitCode=1;}
  }).finally(()=>dom.window.close());
}
