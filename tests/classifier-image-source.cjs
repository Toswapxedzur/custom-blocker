// Node 22 + jsdom 26.1.0. Fake fetch, raster decoder and encoder only.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const calls = [], canvases = [];
let response, sizes, closed = 0, decodes = 0, bitmapWidth = 960, drawError = false;
const worker = {
  URL, URLSearchParams, Blob, AbortController, btoa, setTimeout, clearTimeout,
  async fetch(url, options) {
    calls.push({ url, options });
    return response();
  },
  async createImageBitmap() {
    decodes++;
    return { width: bitmapWidth, height: 720, close() { closed++; } };
  },
  OffscreenCanvas: class {
    constructor(width, height) {
      canvases.push([width, height]);
      Object.assign(this, { width, height });
    }
    getContext() {
      return { fillRect() {}, drawImage() { if (drawError) throw Error("decoder error"); } };
    }
    async convertToBlob({ type }) {
      const result = new Uint8Array(sizes.shift());
      result.set([0xff, 0xd8, 0xff, 0xe0]);
      result.set([0xff, 0xd9], result.length - 2);
      return new Blob([result], { type });
    }
  }
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../vault-classifier-contract.js"), "utf8"), worker);
const { imageEvidencePolicy, acceptsImage, classificationImageURLs, classificationJPEG } = worker.VaultClassifierExtensionContract;
const plain = value => JSON.parse(JSON.stringify(value));
const off = { videoThumbnails: false, postImages: false, otherImages: false, postWordLimit: 100, enabledYouTubeEntryTypes: [] };
assert.deepEqual(plain(imageEvidencePolicy()), off);
assert.deepEqual(plain(imageEvidencePolicy({ postImages: 1, otherImages: "false", videoThumbnails: {}, postWordLimit: 1001 })), off);
assert.deepEqual(plain(imageEvidencePolicy(Object.create({ postImages: true }))), off);
const policy = { postImages: true, videoThumbnails: true, enabledYouTubeEntryTypes: ["short", "live", "short", "post", "bad", 1] };
assert.deepEqual(plain(imageEvidencePolicy(policy).enabledYouTubeEntryTypes), ["short", "live", "post"]);
for (const limit of [1, 1000]) assert.equal(imageEvidencePolicy({ postWordLimit: limit }).postWordLimit, limit);
for (const limit of [0, -1, 0.5, "2"]) assert.equal(imageEvidencePolicy({ postWordLimit: limit }).postWordLimit, 100);
assert(!acceptsImage({ postImages: true }, "youtube", "post"));
assert(!acceptsImage(policy, "youtube", "video"));
assert(acceptsImage(policy, "youtube", "short") && acceptsImage(policy, "youtube", "live"));
assert(acceptsImage(policy, "youtube", "post") && acceptsImage(policy, "reddit", "post"));
assert(acceptsImage(policy, "bilibili", "video") && !acceptsImage(policy, "twitter", "other"));
assert(acceptsImage({ otherImages: true }, "twitter", "other"));
assert(!acceptsImage(policy, "unsupported", "post"));
const both = { postImages: true, otherImages: true };
assert(acceptsImage(both, "twitter", "mixed"));
for (const incomplete of [off, policy, {otherImages: true}, {postImages: "true", otherImages: true}]) {
  assert(!acceptsImage(incomplete, "twitter", "mixed"));
}
for (const platform of ["youtube", "reddit", "bilibili"]) assert(!acceptsImage(both, platform, "mixed"));

const { window } = new JSDOM();
const card = (tag, markup) => {
  const root = window.document.createElement(tag);
  root.innerHTML = markup;
  window.document.body.appendChild(root);
  return root;
};
const urls = (...args) => [...classificationImageURLs(...args)];
const videoID = "youtube:video:abcdefghijk";
const thumb = "https://i.ytimg.com/vi/abcdefghijk/hq720.jpg";
const stale = thumb.replace("abcdefghijk", "abcdefghijz");
const video = card("ytd-video-renderer", `
  <a href="/watch?v=abcdefghijz"><img src="${thumb}"></a>
  <a href="/watch?v=abcdefghijk"><img src="${stale}"><img src="${thumb}?sqp=tracking&other=1">
    <img src="${thumb.replace("hq720", "hqdefault")}"></a>`);
for (const type of ["video", "short", "live"]) assert.deepEqual(urls("youtube", type, video, videoID), [thumb]);
const shortURL = thumb.replace("hq720", "sardefault");
const short = card("ytm-shorts-lockup-view-model",
  `<a href="/shorts/abcdefghijk" aria-hidden="true"><yt-thumbnail-view-model><img src="${shortURL}?sqp=tracking"></yt-thumbnail-view-model></a>`);
assert.deepEqual(urls("youtube", "short", short, videoID), [shortURL]);
assert.deepEqual(urls("youtube", "short", short, "youtube:video:abcdefghijz"), []);
video.setAttribute("is-ad", "");
assert.deepEqual(urls("youtube", "video", video, videoID), []);
const postID = "youtube:post:Real123";
const asset = i => "https://yt3.ggpht.com/examplePublicPost_" + i + "=s640-c-fcrop64=1,00000000ffffffff-rw-nd-v1";
const photo = i => `<ytd-backstage-image-renderer><a><div><yt-img-shadow><img src="${asset(i)}"></yt-img-shadow></div></a></ytd-backstage-image-renderer>`;
const post = card("ytd-backstage-post-thread-renderer", `<ytd-backstage-post-renderer>
  <a href="https://example.org/post/Foreign"></a><div id="content-text"><a href="/post/Caption"></a></div>
  <a href="/post/Real123?feature=example"></a>
  <div style="display:none">${photo(87)}</div><img src="${asset(88)}"><ytd-comment-view-model>${photo(89)}</ytd-comment-view-model>
  <div id="avatar">${photo(90)}</div><div hidden>${photo(91)}</div>
  <div id="shared-post">${photo(92)}</div><ytd-video-renderer>${photo(93)}</ytd-video-renderer>
  <div id="attachment"><ytd-post-multi-image-renderer>${photo(1)}${photo(1).replace("s640", "s512")}${photo(2)}
  </ytd-post-multi-image-renderer></div>
  <ytd-post-renderer><a href="/post/Quote"></a>${photo(94)}</ytd-post-renderer>
  </ytd-backstage-post-renderer>`);
assert.deepEqual(urls("youtube", "post", post, postID), [asset(1), asset(2)]);
assert.deepEqual(urls("youtube", "post", post, "youtube:post:Quote"), []);
const shelf = card("ytd-post-renderer", '<a href="/post/Real123"></a>' + Array.from({ length: 25 }, (_, i) => photo(i)).join(""));
assert.deepEqual(urls("youtube", "post", shelf, postID), Array.from({ length: 20 }, (_, i) => asset(i)));
shelf.remove();
assert.deepEqual(urls("youtube", "post", shelf, postID), []);

const status = "twitter:status:123456";
const tweetPhoto = "https://pbs.twimg.com/media/TweetMedia?format=jpg&name=small";
const linkPhoto = "https://pbs.twimg.com/card_img/1234567/LinkMedia?format=png&name=small";
const tweet = card("article", `<a href="/user/status/123456"></a>
  <a href="/user/status/999999/photo/1"><div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/Quoted.jpg"></div></a>
  <a href="/user/status/123456/photo/1"><div data-testid="tweetPhoto"><img src="${tweetPhoto.replace("small", "large")}"></div></a>
  <div role="link"><b data-testid="User-Name"></b><div data-testid="card.wrapper"><img src="${linkPhoto.replace("LinkMedia", "QuoteMedia")}"></div></div>
  <div data-testid="card.wrapper"><img src="${linkPhoto}"></div>
  <a href="/user/status/123456/photo/2"><div data-testid="tweetPhoto"><img src="${linkPhoto.replace("LinkMedia", "WrongSlot")}"></div></a>
  <div data-testid="card.layoutSmall.media"><img src="${tweetPhoto.replace("TweetMedia", "WrongSlot")}"></div>`);
assert.deepEqual(urls("twitter", "post", tweet, status), [tweetPhoto]);
assert.deepEqual(urls("twitter", "other", tweet, status), [linkPhoto]);
assert.deepEqual(urls("twitter", "mixed", tweet, status), [tweetPhoto, linkPhoto]);
assert.deepEqual(urls("twitter", "mixed", tweet, "twitter:status:000001"), []);
assert.deepEqual(urls("twitter", "mixed", tweet, "reddit:post:123456"), []);
const cover = "https://i0.hdslb.com/bfs/archive/bilibilicover.jpg@672w_378h_1c.webp";
const bili = card("article", `<a href="//www.bilibili.com/video/BV1234"><img src="${cover.slice(6).replace("webp", "avif")}"></a>`);
assert.deepEqual(urls("bilibili", "video", bili, "bilibili:video:BV1234"), [cover]);
const preview = "https://preview.redd.it/media-post.png?width=640&auto=webp&s=" + "b".repeat(40);
const reddit = card("shreddit-post", `<div slot="post-media-container"><img src="${preview}">
  <shreddit-comment><img src="https://i.redd.it/incorrect.jpg"></shreddit-comment></div>`);
reddit.id = "t3_abc123";
assert.deepEqual(urls("reddit", "post", reddit, "reddit:post:abc123"), [preview]);
assert.deepEqual(urls("reddit", "post", reddit, "reddit:post:zzz123"), []);
window.close();
assert.equal(calls.length, 0, "policy and DOM work is offline");

const raster = Buffer.from("ffd8ffe0000664617461ffc0000b0802d003c001011100ffd9", "hex");
const reply = (bytes = raster, type = "image/jpeg", headers = {}) => new Response(bytes, { headers: { "Content-Type": type, ...headers } });
const encode = limit => classificationJPEG("youtube", "video", thumb, videoID, limit);
(async () => {
  for (const raw of [stale, thumb + "?tracking=1", thumb + "#fragment", thumb.replace("https", "http"),
    thumb.replace("i.ytimg.com", "i.ytimg.com.evil.test"), thumb.replace("i.ytimg.com", "i.ytimg.com:3000"),
    thumb.replace("i.ytimg.com", "owner@i.ytimg.com"), thumb.replace("/vi/", "/proxy/"),
    thumb.replace("hq720", "%2e%2e"), "data:image/jpeg;base64,abc", null, {}]) {
    assert.equal(await classificationJPEG("youtube", "video", raw, videoID), null);
  }
  for (const limit of [1999, 42001, 2050.5, null]) assert.equal(await encode(limit), null);
  assert.equal(await classificationJPEG("youtube", "post", thumb, postID), null);
  assert.equal(await classificationJPEG("twitter", "post", linkPhoto, status), null);
  assert.equal(await classificationJPEG("twitter", "other", tweetPhoto, status), null);
  assert.equal(await classificationJPEG("twitter", "mixed", thumb, status), null);
  assert.equal(await classificationJPEG("twitter", "mixed", tweetPhoto, "reddit:post:123456"), null);
  assert.equal(await classificationJPEG("twitter", "mixed", linkPhoto.replace("card_img", "profile_images"), status), null);
  assert.equal(await classificationJPEG("reddit", "post", preview + "&tracking=test", "reddit:post:abc123"), null);
  assert.equal(await classificationJPEG("twitter", "post", "https://pbs.twimg.com/profile_images/12345/photo.jpg", status), null);
  assert.equal(calls.length, 0, "worker independently rejects unapproved sources");

  const oversized = Buffer.from(raster);
  oversized.writeUInt16BE(8000, 15);
  for (response of [
    () => reply(oversized), () => reply(raster, "image/svg+xml"), () => reply(raster, "image/png"),
    () => reply(raster, "image/jpeg", { "content-length": "9999999" }),
    () => reply(Buffer.alloc(3 * 1024 * 1024 + 1)), () => reply(new Uint8Array([1, 2])),
    () => Object.defineProperty(reply(), "redirected", { value: true }),
    () => Object.defineProperty(reply(), "url", { value: "https://foreign.test/" }), () => { throw Error("offline"); }
  ]) assert.equal(await encode(), null);
  assert.equal(decodes, 0, "reject before decoding oversized or unsafe source");
  response = () => reply();
  sizes = [42001, 42000];
  const encoded = Buffer.from(await encode(), "base64");
  assert.equal(encoded.length, 42000);
  assert(!encoded.includes(Buffer.from("data")), "no source metadata");
  assert.deepEqual(canvases, [[512, 384], [384, 288]]);
  const { options } = calls.at(-1);
  assert.equal(options.credentials, "omit");
  assert.equal(options.referrerPolicy, "no-referrer");
  assert.equal(options.referrer, "");
  assert.equal(options.cache, "no-store");
  assert.equal(options.redirect, "error");
  sizes = [2000];
  assert.equal(Buffer.from(await encode(2000), "base64").length, 2000);
  assert.deepEqual(canvases.at(-1), [112, 84]);
  sizes = [2001, 2001, 2001];
  assert.equal(await encode(2000), null);
  drawError = true;
  assert.equal(await encode(), null);
  drawError = false;
  bitmapWidth = 9000;
  assert.equal(await encode(), null);
  bitmapWidth = 960;
  for (const [platform, type, url, id] of [
    ["twitter", "other", linkPhoto, status], ["twitter", "post", tweetPhoto, status],
    ["twitter", "mixed", linkPhoto, status], ["twitter", "mixed", tweetPhoto, status],
    ["youtube", "post", asset(1), postID], ["reddit", "post", preview, "reddit:post:abc123"],
    ["bilibili", "video", cover, "bilibili:video:BV1234"]
  ]) {
    response = () => reply(Buffer.from("89504e470d0a1a0a0000000d49484452000003c0000002d0", "hex"), "image/png");
    sizes = [1200];
    assert(await classificationJPEG(platform, type, url, id));
  }
  response = () => reply(Buffer.from("524946461600000057454250565038200a0000000000009d012ac003d002", "hex"), "image/webp");
  sizes = [1000];
  assert(await encode());
  assert.equal(decodes, closed);
  response = () => new Promise(() => {});
  worker.setTimeout = fn => setTimeout(fn, 1);
  assert.equal(await encode(), null);
  assert(calls.at(-1).options.signal.aborted, "aborts on deadline");
  console.log("PASS opt-ins, card identity, attachment boundaries, CDN allowlist, size, timeout, JPEG budget and cleanup");
})().catch(err => { console.error(err); process.exitCode = 1; });
