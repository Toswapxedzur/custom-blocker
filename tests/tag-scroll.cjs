// Node 22 + jsdom, or a local browser harness. No network or live provider.
"use strict";
const {scripts} = require("./youtube-tag-lifecycle.cjs");

async function exercise(w, source, sample = () => {}) {
  const doc = w.document, shadows = new WeakMap(), requests = [];
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (opts) {
    const shadow = attach.call(this, opts);
    shadows.set(this, shadow);
    return shadow;
  };
  const chrome = {storage:{onChanged:{addListener(){}}}, runtime:{
    id:"fixture", onMessage:{addListener(){}},
    sendMessage(msg, done) {
      if (msg.type === "vault-classifier-collection-info") return done({ok:true,enabled:true,tagging:true});
      if (msg.type === "vault-classifier-video-tags-batch") {
        requests.push(...msg.items);
        return done({ok:true, platformID:"youtube", items:msg.items.map(({entryID}) =>
          ({entryID,tags:[{id:"games",name:"Games",confidence:5,lightColorHex:"#9EC5E8",darkColorHex:"#1A4775"}]}))});
      }
      done?.({ok:true,accepted:true});
    }
  }};
  const check = (ok, label) => { if (!ok) throw Error(label); };
  const count = 120;
  doc.body.innerHTML = Array.from({length:count}, (_,i) =>
    '<ytd-rich-item-renderer><yt-lockup-view-model><a id="video-title" href="/watch?v=AAA'+String(i).padStart(8,"0")+'">Video '+i+'</a><a href="/@example">Example</a></yt-lockup-view-model></ytd-rich-item-renderer>').join("");
  const pills = () => [...doc.body.querySelectorAll("span")].map(el=>shadows.get(el)).filter(s=>s?.querySelector(".chip")?.textContent==="Games");
  const portal = () => [...doc.documentElement.children].map(el=>shadows.get(el)).find(s=>s?.querySelector(".panel.open"));
  const wait = ms => new Promise(resolve=>w.setTimeout(resolve,ms));
  const loc = new w.URL("https://www.youtube.com/");
  if (w.chrome) Object.defineProperty(w.chrome,"runtime",{value:chrome.runtime,configurable:true});
  else Object.defineProperty(w,"chrome",{value:chrome,configurable:true});
  new w.Function("chrome","location","filters","setInterval",source)(chrome,loc,[],()=>{});
  for (let n=0; n<80 && pills().length<count; n++) await wait(50);
  const mounted = pills();
  check(mounted.length===count && requests.length===count, "mount and classify once " + [mounted.length,requests.length]);
  const scroll = () => doc.dispatchEvent(new w.Event("scroll"));
  // Count observable work rather than asserting a machine-specific duration.
  let dismissals = 0;
  const remove = w.DOMTokenList.prototype.remove;
  w.DOMTokenList.prototype.remove = function(...names) {
    if (names.includes("open")) dismissals++;
    return remove.apply(this, names);
  };
  sample("ready");
  const start = w.performance.now();
  for (let i=0; i<240; i++) scroll();
  const scrollMs = w.performance.now()-start;
  sample("scrolled");
  w.DOMTokenList.prototype.remove = remove;
  check(dismissals===0, "scroll ignores closed pickers");
  const open = () => mounted[0].querySelector(".add-btn").click();
  open();
  check(portal(), "open picker");
  portal().querySelector(".panel-list").dispatchEvent(new w.Event("scroll",{composed:true}));
  check(portal(), "internal scroll keeps picker");
  scroll();
  check(!portal(), "document scroll closes picker");
  open();
  w.dispatchEvent(new w.Event("resize"));
  check(!portal(), "resize closes picker");
  open();
  doc.body.dispatchEvent(new w.Event("pointerdown",{bubbles:true}));
  check(!portal(), "outside pointer closes picker");
  open();
  doc.body.firstElementChild.remove();
  await wait(30);
  check(!portal() && pills().length===count-1 && requests.length===count, "detached picker and stable remaining pills");
  return {count,requests:requests.length,scrollMs};
}
module.exports = {exercise,scripts};
if (require.main === module) {
  const {JSDOM} = require("jsdom");
  const {window:w} = new JSDOM("",{url:"https://www.youtube.com/",runScripts:"outside-only"});
  Object.assign(w,{TextEncoder,TextDecoder});
  let ready, cpu, heap;
  const sample = phase => {
    if (phase==="ready") { global.gc?.(); heap=process.memoryUsage().heapUsed; ready=process.cpuUsage(); }
    else cpu=process.cpuUsage(ready);
  };
  w.eval("("+exercise.toString()+")")(w,scripts,sample).then(r=>console.log(JSON.stringify({...r,cpu,heap,rss:process.memoryUsage().rss}))).finally(()=>w.close());
}
