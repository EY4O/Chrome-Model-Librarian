import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ASKS, askTable, collectItems, httpsOnly, laterEntry, queueable, shaList } from "../lib/asks.js";
import { SITES, scriptsOf } from "../lib/sites.js";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const scripts = [...manifest.content_scripts, ...SITES.flatMap(scriptsOf)];  // (as the service worker has them)
const mayAsk = askTable(scripts);
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("a script in a page asks only for what its own panel there does", () => {
  assert.equal(mayAsk("https://civitai.com/models/1", "enqueue"), true);
  assert.equal(mayAsk("https://civitai.red/collections/9", "getModels"), true);
  assert.equal(mayAsk("https://huggingface.co/a/b/blob/main/x.safetensors", "urlPlan"), true);
  assert.equal(mayAsk("https://civarchive.com/models/1", "civarchive"), true);
  assert.equal(mayAsk("https://danbooru.donmai.us/posts/1", "gallerySave"), true);
  assert.equal(mayAsk("https://danbooru.donmai.us/posts/1", "charSave"), true);
  // a picture site can't queue a model download, and a model site can't save pictures or characters
  assert.equal(mayAsk("https://danbooru.donmai.us/posts/1", "enqueue"), false);
  assert.equal(mayAsk("https://www.pixiv.net/artworks/1", "getModels"), false);
  assert.equal(mayAsk("https://huggingface.co/a/b/blob/main/x.safetensors", "gallerySave"), false);
  assert.equal(mayAsk("https://huggingface.co/a/b/blob/main/x.safetensors", "getUpdate"), false);
  assert.equal(mayAsk("https://www.pixiv.net/artworks/1", "charSave"), false, "Pixiv posts have no characters to read");
  // the popup's own: never a page's
  for (const type of ["settings", "clear", "remove", "scan", "galleryPage", "cancel", "state", "pump", "siteOn", "siteOff", "waitsForget"]) {
    for (const url of ["https://civitai.com/models/1", "https://huggingface.co/a/b/blob/main/x.safetensors", "https://danbooru.donmai.us/posts/1"]) {
      assert.equal(mayAsk(url, type), false, `${type} from ${url}`);
    }
  }
  // by the site, whatever the page there (a site that changes its address without loading a new page is still that site)
  assert.equal(mayAsk("https://e621.net/posts?tags=fox", "charDraft"), true);
  assert.equal(mayAsk("https://gelbooru.com/index.php?page=post&s=view&id=5", "charSave"), true);
  assert.equal(mayAsk("https://www.civarchive.com/sha256/abc", "civarchive"), true);
  assert.equal(mayAsk("http://civitai.com/models/1", "enqueue"), false, "not over http");
  assert.equal(mayAsk("https://civitai.com./models/1", "enqueue"), true, "civitai.com. is civitai.com (the browser puts the script there too)");
  // not a page the extension has a script on, an address that only looks like one, or no message at all
  assert.equal(mayAsk("https://example.com/", "enqueue"), false);
  assert.equal(mayAsk("https://civitai.com.example.com/models/1", "enqueue"), false);
  assert.equal(mayAsk("https://example.com/?https://civitai.com/models/1", "enqueue"), false);
  assert.equal(mayAsk("https://evilcivitai.com/models/1", "enqueue"), false);
  assert.equal(mayAsk("https://civitai.com@example.com/models/1", "enqueue"), false);
  // a pattern with a wildcard host or scheme, as a manifest may have
  const wild = askTable([{ matches: ["*://*.example.org/*"], js: ["content/gallery.js"] }]);
  assert.equal(wild("https://a.b.example.org/x", "gallerySave"), true);
  assert.equal(wild("http://example.org:8080/x", "gallerySave"), true);
  assert.equal(wild("https://badexample.org/x", "gallerySave"), false);
  assert.equal(wild("ftp://example.org/x", "gallerySave"), false);
  assert.equal(wild("https://evil.com/?.example.org/", "gallerySave"), false);
  assert.equal(wild("https://evil.com?.example.org/", "gallerySave"), false);
  assert.equal(wild("https://example.org.evil.com/x", "gallerySave"), false);
  assert.equal(mayAsk("https://civitai.com/models/1", undefined), false);
  assert.equal(mayAsk(undefined, "enqueue"), false);
});

test("the table is what the scripts send: every message of a script is listed, and nothing it doesn't send", () => {
  for (const [file, asks] of Object.entries(ASKS)) {
    const sent = new Set([...src(file).matchAll(/\btype: "([A-Za-z]+)"/g)].map((m) => m[1]).filter((t) => !["checkbox", "radio"].includes(t)));  // (those: inputs)
    assert.deepEqual([...sent].sort(), [...asks].sort(), file);
    assert.ok(scripts.some((cs) => cs.js.includes(file)), `${file} is put on a site`);
  }
  // and every one of them is a message the service worker answers
  const answered = new Set([...src("background.js").matchAll(/case "([A-Za-z]+)":/g)].map((m) => m[1]));
  for (const type of Object.values(ASKS).flat()) assert.ok(answered.has(type), type);
});

test("what can be put in the download list", () => {
  assert.equal(queueable({ versionId: 11, fileId: 101 }), null);
  assert.equal(queueable({ versionId: "11" }), null);
  assert.equal(queueable({ kind: "url", url: "https://huggingface.co/a/b/blob/main/x.safetensors", folder: "loras" }), null);
  assert.equal(queueable({ kind: "plan", download: { url: "https://example.com/x.safetensors", folder: "loras", rel: "x.safetensors" } }), null);
  assert.equal(queueable({ kind: "companion", name: "t5xxl_fp8", folder: "text_encoders" }), null);
  assert.match(queueable({ kind: "url", url: "https://example.com/x.safetensors", folder: "loras" }), /huggingface/);
  assert.match(queueable({ kind: "url", url: "https://huggingface.co.example.com/a/b/x", folder: "loras" }), /huggingface/);
  assert.match(queueable({ kind: "url", url: "http://huggingface.co/a/b/blob/main/x.safetensors", folder: "loras" }), /huggingface/);
  assert.match(queueable({ kind: "plan", download: { url: "http://example.com/x" } }), /https/);
  assert.match(queueable({ kind: "plan", download: { url: "file:///C:/x" } }), /https/);
  for (const bad of [null, "x", {}, { versionId: "1/../2" }, { versionId: 1, fileId: "a" }, { kind: "other", versionId: 1 }, { kind: "companion" }]) {
    assert.equal(queueable(bad), "Nothing to queue", JSON.stringify(bad));
  }
});

test("what a page's script hands over is kept only as far as it's used", () => {
  // an address shown as a link in the popup: an https one, or none
  assert.equal(httpsOnly("https://civitai.com/models/1?modelVersionId=2"), "https://civitai.com/models/1?modelVersionId=2");
  for (const bad of ["javascript:alert(1)", "http://civitai.com/models/1", "file:///C:/x", "chrome://settings", "https://a b", "", null, 7, { url: "https://x" }]) {
    assert.equal(httpsOnly(bad), "", String(bad));
  }
  assert.equal(httpsOnly("https://example.com/" + "a".repeat(600)).length, 500);
  // a model saved for later: its number, name, type and page, and nothing else
  assert.deepEqual(laterEntry({ modelId: 12, name: "Aurora", type: "Checkpoint", url: "https://civitai.com/models/12", extra: "x", added: 1 }),
    { modelId: 12, name: "Aurora", type: "Checkpoint", url: "https://civitai.com/models/12" });
  assert.deepEqual(laterEntry({ modelId: "12", name: "A".repeat(300), url: "javascript:alert(1)" }), { modelId: 12, name: "A".repeat(200), type: "", url: "" });
  for (const bad of [null, {}, { modelId: "1/2" }, { modelId: -1 }, { name: "x" }]) assert.equal(laterEntry(bad), null, JSON.stringify(bad));
  // a collection's models: numbers only
  assert.deepEqual(collectItems([{ id: 1 }, { id: "22", versionId: "5" }, { id: "3/../4" }, { id: "x" }, null, { id: 6, versionId: "v" }]),
    [{ id: "1", versionId: null }, { id: "22", versionId: 5 }, { id: "6", versionId: null }]);
  assert.deepEqual(collectItems("nope"), []);
  // SHA256s asked of Model Librarian: 64 hex digits each, once each, 200 at most
  const sha = "ab".repeat(32);
  assert.deepEqual(shaList([sha.toUpperCase(), sha, "abc", 7, null, "g".repeat(64), `${sha}0`]), [sha]);
  assert.equal(shaList(Array.from({ length: 300 }, (_, i) => i.toString(16).padStart(64, "0"))).length, 200);
  assert.deepEqual(shaList("nope"), []);
  assert.equal(collectItems(Array.from({ length: 300 }, (_, i) => ({ id: i + 1 }))).length, 200);
});
