// Node 22 with jsdom 26.1.0 on NODE_PATH. No browser, bridge or provider.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");
const read = name => fs.readFileSync(path.join(__dirname, "..", name + ".js"), "utf8");
const source = ["platform-profiles", "vault-classifier-youtube"].map(read).join("\n");

async function exercise(w) {
  const doc = w.document;
  const seen = [], history = [], reads = [], errors = [], forgotten = [], requests = [];
  const wait = ms => new Promise(resolve => w.setTimeout(resolve, ms));
  let settings = { ok: true, enabled: false, tagging: true };
  let refresh;
  const panels = [];
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function(options) {
    const root = attach.call(this, options);
    panels.push(root);
    return root;
  };
  let menus = 0;
  w.chrome = { storage: { onChanged: { addListener() {} } }, runtime: {
    id: "fixture", onMessage: { addListener() {} },
    sendMessage(message, done) {
      if (message.type === "vault-classifier-collection-info") return done(settings);
      if (message.type === "vault-classifier-classifier-taxonomy") {
        menus++;
        return done({ ok: true, types: [] });
      }
      if (message.type === "vault-classifier-collect") history.push(message.entry);
      if (message.type === "vault-classifier-video-tags-batch") {
        requests.push(...message.items);
        return done(w.JSON.parse(JSON.stringify({ ok: true, platformID: "youtube",
          items: message.items.map(({ entryID, imageOnly, imageURLs }) => ({ entryID, tags: [], skipped: !!imageOnly && !imageURLs })) })));
      }
      done?.({ ok: true, accepted: true });
    }
  }};
  w.addEventListener("error", event => errors.push(event.message));
  new w.Function(read("vault-classifier-contract") + "\n" + read("vault-classifier-tag-ui"))();
  const tagUI = w.VaultClassifierTagUI, cleared = [];
  w.VaultClassifierTagUI = {
    // Spy on the shared excerpt helper's inputs and collector's observation.
    postExcerpt(raw, words) {
      reads.push({ raw, words });
      return tagUI.postExcerpt(raw, words);
    },
    observe(item) { seen.push(item); tagUI.observe(item); },
    forget(root, keep) { forgotten.push({ root, keep }); tagUI.forget(root, keep); },
    clearPlatform(name) { cleared.push(name); tagUI.clearPlatform(name); }
  };
  const words = Array.from({ length: 150 }, (_, i) => "example" + i);
  const owner = '<a href="/@real">Real author</a>';
  const video = '<ytd-video-renderer><a id="video-title" href="/watch?v=AAA111bbb22">Embedded video</a>' +
    '<a href="/channel/UCabcdefghijklmnopqrstuv">Other author</a><div id="content-text">Wrong item</div></ytd-video-renderer>';
  const card = (id, body) => '<ytd-post-renderer><a href="/post/' + id + '"></a>' + owner + body + '</ytd-post-renderer>';
  doc.body.innerHTML = `
    <ytd-browse hidden>${card("Direct", '<div id="content-text">Old route</div>')}</ytd-browse>
    ${card("Shelf", '<ytd-expander hidden><div id="content-text">Wrong shelf</div></ytd-expander>' +
      '<div id="home-content-text">Shelf <span hidden>Hidden text</span><span aria-hidden="true">Hidden helper</span>  text</div>')}
    <ytd-backstage-post-thread-renderer>
      <ytd-backstage-post-renderer>
        <a href="https://example.com/post/Foreign"></a>
        <div id="home-content-text" hidden>Wrong home</div>
        <div style="display:none"><div id="content-text">Hidden template</div></div>
        <div aria-hidden="true"><div id="content-text">Hidden duplicate</div></div>
        <div id="attachment">${video}</div>
        <a href="/post/Direct?foo=1"></a>${owner}
        <ytd-expander><div id="content-text">${words.join(" ")}</div></ytd-expander>
      </ytd-backstage-post-renderer>
    </ytd-backstage-post-thread-renderer>
    ${card("Photo", '<ytd-backstage-image-renderer><img src="https://example.com/image"></ytd-backstage-image-renderer>' +
      '<ytd-comment-view-model><div id="content-text">Wrong comment</div></ytd-comment-view-model>')}
    ${card("Boundary", '<div id="content-text">' + "a".repeat(499) + '🙂 end</div>')}
    ${card("Limit", '<div id="content-text">' + "b".repeat(4010) + '</div>')}
    <ytd-post-renderer><div id="content-text"><a href="/post/Quoted">No permalink</a></div>${video}</ytd-post-renderer>
    <ytd-post-renderer><a href="https://example.com/post/Foreign"></a><div id="content-text">No ID</div></ytd-post-renderer>
    ${video}`;
  new w.Function("setInterval", source)(fn => { refresh = fn; });
  await wait(250);
  assert.deepEqual([reads.length, seen.length, history.length], [0, 0, 0], "no opt-in");
  settings = { ok: true, enabled: true, tagging: true };
  refresh();
  await wait(600); // includes both the card scan and the delayed page check
  const entries = id => seen.filter(item => item.entryID === "youtube:post:" + id);
  const last = id => entries(id).at(-1);
  assert.equal(last("Direct").title, words.slice(0, 100).join(" ").slice(0, 500).trimEnd());
  assert.equal(last("Direct").text, words.slice(0, 100).join(" "));
  assert.equal(last("Direct").creatorID, "youtube:handle:@real");
  assert.equal(last("Direct").entryType, "post");
  assert.equal(last("Direct").evidencePolicy.postImages, false);
  assert.equal(last("Direct").evidencePolicy.videoThumbnails, false);
  assert.equal(last("Direct").evidencePolicy.otherImages, false);
  assert.equal(last("Shelf").title, "Shelf text");
  assert.equal(last("Shelf").anchor.id, "home-content-text");
  assert.equal(last("Shelf").kind, "card");
  assert.equal(last("Shelf").text, undefined);
  assert.equal(last("Boundary").title, "a".repeat(499));
  assert.equal(last("Boundary").text, "a".repeat(499) + "🙂 end");
  assert.equal(last("Limit").text.length, 4000);
  assert.equal(last("Photo").title, "");
  assert.equal(last("Photo").text, undefined);
  assert(!last("Quoted") && !last("Foreign"));
  assert(seen.filter(x => x.entryType === "video").every(x => x.root.parentNode === doc.body));
  const sent = id => requests.filter(item => item.entryID === "youtube:post:" + id);
  assert.equal(sent("Photo").at(-1).imageOnly, true);
  assert.equal(sent("Photo").at(-1).imageURLs, undefined);
  assert.equal(sent("Direct").length, 1);
  assert.equal(sent("Direct")[0].text, last("Direct").text);
  assert.equal(sent("Direct")[0].title, last("Direct").title);
  assert.equal(sent("Direct")[0].imageURLs, undefined);
  assert(reads.every(x => x.words === 100 && !/Wrong|Hidden|Old route/.test(x.raw)));
  assert.equal(history.filter(item => item.entryID === "youtube:post:Direct").length, 1);
  const direct = history.find(item => item.entryID === "youtube:post:Direct");
  assert.equal(direct.surface, "page");
  assert.equal(direct.evidence.title, words.join(" ").slice(0, 500).trimEnd());
  assert.equal(history.find(item => item.entryID === "youtube:post:Boundary").evidence.title, "a".repeat(499));
  assert.equal(history.find(item => item.entryID === "youtube:post:Shelf").evidence.title, "Shelf text");
  assert.equal(direct.evidence.text, undefined);
  assert(!JSON.stringify(history).match(/example99|example\.com|Photo|Wrong|Hidden/));

  const addTag = panels.map(root => root.querySelector(".add-btn")).find(Boolean);
  assert(addTag, "manual correction is available after classification");
  addTag.click();
  await wait(80);
  assert.equal(menus, 1, "tag menu loads the taxonomy independently of media evidence");

  const policy = { postWordLimit: 3, postImages: true, videoThumbnails: true, otherImages: false,
    enabledYouTubeEntryTypes: ["video"] };
  cleared.length = 0;
  settings = { ...settings, evidencePolicy: policy };
  refresh();
  await wait(300);
  assert.equal(last("Direct").title, words.slice(0, 3).join(" "));
  assert.equal(last("Direct").text, undefined);
  assert.deepEqual(cleared, ["youtube"]);
  assert.equal(sent("Direct").at(-1).title, words.slice(0, 3).join(" "));
  assert.equal(sent("Direct").at(-1).text, undefined);
  assert.equal(sent("Photo").at(-1).imageOnly, true);
  assert.equal(sent("Photo").at(-1).imageURLs, undefined);
  assert.equal(last("Photo").evidencePolicy.postImages, true);
  assert.deepEqual([...last("Photo").evidencePolicy.enabledYouTubeEntryTypes], ["video"]);
  const contract = w.VaultClassifierExtensionContract;
  assert.equal(contract.acceptsImage(last("Photo").evidencePolicy, "youtube", "post"), false);
  assert.equal(seen.findLast(item => item.entryType === "video").evidencePolicy.videoThumbnails, true);

  settings = { ...settings, evidencePolicy: { ...policy, enabledYouTubeEntryTypes: ["post"] } };
  refresh();
  await wait(300);
  const photo = last("Photo").root, beforeLoad = entries("Photo").length;
  photo.querySelector("img").src = "https://yt3.ggpht.com/abcdefghijklmnop=s512";
  await wait(100);
  assert(entries("Photo").length > beforeLoad, "hydrated photo re-observed without a settings poll");
  assert.equal(last("Photo").title, "");
  assert.equal(contract.acceptsImage(last("Photo").evidencePolicy, "youtube", "post"), true);
  assert.equal(sent("Photo").filter(item => item.imageURLs).length, 1);
  assert.equal(sent("Photo").at(-1).imageOnly, true);
  assert.deepEqual([...sent("Photo").at(-1).imageURLs], [photo.querySelector("img").src]);
  const extra = photo.querySelector("img").cloneNode();
  extra.src = "https://yt3.ggpht.com/anotherphotohere=s512";
  photo.querySelector("img").parentElement.append(extra);
  await wait(400);
  assert.equal(sent("Photo").at(-1).imageURLs.length, 2);
  extra.remove();
  await wait(300);
  assert.equal(sent("Photo").filter(item => item.imageURLs).length, 2, "no downgrade on slide removal");
  photo.dataset.customBlockerFeedHidden = "true";
  photo.setAttribute("aria-hidden", "true");
  await wait(250);
  assert(forgotten.some(x => x.root === photo && x.keep === "youtube:post:Photo"), "Vault hides retain their own verdict");

  const shelf = last("Shelf").root;
  shelf.querySelector("#home-content-text").hidden = true;
  shelf.querySelector("ytd-expander").hidden = false;
  doc.querySelector("ytd-backstage-post-thread-renderer").append(doc.createElement("span"));
  await wait(600);
  assert.equal(last("Shelf").title, "Wrong shelf"); // now the only visible caption
  assert(entries("Direct").length >= 3);
  assert(entries("Direct").every(item => item.kind === "page" &&
    item.anchor === doc.querySelector("ytd-backstage-post-renderer ytd-expander")));

  settings = { ...settings, evidencePolicy: { postWordLimit: -1, postImages: "yes" } };
  refresh();
  await wait(300);
  assert.equal(last("Direct").evidencePolicy.postWordLimit, 100);
  assert.equal(last("Shelf").evidencePolicy.postImages, false);
  const count = seen.length;
  settings = { ...settings, tagging: false, evidencePolicy: policy };
  refresh();
  await wait(300);
  assert.equal(seen.length, count);
  assert.deepEqual(history.filter(item => item.entryID === "youtube:post:Direct").map(item => item.evidence.title),
    [words.join(" ").slice(0, 500).trimEnd()], "changing tagging settings never re-sends the same History entry");
  settings = { ok: true, enabled: false, tagging: false };
  refresh();
  await wait(30);
  assert.deepEqual(errors, []);
}

(async () => {
  const { window } = new JSDOM("<!doctype html><body></body>", {
    url: "https://www.youtube.com/post/Direct", runScripts: "outside-only"
  });
  try {
    await exercise(window);
    console.log("PASS YouTube post captions, policy changes, identity, direct anchor, History and opt-in");
  } finally {
    window.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
