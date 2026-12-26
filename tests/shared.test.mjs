// content/shared.js is what the extension's scripts in web pages run: the tests load that very file.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../content/shared.js";
import * as Q from "../lib/queue.js";
import { fmtSize } from "../lib/civitai.js";
import { ML_PAGE, newer } from "../lib/comfy.js";
import { collectItems } from "../lib/asks.js";
import { SITES, scriptsOf } from "../lib/sites.js";

const S = globalThis.MLShared;
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("every script that uses the shared code is given it first", () => {
  for (const cs of [...manifest.content_scripts, ...SITES.flatMap(scriptsOf)]) {
    const uses = cs.js.filter((f) => f !== "content/shared.js" && /\bMLShared\b/.test(src(f)));
    if (uses.length) assert.equal(cs.js[0], "content/shared.js", `${uses} need content/shared.js before them`);
    else assert.ok(!cs.js.includes("content/shared.js"), `${cs.js} don't use it`);
  }
  // a script the service worker puts into a page by itself gets only its own file: it mustn't need the shared one
  for (const m of src("background.js").matchAll(/files: \[([^\]]*)\]/g)) {
    for (const f of m[1].split(",").map((x) => x.trim().replace(/^"|"$/g, "")).filter(Boolean)) assert.ok(!/\bMLShared\b/.test(src(f)), f);
  }
  assert.equal(S.ML_PAGE, ML_PAGE, "Model Librarian's address, as the popup has it");
  // and what each takes from it is there
  for (const f of ["content/civitai.js", "content/sites.js", "content/gallery.js"]) {
    const m = src(f).match(/const \{([^}]+)\} = MLShared;/);
    assert.ok(m, f);
    for (const name of m[1].split(",").map((x) => x.split(":")[0].trim())) assert.notEqual(typeof S[name], "undefined", `${f}: ${name}`);
  }
});

test("two files with one name for one folder: only one can be on its way", () => {
  const at = (path) => `https://huggingface.co/a/b/blob/main/${path}`;
  const one = { kind: "url", url: at("text_encoder/model.safetensors"), folder: "text_encoders", status: "queued" };
  const cases = [
    [at("text_encoder_2/model.safetensors"), "text_encoders", true], [at("text_encoder_2/Model.safetensors?download=true"), "text_encoders", true, "Windows takes them for one name"],
    [at("text_encoder_2/model.safetensors"), "clip_vision", false], [at("text_encoder/model.safetensors"), "text_encoders", false, "the file itself"],
    [at("text_encoder_2/other.safetensors"), "text_encoders", false], [at("%E0%A4%A/model.safetensors"), "text_encoders", true, "an address that can't be read whole"],
  ];
  for (const [url, folder, want, why] of cases) {
    assert.equal(!!Q.nameTaken([one], { kind: "url", url, folder }), want, why || url);
    assert.equal(!!S.nameTaken([one], url, folder), want, `the panel says the same: ${why || url}`);
  }
  for (const status of ["done", "have", "error", "cancelled"]) assert.equal(S.nameTaken([{ ...one, status }], cases[0][0], "text_encoders"), null, status);
  assert.equal(Q.nameTaken([one], { kind: "url", url: cases[0][0], folder: "text_encoders" }, ["downloading"]), null, "only what is really on its way, when that is asked");
  assert.equal(Q.nameTaken([one], { versionId: 1 }), null);
  // a diffusers repository's folders are a pipeline's parts
  for (const [path, folder] of [["text_encoder/model.safetensors", "text_encoders"], ["text_encoder_3/model-00001-of-00002.safetensors", "text_encoders"], ["transformer/diffusion_pytorch_model.safetensors", "diffusion_models"],
    ["image_encoder/model.safetensors", "clip_vision"], ["vae/diffusion_pytorch_model.safetensors", "vae"], ["unet/diffusion_pytorch_model.safetensors", "diffusion_models"]]) assert.equal(S.guessFolder(path), folder, path);
});

test("a version is compared as the service worker does", () => {
  for (const [a, b] of [["1.29.0", "1.29.0"], ["1.30.10", "1.29.0"], ["1.9.0", "1.29.0"], ["2.0", "1.29.0"], ["1.28.9", "1.29.0"]]) assert.equal(S.atLeast(a, b), newer(a, b), `${a} ${b}`);
  assert.equal(S.atLeast(undefined, "1.29.0"), false);
});

test("how many of your pictures used a model, only when Model Librarian says so", () => {
  assert.equal(S.usedIn({ n: 340, last: 1766600000, s: 0.7 }), "In 340 of your pictures, usually at 0.7");
  assert.equal(S.usedIn({ n: 1, s: 0.80000001 }), "In one of your pictures, at 0.8");
  assert.equal(S.usedIn({ n: 1200 }), "In 1,200 of your pictures");  // (a checkpoint has no strength)
  assert.equal(S.usedIn({ n: 12, s: null }), "In 12 of your pictures");
  for (const none of [undefined, null, {}, { n: 0, s: 1 }, { n: "many" }, { s: 0.7 }]) assert.equal(S.usedIn(none), null);
});

test("what of a collection is still to ask for", () => {
  const list = [{ pageUrl: "https://civitai.com/models/1?modelVersionId=2", status: "queued" }, { pageUrl: "https://civitai.com/models/2", status: "error" }, { pageUrl: "https://huggingface.co/a/b", status: "queued" }, { status: "queued" }];
  assert.deepEqual(S.collectLeft(["1", "2", "3", "4", "5", "12"], list, [{ id: "3", skip: "nothing to download" }, { id: 4, have: true }, { id: "5", error: "no answer" }]), ["2", "5", "12"]);
  assert.deepEqual(S.collectLeft(["1"], [], undefined), ["1"]);
  // as many are asked for in one go as the service worker takes
  assert.equal(collectItems(Array.from({ length: 999 }, (_, i) => ({ id: i + 1 }))).length, S.COLLECT_MOST);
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
  // the Save button's script is on exactly these sites: every one that can be turned on is read, and none is missing
  assert.deepEqual(SITES.map((s) => s.key).sort(), Object.keys(S.SITES).sort());
  const on = SITES.flatMap(scriptsOf).filter((cs) => cs.js.includes("content/gallery.js")).flatMap((cs) => cs.matches).map((m) => new URL(m.replace(/\*$/, "")).hostname).sort();
  assert.deepEqual(on, Object.values(S.SITES).flat().sort());
});

test("the names pictures are saved under: ones the Gallery reads who made it from", () => {
  assert.equal(S.booruName("0123456789abcdef0123456789abcdef", ".png", "mika art", "hatsune_miku"), "__hatsune_miku_drawn_by_mika_art__0123456789abcdef0123456789abcdef.png");
  assert.equal(S.booruName("0123456789abcdef0123456789abcdef", ".png", "ren ito"), "__drawn_by_ren_ito__0123456789abcdef0123456789abcdef.png");
  assert.equal(S.booruName("0123456789abcdef0123456789abcdef", ".png", ""), "0123456789abcdef0123456789abcdef.png");
  assert.equal(S.booruName("0123456789abcdef0123456789abcdef", ".jpg", "a/b:c*d", "x<y>|z"), "__xyz_drawn_by_abcd__0123456789abcdef0123456789abcdef.jpg", "nothing a file name can't hold");
  assert.equal(S.tweetName("inkling_jp", "1712345678901234567", "2024-04-05T10:11:12.000Z", 1, ".jpg"), "inkling_jp-1712345678901234567-20240405_101112-img1.jpg");
  assert.equal(S.tweetName("inkling_jp", "1712345678901234999", "2024-04-06T10:11:12.000Z", 1, ".mp4", "gif"), "inkling_jp-1712345678901234999-20240406_101112-gif1.mp4", "a GIF, which X keeps as an MP4");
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

test("HuggingFace pages the panel has something for: a model file, a repository, one of its folders", () => {
  const file = S.hfPage("https://huggingface.co/sample-org/aurora-diffusion/blob/main/split_files/text_encoders/te%20fp8.safetensors?download=true");
  assert.deepEqual(file, { site: "hf", url: "https://huggingface.co/sample-org/aurora-diffusion/blob/main/split_files/text_encoders/te%20fp8.safetensors",
    repo: "sample-org/aurora-diffusion", path: "split_files/text_encoders/te fp8.safetensors", name: "te fp8.safetensors" });
  assert.equal(S.hfPage("https://huggingface.co/a/b/resolve/main/x.gguf").site, "hf");
  assert.equal(S.hfPage("https://huggingface.co/a/b/blob/main/README.md"), null, "not a model file");
  assert.equal(S.hfPage("https://huggingface.co/a/b/blob/main/bad%escape.safetensors").path, "bad%escape.safetensors");
  // a repository's front page, and its Files tab (a branch, a folder of it)
  assert.deepEqual(S.hfPage("https://huggingface.co/sample-org/aurora-diffusion"), { site: "hfrepo", repo: "sample-org/aurora-diffusion", rev: "main", dir: "" });
  assert.deepEqual(S.hfPage("https://huggingface.co/sample-org/aurora-diffusion/"), { site: "hfrepo", repo: "sample-org/aurora-diffusion", rev: "main", dir: "" });
  assert.deepEqual(S.hfPage("https://huggingface.co/a/b/tree/main"), { site: "hfrepo", repo: "a/b", rev: "main", dir: "" });
  assert.deepEqual(S.hfPage("https://huggingface.co/a/b/tree/refs%2Fpr%2F3/split_files/my%20vae"), { site: "hfrepo", repo: "a/b", rev: "refs/pr/3", dir: "split_files/my vae" });
  // not a repository: the site's own sections, a user's page, a repository's other tabs, another site
  for (const u of ["https://huggingface.co/datasets/a/b", "https://huggingface.co/spaces/a/b", "https://huggingface.co/docs/hub", "https://huggingface.co/blog/some-post",
    "https://huggingface.co/sample-org", "https://huggingface.co/", "https://huggingface.co/models?search=x", "https://huggingface.co/a/b/discussions",
    "https://huggingface.co/a/b/commits/main", "https://huggingface.co/settings/tokens", "https://huggingface.co/datasets/a/b/blob/main/x.safetensors",
    "https://huggingface.co.evil.example/a/b", "https://evil.example/huggingface.co/a/b", "https://huggingface.co/a%2Fb/c", "not an address"]) {
    assert.equal(S.hfPage(u), null, u);
  }
  assert.equal(S.hfPage("https://huggingface.co./a/b").site, "hfrepo");
});

test("a HuggingFace repository's file list: where it is asked, the model files in it, where it goes on", () => {
  assert.equal(S.hfTreeUrl({ repo: "a/b", rev: "main", dir: "" }), "https://huggingface.co/api/models/a/b/tree/main?recursive=true");
  assert.equal(S.hfTreeUrl({ repo: "a/b", rev: "refs/pr/3", dir: "split files/vae" }), "https://huggingface.co/api/models/a/b/tree/refs%2Fpr%2F3/split%20files/vae?recursive=true");
  assert.equal(S.hfFileUrl("a/b", "main", "split_files/vae/my vae#1.safetensors"), "https://huggingface.co/a/b/blob/main/split_files/vae/my%20vae%231.safetensors");
  // a file's page as listed is the page the panel knows as that file's (one entry in the download list, whichever page queued it)
  const url = S.hfFileUrl("sample-org/aurora-diffusion", "main", "split_files/text_encoders/sample_te_fp8.safetensors");
  assert.equal(S.hfPage(url).url, url);
  const sha = "ab".repeat(32);
  const files = S.hfModelFiles([
    { type: "file", oid: "1", size: 1519, path: ".gitattributes" }, { type: "file", oid: "2", size: 3172, path: "README.md" },
    { type: "directory", oid: "3", size: 0, path: "vae.safetensors" },
    { type: "file", oid: "4", size: 134, lfs: { oid: sha.toUpperCase(), size: 334643268, pointerSize: 134 }, path: "vae/sdxl_vae.safetensors" },
    { type: "file", oid: "5", size: 2048, path: "tiny.gguf" }, { type: "file", oid: "6", size: 9, lfs: { oid: "not a hash", size: "x" }, path: "odd.ckpt" },
    null, "x", { type: "file", path: 7 }, { type: "file", path: "a/".repeat(250) + "x.safetensors" },
  ]);
  assert.deepEqual(files, [
    { path: "vae/sdxl_vae.safetensors", name: "sdxl_vae.safetensors", size: 334643268, sha },
    { path: "tiny.gguf", name: "tiny.gguf", size: 2048, sha: null },
    { path: "odd.ckpt", name: "odd.ckpt", size: 9, sha: null },
  ]);
  assert.deepEqual(S.hfModelFiles({ error: "Repository not found" }), []);
  const next = "https://huggingface.co/api/models/a/b/tree/main?expand=false&recursive=true&limit=2&cursor=abc%3D";
  assert.equal(S.hfNext(`<${next}>; rel="next"`), next);
  assert.equal(S.hfNext(`<https://huggingface.co/api/models/a/b/tree/main?cursor=1>; rel="prev", <${next}>; rel=next`), next, "the one named next, not the first one");
  assert.equal(S.hfNext(null), null);
  assert.equal(S.hfNext('<https://evil.example/api/models/a/b/tree/main?cursor=1>; rel="next"'), null, "another site isn't followed");
  assert.equal(S.hfNext('<https://huggingface.co/logout>; rel="next"'), null, "nor another part of HuggingFace");
});

test("a model file's ComfyUI folder, guessed from its path and name", () => {
  for (const [path, folder] of [["split_files/text_encoders/x.safetensors", "text_encoders"], ["unet/model.safetensors", "diffusion_models"], ["clip/model.safetensors", "text_encoders"],
    ["sdxl_vae.safetensors", "vae"], ["style_lora_v2.safetensors", "loras"], ["t5xxl_fp8.safetensors", "text_encoders"], ["control_canny.safetensors", "controlnet"],
    ["4x_esrgan.pth", "upscale_models"], ["model-Q4_K_M.gguf", "diffusion_models"], ["aurora_v3.safetensors", "checkpoints"], ["", "checkpoints"]]) {
    assert.equal(S.guessFolder(path), folder, path);
  }
  assert.ok(S.FOLDERS.includes("checkpoints") && S.FOLDERS.includes("vae"));
  assert.ok(S.MODEL_EXT.test("x.SAFETENSORS") && !S.MODEL_EXT.test("x.safetensors.txt"));
});
