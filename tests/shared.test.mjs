// content/shared.js is what the extension's scripts in web pages run: the tests load that very file.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../content/shared.js";
import * as Q from "../lib/queue.js";
import { fmtSize } from "../lib/civitai.js";

const S = globalThis.MLShared;
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("every script that uses the shared code is given it first", () => {
  for (const cs of manifest.content_scripts) {
    const uses = cs.js.filter((f) => f !== "content/shared.js" && /\bMLShared\b/.test(src(f)));
    if (uses.length) assert.equal(cs.js[0], "content/shared.js", `${uses} need content/shared.js before them`);
    else assert.ok(!cs.js.includes("content/shared.js"), `${cs.js} don't use it`);
  }
  // a script the service worker puts into a page by itself gets only its own file: it mustn't need the shared one
  for (const m of src("background.js").matchAll(/files: \[([^\]]*)\]/g)) {
    for (const f of m[1].split(",").map((x) => x.trim().replace(/^"|"$/g, "")).filter(Boolean)) assert.ok(!/\bMLShared\b/.test(src(f)), f);
  }
  // and what each takes from it is there
  for (const f of ["content/civitai.js", "content/sites.js", "content/gallery.js"]) {
    const m = src(f).match(/const \{([^}]+)\} = MLShared;/);
    assert.ok(m, f);
    for (const name of m[1].split(",").map((x) => x.split(":")[0].trim())) assert.equal(typeof S[name] === "function" || typeof S[name] === "object", true, `${f}: ${name}`);
  }
});

test("CivitAI pages the panel has something for, on every CivitAI host", () => {
  assert.deepEqual(S.civitaiPage("https://civitai.com/models/12345/paper-cut?modelVersionId=678"), { kind: "model", host: "civitai.com", modelId: 12345, versionId: 678 });
  assert.deepEqual(S.civitaiPage("https://civitai.red/models/9"), { kind: "model", host: "civitai.red", modelId: 9, versionId: null });
  assert.deepEqual(S.civitaiPage("https://www.civitai.com/models/9?modelVersionId=abc"), { kind: "model", host: "civitai.com", modelId: 9, versionId: null });
  assert.deepEqual(S.civitaiPage("https://civitai.green/collections/77"), { kind: "collection", host: "civitai.green", id: 77, url: "https://civitai.green/collections/77" });
  assert.deepEqual(S.civitaiPage("https://civitai.com/images/123?x=1"), { kind: "image", host: "civitai.com", id: 123, url: "https://civitai.com/images/123" });
  assert.deepEqual(S.civitaiPage("https://civitai.com/posts/7"), { kind: "post", host: "civitai.com", id: 7, url: "https://civitai.com/posts/7" });
  assert.deepEqual(S.civitaiPage("https://civitai.com./models/9"), { kind: "model", host: "civitai.com", modelId: 9, versionId: null }, "civitai.com. is civitai.com");
  assert.equal(S.civitaiPage("https://civitai.com/user/someone"), null);
  assert.equal(S.civitaiPage("https://example.com/models/1"), null);
  assert.equal(S.civitaiPage("https://civitai.com.example.com/models/1"), null);
  assert.equal(S.civitaiPage("not a url"), null);
});

test("the picture sites it reads, by their pages' addresses", () => {
  assert.equal(S.siteOf("https://www.pixiv.net/en/artworks/12345678"), "pixiv");
  assert.equal(S.siteOf("https://x.com/someone/status/1"), "x");
  assert.equal(S.siteOf("https://twitter.com/someone/status/1"), "x");
  assert.equal(S.siteOf("https://danbooru.donmai.us/posts/7654321"), "danbooru");
  assert.equal(S.siteOf("https://safebooru.donmai.us/posts/7654321"), "danbooru", "Danbooru's safe-mode mirror: the same posts");
  assert.equal(S.siteOf("https://e926.net/posts/12"), "e621", "and e621's");
  assert.equal(S.siteOf("https://safebooru.org/index.php?page=post&s=view&id=5"), "safebooru");
  assert.equal(S.siteOf("https://konachan.net/post/show/1"), "konachan");
  assert.equal(S.siteOf("https://pawchive.pw/patreon/user/1/post/2"), "pawchive");
  assert.equal(S.siteOf("https://www.pixiv.net./en/artworks/1"), "pixiv");
  assert.equal(S.siteOf("https://example.com/a.png"), null);
  assert.equal(S.siteOf("not an address"), null);
  // the Save button's script is on exactly these sites: every one the manifest puts it on is read, and none is missing
  const on = manifest.content_scripts.find((cs) => cs.js.includes("content/gallery.js")).matches.map((m) => new URL(m.replace(/\*$/, "")).hostname).sort();
  assert.deepEqual(on, Object.values(S.SITES).flat().sort());
});

test("the names pictures are saved under: ones the Gallery reads who made it from", () => {
  assert.equal(S.booruName("0123456789abcdef0123456789abcdef", ".png", "mika art", "hatsune_miku"), "__hatsune_miku_drawn_by_mika_art__0123456789abcdef0123456789abcdef.png");
  assert.equal(S.booruName("0123456789abcdef0123456789abcdef", ".png", "ren ito"), "__drawn_by_ren_ito__0123456789abcdef0123456789abcdef.png");
  assert.equal(S.booruName("0123456789abcdef0123456789abcdef", ".png", ""), "0123456789abcdef0123456789abcdef.png");
  assert.equal(S.booruName("0123456789abcdef0123456789abcdef", ".jpg", "a/b:c*d", "x<y>|z"), "__xyz_drawn_by_abcd__0123456789abcdef0123456789abcdef.jpg", "nothing a file name can't hold");
  assert.equal(S.tweetName("inkling_jp", "1712345678901234567", "2024-04-05T10:11:12.000Z", 1, ".jpg"), "inkling_jp-1712345678901234567-20240405_101112-img1.jpg");
  assert.equal(S.tweetName("inkling_jp", "17", "", 2, ".png"), "inkling_jp-17-00000000_000000-img2.png", "no time on the post");
  assert.equal(S.tweetName("inkling_jp", "17", "not a time", 2, ".png"), "inkling_jp-17-00000000_000000-img2.png");
  assert.equal(S.deviationName("Sunset-Study", "SomeArtist", "987654321", ".png"), `sunset_study_by_someartist_d${(987654321).toString(36)}.png`);
  assert.equal(S.deviationName("-Sunset--Study!-", "SomeArtist", "36", ".jpg"), "sunset_study_by_someartist_d10.jpg");
});

test("a file's state on the model page: the download list, then the library", () => {
  const item = (v, f) => ({ versionId: v, fileId: f, title: "Paper Cut", file: "paper_cut.safetensors", size: 1000 });
  let { queue } = Q.enqueue([], item(11, 101));
  assert.equal(S.fileState(queue, 11, { id: 101, primary: true }, "missing").status, "queued");
  assert.equal(S.fileState(queue, 12, { id: 201, primary: true }, "have").status, "have");
  assert.equal(S.fileState(queue, 12, { id: 201, primary: true }, "downloading").status, "downloading");
  assert.equal(S.fileState(queue, 12, { id: 202, primary: false }, "have"), null, "the library speaks of the version's primary file only");
  assert.equal(S.fileState(queue, 12, { id: 202, primary: false }, null), null);
  ({ queue } = Q.enqueue(queue, item(13, null)));
  assert.equal(S.fileState(queue, 13, { id: 301, primary: true }, null).status, "queued", "a click on the version's Download covers its primary file");
  assert.equal(S.fileState(queue, 13, { id: 302, primary: false }, null), null, "and not its other files");
});

test("a page's panel finds its downloads under the keys the list files them under; sizes read alike", () => {
  const d = { folder: "Loras", rel: "SDXL/Paper_Cut.safetensors" };
  assert.equal(S.keyOf(11, 101), Q.keyOf(11, 101));
  assert.equal(S.keyOf(11, null), Q.keyOf(11, null));
  assert.equal(S.planKey(d), Q.planKey(d));
  assert.equal(S.urlKey("https://huggingface.co/A/B/blob/main/X.safetensors", "Loras"), Q.urlKey("https://huggingface.co/A/B/blob/main/X.safetensors", "Loras"));
  assert.equal(Q.enqueue([], { kind: "plan", download: d }).queue[0].key, S.planKey(d));
  assert.equal(Q.enqueue([], { kind: "url", url: "https://huggingface.co/a/b/blob/main/x.safetensors", folder: "vae" }).queue[0].key, S.urlKey("https://huggingface.co/a/b/blob/main/x.safetensors", "vae"));
  for (const b of [1, 512, 1024, 1536, 150 * 1024 ** 2, 6.5 * 1024 ** 3, 3 * 1024 ** 4]) assert.equal(S.fmtSize(b), fmtSize(b), String(b));
  assert.equal(S.fmtSize(0), "", "a size that isn't known isn't shown in a panel");
});
