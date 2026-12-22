// lib/sites.js: the picture sites, each turned on by itself.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { POSTS, SITES, grantedOf, originsOf, scriptChanges, scriptsOf, siteAt } from "../lib/sites.js";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const site = (key) => SITES.find((s) => s.key === key);
const host = (p) => p.split("/")[2];
// (does this pattern let the extension into that address?)
const covers = (p, h) => (host(p).startsWith("*.") ? h === host(p).slice(2) || h.endsWith(host(p).slice(1)) : h === host(p));

test("installing asks for none of the picture sites, and each can be asked for later", () => {
  const installed = [...manifest.host_permissions, ...manifest.content_scripts.flatMap((cs) => cs.matches)];
  for (const s of SITES) for (const p of [...originsOf(s), ...s.on]) {
    assert.ok(!installed.some((i) => covers(i, host(p).replace(/^\*\./, ""))), `${p} isn't in the install permissions`);
    assert.match(p, /^https:\/\/[^/]+\/\*$/, "a whole host, https only");
  }
  assert.ok(manifest.optional_host_permissions.includes("https://*/*"), "what a site is asked for with");
  assert.deepEqual(manifest.host_permissions.map(host), ["127.0.0.1", "localhost", "civitai.com", "civitai.green", "civitai.red"]);
});

test("what a site is asked for lets its scripts run on all its pages", () => {
  for (const s of SITES) for (const sc of scriptsOf(s)) for (const m of sc.matches) assert.ok(originsOf(s).some((o) => covers(o, host(m))), `${s.key}: ${m}`);
  assert.equal(new Set(SITES.flatMap(scriptsOf).map((sc) => sc.id)).size, SITES.flatMap(scriptsOf).length, "each script's id is its own");
  assert.deepEqual(POSTS.map(host).sort(), ["danbooru.donmai.us", "e621.net", "e926.net", "gelbooru.com", "safebooru.donmai.us", "safebooru.org"]);
  // (the icon their buttons show can be read by the pages they are on)
  const icon = new Set(manifest.web_accessible_resources[0].matches);
  for (const s of SITES) for (const p of s.on) assert.ok(icon.has(p), p);
});

test("the site a page is on", () => {
  assert.equal(siteAt("https://www.pixiv.net/en/artworks/1").key, "pixiv");
  assert.equal(siteAt("https://mobile.twitter.com/a/status/1").key, "x");
  assert.equal(siteAt("https://safebooru.donmai.us/posts/1").key, "danbooru");
  assert.equal(siteAt("https://e926.net./posts/1").key, "e621");
  for (const no of ["http://x.com/", "https://x.com.example.org/", "https://example.org/?https://x.com/", "https://i.pximg.net/a.png", "about:blank", "", null, undefined]) assert.equal(siteAt(no), null, String(no));
});

test("the scripts registered are made to match the sites that are on", () => {
  assert.deepEqual(scriptChanges([], []), { remove: [], add: [] });
  const both = scriptChanges(["x", "danbooru"], []);
  assert.deepEqual(both.add.map((s) => s.id), ["save-x", "save-danbooru", "characters-danbooru"]);
  assert.deepEqual(both.add[0].js, ["content/shared.js", "content/gallery.js"]);
  assert.deepEqual(scriptChanges(["x", "danbooru"], both.add), { remove: [], add: [] }, "nothing to do twice");
  // (as Chrome gives them back: with more fields, the lists in its own order)
  const back = both.add.map((s) => ({ ...s, allFrames: false, world: "ISOLATED", matches: [...s.matches].reverse() }));
  assert.deepEqual(scriptChanges(["x", "danbooru"], back), { remove: [], add: [] });
  assert.deepEqual(scriptChanges(["x"], back), { remove: ["save-danbooru", "characters-danbooru"], add: [] });
  assert.deepEqual(scriptChanges(["gone"], back).add, []);
  // one an older version registered differently is made anew
  const old = [{ ...both.add[0], js: ["content/gallery.js"] }];
  const { remove, add } = scriptChanges(["x"], old);
  assert.deepEqual([remove, add.map((s) => s.id)], [["save-x"], ["save-x"]]);
});

test("turning a site off gives back all of it, and nothing of another's", () => {
  // what an update from 0.10.0 leaves granted (measured in Edge): the sites it had from the start, by its own patterns
  const left = ["http://127.0.0.1/*", "http://localhost/*", "https://*.donmai.us/*", "https://*.gelbooru.com/*", "https://civarchive.com/*", "https://civitai.com/*", "https://danbooru.donmai.us/*",
    "https://e621.net/*", "https://e926.net/*", "https://gelbooru.com/*", "https://huggingface.co/*", "https://i.pximg.net/*", "https://konachan.com/*", "https://konachan.net/*", "https://mobile.twitter.com/*",
    "https://pawchive.pw/*", "https://safebooru.org/*", "https://static1.e621.net/*", "https://static1.e926.net/*", "https://twitter.com/*", "https://www.deviantart.com/*", "https://www.pixiv.net/*", "https://x.com/*", "https://yande.re/*"];
  assert.deepEqual(grantedOf(site("danbooru"), left), ["https://*.donmai.us/*", "https://danbooru.donmai.us/*"]);
  assert.deepEqual(grantedOf(site("gelbooru"), left), ["https://*.gelbooru.com/*", "https://gelbooru.com/*"]);
  assert.deepEqual(grantedOf(site("pixiv"), left), ["https://i.pximg.net/*", "https://www.pixiv.net/*"]);
  const all = SITES.flatMap((s) => grantedOf(s, left));
  assert.equal(new Set(all).size, all.length, "no address is two sites'");
  assert.deepEqual(left.filter((p) => !all.includes(p)).map(host), ["127.0.0.1", "localhost", "civarchive.com", "civitai.com", "huggingface.co"]);
  // each site is on after that update: what it is asked for is all there
  for (const s of SITES) for (const o of originsOf(s)) assert.ok(left.includes(o), `${s.key}: ${o}`);
  assert.deepEqual(grantedOf(site("x"), ["https://*/*", "https://notx.com/*", "https://x.com.example.org/*"]), []);
  assert.deepEqual(grantedOf(site("x"), undefined), []);
});
