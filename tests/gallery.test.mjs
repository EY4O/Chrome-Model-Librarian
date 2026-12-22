import test from "node:test";
import assert from "node:assert/strict";
import { RECIPE_NOTE, booruName, civitaiImage, deviationName, extOf, fileNameFor, fullSize, noteFor, plain, recipeFileName, recipeNote, safeName, saveStatus, siteOf, tweetName } from "../lib/gallery.js";

test("the sites it knows, by their pages' addresses", () => {
  assert.equal(siteOf("https://www.pixiv.net/en/artworks/12345678"), "pixiv");
  assert.equal(siteOf("https://x.com/someone/status/1"), "x");
  assert.equal(siteOf("https://twitter.com/someone/status/1"), "x");
  assert.equal(siteOf("https://danbooru.donmai.us/posts/7654321"), "danbooru");
  assert.equal(siteOf("https://safebooru.donmai.us/posts/7654321"), "danbooru", "Danbooru's safe-mode mirror: the same posts");
  assert.equal(siteOf("https://e926.net/posts/12"), "e621", "and e621's");
  assert.equal(siteOf("https://safebooru.org/index.php?page=post&s=view&id=5"), "safebooru");
  assert.equal(siteOf("https://konachan.net/post/show/1"), "konachan");
  assert.equal(siteOf("https://pawchive.pw/patreon/user/1/post/2"), "pawchive");
  assert.equal(siteOf("https://example.com/a.png"), null);
  assert.equal(siteOf("not an address"), null);
});

test("names Windows takes", () => {
  assert.equal(safeName('a: "b" <c>?.PNG'), "a b c.png");
  assert.equal(safeName("con.jpg"), "picture.jpg", "a name Windows keeps for itself");
  assert.equal(safeName("trailing. .jpg"), "trailing.jpg");
  assert.equal(safeName("x".repeat(300) + ".png").length, 124);
  assert.equal(safeName(".. .. x.png"), "x.png", "Chrome refuses a name starting with a dot");
  assert.equal(safeName("con.foo.png"), "picture.png", "CON.anything is Windows' own");
  assert.equal(safeName("setup.exe"), "setup exe.jpg", "only a picture's or a video's extension: nothing that waits for approval");
  assert.equal(fileNameFor({ src: "https://example.com/a.webp", name: "page.html" }), "page.html.webp", "a name that isn't a picture's gets the picture's extension");
});

test("the full-size picture, not the preview", () => {
  assert.equal(fullSize("https://pbs.twimg.com/media/GAbc123?format=jpg&name=small"), "https://pbs.twimg.com/media/GAbc123?format=jpg&name=orig");
  assert.equal(fullSize("https://pbs.twimg.com/media/GAbc123.png"), "https://pbs.twimg.com/media/GAbc123?name=orig&format=png");
  assert.equal(fullSize("https://img.pawchive.pw/thumbnail/data/33/32/3332.gif"), "https://n2.pawchive.pw/data/33/32/3332.gif");
  assert.equal(fullSize("https://example.com/pic.jpg"), "https://example.com/pic.jpg");
});

test("the names it saves under: ones the Gallery reads who made it from", () => {
  assert.equal(extOf("https://pbs.twimg.com/media/X?format=png&name=orig"), ".png");
  assert.equal(extOf("https://example.com/a/b"), ".jpg");
  assert.equal(fileNameFor({ src: "https://i.pximg.net/img-original/img/2024/01/01/00/00/00/12345678_p0.png", name: "12345678_p0.png" }), "12345678_p0.png");
  assert.equal(fileNameFor({ src: "https://example.com/x?id=3", site: "pawchive", post: "99" }, 2), "pawchive_99_3.jpg");
  assert.equal(fileNameFor({ src: "https://example.com/files/sunset.webp" }), "sunset.webp");
  assert.equal(booruName("0123456789abcdef0123456789abcdef", ".png", "mika art", "hatsune_miku vocaloid"),
    "__hatsune_miku_drawn_by_mika_art__0123456789abcdef0123456789abcdef.png");
  assert.equal(booruName("0123456789abcdef0123456789abcdef", ".png", ""), "0123456789abcdef0123456789abcdef.png");
  assert.equal(tweetName("inkling_jp", "1712345678901234567", "2024-04-05T10:11:12.000Z", 1, ".jpg"), "inkling_jp-1712345678901234567-20240405_101112-img1.jpg");
  assert.equal(deviationName("Sunset-Study", "SomeArtist", "987654321", ".png"), `sunset_study_by_someartist_d${(987654321).toString(36)}.png`);
});

test("the note beside each picture: only what's known", () => {
  const n = noteFor({ src: "https://x/y.png", page: "https://www.pixiv.net/artworks/1", site: "pixiv", post: 1, artist: " Mika ", title: "", tags: ["a", "b", "a", ""] });
  assert.deepEqual(Object.keys(n).sort(), ["artist", "page", "post", "saved", "site", "src", "tags", "v"]);
  assert.equal(n.artist, "Mika");
  assert.equal(n.post, "1");
  assert.deepEqual(n.tags, ["a", "b"]);
  assert.equal(plain("<p>Hello<br>there &amp; you</p>"), "Hello\nthere & you");
});

test("a booru post's characters go in the note", () => {
  const n = noteFor({ src: "https://x/y.png", tags: ["a"], characters: [{ tag: "aurelia_(lighthouse_tales)", name: "Aurelia", series: "Lighthouse Tales", appearance: ["silver hair", ""], outfit: ["white dress"] }, null, "x"] });
  assert.deepEqual(n.characters, [{ tag: "aurelia_(lighthouse_tales)", name: "Aurelia", series: "Lighthouse Tales", appearance: ["silver hair"], outfit: ["white dress"] }]);
  assert.equal(noteFor({ src: "https://x/y.png" }).characters, undefined);
});

test("a CivitAI image's recipe left for the Gallery", () => {
  assert.equal(civitaiImage("https://www.civitai.com/images/123?postId=4"), "https://civitai.com/images/123");
  assert.equal(civitaiImage("https://civitai.red/images/9"), "https://civitai.red/images/9");
  assert.equal(civitaiImage("https://civitai.com/images/12a"), null);
  assert.equal(civitaiImage("https://civitai.com/posts/7"), null, "a post is many images");
  assert.equal(civitaiImage("https://civitai.com.example.org/images/1"), null);
  assert.equal(civitaiImage("http://civitai.com/images/1"), null);
  assert.equal(recipeFileName("https://civitai.com/images/55", 1700000000000), `civitai-55 1700000000000${RECIPE_NOTE}`);
  const n = recipeNote("https://civitai.com/images/5", "https://civitai.com/posts/7");
  assert.equal(n.v, 1);
  assert.equal(n.url, "https://civitai.com/images/5");
  assert.equal(n.page, "https://civitai.com/posts/7");
  assert.equal(recipeNote("https://civitai.com/images/5", "https://example.com/").page, "https://civitai.com/images/5", "only CivitAI's pages");
  assert.equal(recipeNote("https://example.com/images/5"), null);
});

test("how a Save from this page stands: under way, done, and stopped part-way", () => {
  assert.equal(saveStatus(null), "");
  assert.equal(saveStatus({ total: 12, at: 0, saved: 0, failed: 0, done: false }), "Saving 1 of 12…");
  assert.equal(saveStatus({ total: 12, at: 7, saved: 6, failed: 1, done: false }), "Saving 8 of 12…");
  assert.equal(saveStatus({ total: 3, at: 3, saved: 3, failed: 0, done: true }), "Saved 3. They're in the Gallery's New downloads.");
  assert.equal(saveStatus({ total: 1, at: 1, saved: 1, failed: 0, done: true }), "Saved 1. It's in the Gallery's New downloads.");
  assert.equal(saveStatus({ total: 3, at: 3, saved: 2, failed: 1, error: "The site said 403", done: true }),
    "Saved 2; 1 didn't (The site said 403). They're in the Gallery's New downloads.");
  assert.equal(saveStatus({ total: 2, at: 2, saved: 0, failed: 2, error: "The site said 403", done: true }), "Didn't save: The site said 403");
  assert.equal(saveStatus({ total: 2, at: 2, saved: 0, failed: 2, done: true }), "Didn't save: something went wrong");
  // the browser stopped the extension in the middle: not left as "Saving…" for ever
  assert.match(saveStatus({ total: 12, at: 4, saved: 4, failed: 0, done: true, stopped: true }), /^Saved 4 of 12, then the browser stopped the extension: save the rest again\./);
  assert.equal(saveStatus({ total: 12, at: 0, saved: 0, failed: 0, done: true, stopped: true }), "The browser stopped the extension before anything was saved: try again.");
});
