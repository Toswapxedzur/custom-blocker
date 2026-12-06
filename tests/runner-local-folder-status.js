/* Exercise the actual folder-status and translation functions with native and
   directory-handle replies. No browser profile, picker or persisted grant. */
"use strict";
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), assert = require("node:assert/strict");
const root = process.env.POPUP_TEST_ROOT || path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "popup.js"), "utf8");
const html = fs.readFileSync(path.join(root, "popup.html"), "utf8");
const catalogs = Object.fromEntries(fs.readdirSync(path.join(root, "translation")).filter(name => name.endsWith(".json")).map(name => [name.slice(0, -5), JSON.parse(fs.readFileSync(path.join(root, "translation", name), "utf8"))]));
function section(start, end) { const a=source.indexOf(start), b=source.indexOf(end,a); assert.ok(a>=0&&b>a, start); return source.slice(a,b); }
const functions = [
 section("function setLocalFolderChooseButtonLabel(", "async function safariLocalFolderRequest("),
 section("async function renderLocalFolderStatus()", "async function chooseLocalFolder()"),
 section("function applyStaticTranslations()", "function populateLanguageOptions()"),
 section("async function setLanguage(", "function ensureStatusStack()")
].join("\n");
function element(id) {
 const tag=html.match(new RegExp('<[^>]+id="'+id+'"[^>]*>'))?.[0]; assert.ok(tag,id);
 const key=tag.match(/data-i18n="([^"]+)"/)?.[1];
 return {textContent:"",disabled:false,dataset:key?{i18n:key}:{},classList:{remove(){}}};
}
function setup(kind, permission="granted") {
 const status=element("localFolderStatus"),choose=element("localFolderChooseButton"),revoke=element("localFolderRevokeButton");
 const staticLabel={dataset:{i18n:"settings.button"},textContent:""};
 const translated=[status,choose,staticLabel].filter(el=>el.dataset.i18n); const noop={setAttribute(){}};
 const fixture={connected:true,name:"规则目录 rule-files"}; let nativeReads=0,permissionReads=0;
 const state={language:"en",isSettingsOpen:true,isManualOpen:false,translationMessages:catalogs};
 const context=vm.createContext({state,localFolderStatus:status,localFolderChooseButton:choose,localFolderRevokeButton:revoke,localFolderHandle:null,
  IS_NATIVE_DESKTOP:kind==="native",LOCAL_PROGRAM_ID:kind,LOCAL_FOLDER_ROOT_KEY:"root",LOCAL_FOLDER_META_KEY:"meta",
  document:{documentElement:{},querySelectorAll:selector=>selector==="[data-i18n]"?translated:[],title:""},
  chrome:{storage:{local:{set:()=>Promise.resolve()}}},CustomEvent:class{},languageSelect:noop,groupList:noop,layoutResizer:noop,manualButton:noop,manualCloseButton:noop,
  getAvailableLanguages:()=>catalogs,getDefaultLanguageCode:()=>"en",ensureLanguageMessages:async lang=>catalogs[lang],populateLanguageOptions(){},
  t:key=>catalogs[state.language]?.[key]??catalogs.en[key]??key,
  localFolderDbGet:async key=>key==="root"?{kind:"directory",name:fixture.name,queryPermission:async opts=>{assert.equal(opts.mode,"readwrite");permissionReads++;return permission;},requestPermission:()=>{throw Error("unexpected permission request");}}:{name:fixture.name},
  localFolderErrorText:error=>String(error.message||error)});
 context.window=context;context.localStorage={setItem(){}};context.dispatchEvent=()=>{};
 context.render=()=>context.applyStaticTranslations();
 context.postToNativeShell=message=>{assert.deepEqual(JSON.parse(JSON.stringify(message)),{kind:"local-folder-status"});nativeReads++;context.__cbLocalFolderStatus(fixture);};
 context.safariLocalFolderRequest=async type=>{assert.equal(type,"local-folder-status");nativeReads++;context.__cbLocalFolderStatus(fixture);};
 if(kind==="chrome")context.showDirectoryPicker=()=>{throw Error("unexpected picker");};
 vm.runInContext(functions,context,{filename:"popup-folder-status-functions.js"});
 return {context,state,status,choose,revoke,fixture,reads:()=>nativeReads+permissionReads};
}
let checks=0;
(async()=>{
 for(const [kind,permission]of [["native","granted"],["safari","granted"],["chrome","granted"],["chrome","prompt"],["chrome","denied"],["unsupported","granted"]]){
  const f=setup(kind,permission),c=f.context;await c.renderLocalFolderStatus();
  for(const language of Object.keys(catalogs)){
   await c.setLanguage(language);await new Promise(resolve=>setImmediate(resolve));
   const expectedStatus=kind==="unsupported"?"settings.localFolderUnsupported":kind==="chrome"&&permission!=="granted"?"settings.localFolderStatusNeedsPermission":"settings.localFolderStatusConnected";
   const expectedChoose=kind==="chrome"&&permission!=="granted"?"settings.localFolderReconnect":"settings.localFolderChoose";
   assert.equal(f.status.textContent,catalogs[language][expectedStatus].replace("{name}",f.fixture.name),kind+" "+permission+" "+language+" status");
   assert.equal(f.choose.textContent,catalogs[language][expectedChoose],kind+" "+permission+" "+language+" action");
   const before={status:f.status.textContent,choose:f.choose.textContent,reads:f.reads(),revoke:f.revoke.disabled};
   c.applyStaticTranslations();c.applyStaticTranslations();c.render();
   assert.equal(f.status.textContent,before.status,"ordinary render preserves live status");assert.equal(f.choose.textContent,before.choose,"ordinary render preserves reconnect label");assert.equal(f.revoke.disabled,before.revoke);assert.equal(f.reads(),before.reads,"ordinary render must not poll permissions");
   assert.equal(f.context.document.documentElement.lang,language);checks++;
  }
  f.state.isSettingsOpen=false;const reads=f.reads();await c.setLanguage("en");await new Promise(resolve=>setImmediate(resolve));assert.equal(f.reads(),reads,"closed settings do not refresh grant");checks++;
  if(kind==="native"||kind==="safari"){
   f.fixture.connected=false;f.state.isSettingsOpen=true;await c.renderLocalFolderStatus();c.render();assert.equal(f.status.textContent,catalogs.en["settings.localFolderStatusNone"]);assert.equal(f.revoke.disabled,true);checks++;
  }
 }
 console.log(`FOLDER STATUS TOTAL ${checks} PASS ${checks} FAIL 0`);
})().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
