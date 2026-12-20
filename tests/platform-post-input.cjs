// Node 22 with jsdom 26 on NODE_PATH. No network, browser, hub or provider.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");
const read = name => fs.readFileSync(path.join(__dirname, "..", name + ".js"), "utf8");

async function fixture(platform, url, html, test) {
  const { window: w } = new JSDOM("<!doctype html><body>" + html, { url, runScripts: "outside-only" });
  const seen = [], history = [], clears = [], timers = [];
  let refresh;
  let settings = { ok: true, enabled: true, tagging: true };
  w.chrome = { storage: {}, runtime: {
    sendMessage(message, callback) {
      if (message.type === "vault-classifier-collection-info") return callback(settings);
      if (message.type === "vault-classifier-collect") history.push(message.entry);
      callback?.({ ok: true, accepted: true });
    }
  }};
  // Keep the real segmentation and policy normalization. Observe what the
  // collector hands to TagUI before any provider or media work can start.
  try {
    for (const file of ["vault-classifier-contract", "vault-classifier-tag-ui"]) {
      w.eval(read(file));
    }
    w.VaultClassifierTagUI = {
      postExcerpt: w.VaultClassifierTagUI.postExcerpt,
      observe(item) { seen.push(item); },
      clearPlatform(id) { clears.push(id); }
    };
    w.setInterval = fn => { refresh = fn; };
    w.setTimeout = fn => timers.push(fn);
    async function flush() {
      await Promise.resolve();
      while (timers.length) {
        timers.shift()();
        await new Promise(resolve => setImmediate(resolve));
      }
    }
    w.eval(read("platform-profiles") + "\n" + read("vault-classifier-collector-core"));
    w.eval(read("vault-classifier-" + platform));
    await flush();
    await test({
      seen, history, clears,
      media({ platform, entryType, evidencePolicy, root, entryID }) {
        const C = w.VaultClassifierExtensionContract;
        return C.acceptsImage(evidencePolicy, platform, entryType)
          ? [...C.classificationImageURLs(platform, entryType, root, entryID)] : [];
      },
      last(id, kind = "card") { return seen.findLast(x => x.entryID.endsWith(":" + id) && x.kind === kind); },
      async change(patch) {
        settings = { ...settings, ...patch };
        refresh();
        await flush();
      }
    });
  } finally {
    w.close();
  }
}

const words = Array.from({ length: 125 }, (_, i) => "example" + i);
const policy = { postWordLimit: 3, postImages: true, otherImages: false, videoThumbnails: true };
const photo = '<div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/abcdef.jpg"></div>';
const preview = '<div data-testid="card.wrapper"><img src="https://pbs.twimg.com/card_img/123456/abcdef.jpg"></div>';
const tweet = (id, caption, media = "") => `<article data-testid="tweet">
  <a href="/writer/status/${id}"><time>3h</time></a>
  ${caption ? '<div data-testid="tweetText">' + caption + '</div>' : ""}${media}</article>`;

(async () => {
  await fixture("twitter", "https://x.com/home",
    tweet(100001, words.join(" ")) + tweet(100002, "", photo) +
    tweet(100003, words.join(" "), preview) + tweet(100004, "Mixed", preview + photo) +
    tweet(100005, "", '<div data-testid="card.layoutLarge.media"><img></div>') +
    tweet(100006, "", '<blockquote><div data-testid="tweetText">Quoted</div>' + photo + '</blockquote>') +
    tweet(100007, "a".repeat(499) + "🙂 end") + tweet(100008, "z".repeat(16001)) +
    '<article data-testid="tweet"><a href="/writer/status/100009/photo/1">' + photo + '</a></article>',
    async ({ last, history, change, seen, clears }) => {
      const full = words.slice(0, 100).join(" ");
      assert.equal(last(100001).title, full.slice(0, 500).trimEnd());
      assert.equal(last(100001).text, full);
      assert.equal(last(100001).evidencePolicy.postWordLimit, 100);
      assert.equal(last(100002).title, "");
      assert.equal(last(100002).entryType, "post");
      assert.equal(last(100002).evidencePolicy.postImages, false);
      assert.equal(last(100003).entryType, "other");
      assert.equal(last(100003).text, full);
      assert.equal(last(100004).entryType, "post");
      assert.equal(last(100005).entryType, "other");
      assert.equal(last(100005).title, "");
      assert(!last(100006));
      assert.equal(last(100007).title, "a".repeat(499));
      assert.equal(last(100007).text, "a".repeat(499) + "🙂 end");
      assert.equal(last(100008).text.length, 4000);
      assert.equal(last(100009).title, "");
      assert.equal(last(100009).creatorID, "twitter:account:writer");
      assert(!history.some(x => x.entryID.endsWith(":100009")));
      assert.equal(history[0].evidence.text, words.join(" "));
      assert.equal(history[0].evidence.title, "3h");
      assert(!JSON.stringify(history).match(/pbs\.twimg|evidencePolicy/));
      const prior = JSON.stringify(history);
      await change({ evidencePolicy: policy });
      assert.equal(last(100001).title, words.slice(0, 3).join(" "));
      assert.equal(last(100001).text, undefined);
      assert.equal(last(100002).evidencePolicy.postImages, true);
      assert.equal(last(100003).evidencePolicy.otherImages, false);
      assert.deepEqual(clears, ["twitter"]);
      assert.equal(JSON.stringify(history), prior);
      const count = seen.length;
      await change({ ok: false });
      assert.equal(seen.length, count);
      await change({ ok: true, evidencePolicy: { postImages: "yes", postWordLimit: -1 } });
      assert.equal(last(100002).evidencePolicy.postImages, false);
      assert.equal(last(100001).text, full);
      const activeCount = seen.length;
      await change({ tagging: false });
      assert.equal(seen.length, activeCount);
    });

  await fixture("twitter", "https://x.com/writer/status/100002",
    tweet(100003, "Reply", preview) + tweet(100002, "", photo),
    async ({ last, seen, change, history }) => {
      await change({ evidencePolicy: policy });
      assert(!last(100003));
      assert(seen.every(x => x.title === "" && x.entryType === "post"));
      assert.equal(last(100002, "page").root, last(100002).root);
      assert.equal(last(100002, "page").creatorID, "twitter:account:writer");
      assert.equal(last(100002, "page").evidencePolicy.postImages, true);
      assert(!history.some(item => item.surface === "page"));
    });

  await fixture("twitter", "https://x.com/writer/status/100004",
    tweet(100004, "Mixed post", preview.replace("wrapper", "layoutSmall.media") +
      '<a href="/writer/status/100004/photo/1">' + photo + '</a>'),
    async ({ last, change, media, history }) => {
      const image = "https://pbs.twimg.com/media/abcdef.jpg";
      const card = "https://pbs.twimg.com/card_img/123456/abcdef.jpg";
      for (const [postImages, otherImages, type, urls] of [
        [false, false, "post", []], [true, false, "post", [image]],
        [true, true, "mixed", [image, card]], [false, true, "other", [card]],
        [false, false, "post", []]
      ]) {
        await change({ evidencePolicy: { postImages, otherImages } });
        for (const kind of ["card", "page"]) {
          const item = last(100004, kind);
          assert.equal(item.entryType, type);
          assert.equal(item.title, "Mixed post");
          assert.deepEqual(media(item), urls);
        }
      }
      assert(history.every(x => x.evidence.metadata.entryType === "post"));
      assert(!JSON.stringify(history).includes("pbs.twimg"));
    });

  const route = "/r/garden/comments/abc123/trees/";
  await fixture("reddit", "https://www.reddit.com" + route,
    `<shreddit-post id="t3_abc123" permalink="${route}"><a href="${route}"></a>
      <h1 slot="title">A distinct title</h1>
      <shreddit-comment><div slot="text-body">Not a post</div></shreddit-comment>
      <div slot="text-body">${words.join(" ")}</div></shreddit-post>
      <shreddit-post id="t3_img123"><a href="/r/garden/comments/img123/trees/">54 comments</a>
      <div slot="post-media-container"><img src="https://i.redd.it/garden.jpg"></div></shreddit-post>
      <shreddit-post id="t3_body123"><a href="/r/garden/comments/body123/trees/"></a>
      <h2 slot="title">Long</h2><div slot="text-body">${"z".repeat(16001)}</div></shreddit-post>`,
    async ({ last, change, history }) => {
      assert.equal(last("body123").text.length, 4000);
      assert.equal(last("img123").title, "");
      assert.equal(last("img123").entryType, "post");
      for (const kind of ["card", "page"]) {
        const post = last("abc123", kind);
        assert.equal(post.title, "A distinct title");
        assert.equal(post.text, words.slice(0, 100).join(" "));
        assert.equal(post.entryType, "post");
      }
      await change({ evidencePolicy: policy });
      assert.equal(last("abc123", "page").text, words.slice(0, 3).join(" "));
      assert.equal(last("abc123").evidencePolicy.postImages, true);
      assert(!JSON.stringify(history).includes("evidencePolicy"));
    });

  await fixture("bilibili", "https://www.bilibili.com/video/BV1abc/",
    `<div id="viewbox_report"><h1>Current video</h1></div>
      <div class="up-info-container"><a class="up-name" href="https://space.bilibili.com/12345">Creator</a></div>
      <div class="bili-video-card"><a href="/video/BV1xyz/">Search video</a></div>
      <div class="bili-video-card"><a href="/video/BV1def/">Another video</a>
      <a href="https://space.bilibili.com/78910">Creator</a></div>`,
    async ({ last, change, seen, history }) => {
      assert(last("BV1abc", "page") && last("BV1xyz") && last("BV1def"));
      assert(seen.every(x => x.entryType === "video" && !x.evidencePolicy.videoThumbnails));
      assert(!history.some(x => x.entryID.endsWith(":BV1xyz")));
      await change({ evidencePolicy: policy });
      assert.equal(last("BV1xyz").evidencePolicy.videoThumbnails, true);
      assert.equal(last("BV1abc", "page").evidencePolicy.videoThumbnails, true);
    });
  console.log("PASS X, Reddit and Bilibili feed and detail inputs, policy changes and collection boundaries");
})().catch(error => { console.error(error); process.exitCode = 1; });
