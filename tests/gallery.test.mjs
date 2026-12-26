import test from "node:test";
import assert from "node:assert/strict";
import { RECIPE_NOTE, civitaiImage, civitaiItem, civitaiPicture, extOf, fileNameFor, fullSize, noteFor, recipeFileName, recipeNote, safeName, saveStatus, withExt } from "../lib/gallery.js";

test("names Windows takes", () => {
  assert.equal(safeName('a: "b" <c>?.PNG'), "a b c.png");
  assert.equal(safeName("con.jpg"), "picture.jpg", "a name Windows keeps for itself");
  assert.equal(safeName("trailing. .jpg"), "trailing.jpg");
  assert.equal(safeName("x".repeat(300) + ".png").length, 124);
  assert.equal(safeName(".. .. x.png"), "x.png", "Chrome refuses a name starting with a dot");
  assert.equal(safeName("~study~.png"), "study.png", "nor one with a ~ at an end");
  assert.equal(safeName("co\u00adop \u{1f469}\u200d\u{1f3a8}\u007f!.png"), "coop \u{1f469}\u{1f3a8} !.png", "nor one with a character nobody sees");
  assert.equal(safeName(`${"x".repeat(119)}\u{1f3a8}.png`), `${"x".repeat(119)}.png`, "an emoji isn't cut in two");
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
  // the extension a reader gives: a picture's or a video's, else .jpg (never a program's, whatever a page says)
  assert.equal(fileNameFor({ src: "https://example.com/x?id=3", site: "pawchive", post: "99", ext: ".PNG" }), "pawchive_99.png");
  assert.equal(fileNameFor({ src: "https://example.com/x?id=3", site: "pawchive", post: "99", ext: ".webm" }), "pawchive_99.webm");
  for (const ext of [".exe", ".lnk", ".png.exe", "/../x.png", ".p g", 7, null]) {
    assert.equal(fileNameFor({ src: "https://example.com/x?id=3", site: "pawchive", post: "99", ext }), "pawchive_99.jpg", String(ext));
  }
  assert.equal(fileNameFor({ src: "https://example.com/x?id=3", name: "run_me", ext: ".bat" }), "run_me.jpg");
});

test("the note beside each picture: only what's known", () => {
  const n = noteFor({ src: "https://x/y.png", page: "https://www.pixiv.net/artworks/1", site: "pixiv", post: 1, artist: " Mika ", title: "", tags: ["a", "b", "a", ""] });
  assert.deepEqual(Object.keys(n).sort(), ["artist", "page", "post", "saved", "site", "src", "tags", "v"]);
  assert.equal(n.artist, "Mika");
  assert.equal(n.post, "1");
  assert.deepEqual(n.tags, ["a", "b"]);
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
  // saved, but the note beside it couldn't be written: saved all the same, and said
  assert.equal(saveStatus({ total: 1, at: 1, saved: 1, failed: 0, bare: 1, done: true }),
    "Saved 1; it has no artist or tags (the note couldn't be written). It's in the Gallery's New downloads.");
  assert.equal(saveStatus({ total: 3, at: 3, saved: 3, failed: 0, bare: 3, done: true }),
    "Saved 3; they have no artist or tags (the note couldn't be written). They're in the Gallery's New downloads.");
  assert.equal(saveStatus({ total: 4, at: 4, saved: 3, failed: 1, bare: 1, error: "The site said 403", done: true }),
    "Saved 3; 1 didn't (The site said 403); 1 has no artist or tags (the note couldn't be written). They're in the Gallery's New downloads.");
  // the browser stopped the extension in the middle: not left as "Saving…" for ever
  assert.match(saveStatus({ total: 12, at: 4, saved: 4, failed: 0, done: true, stopped: true }), /^Saved 4 of 12, then the browser stopped the extension: save the rest again\./);
  assert.equal(saveStatus({ total: 12, at: 0, saved: 0, failed: 0, done: true, stopped: true }), "The browser stopped the extension before anything was saved: try again.");
});

test("a CivitAI picture: the file as it was uploaded, whichever size the page shows", () => {
  const KEY = "xG1nkqKTMzGDvpLrqFT7WA", ID = "db5208dd-da08-40c7-8ed4-bd67508740ac";
  const original = `https://image.civitai.com/${KEY}/${ID}/original=true/${ID}.jpeg`;
  for (const cut of ["width=450", "anim=false,width=450,optimized=true", "original=true,quality=90", "original=true"]) {
    assert.deepEqual(civitaiPicture(`https://image.civitai.com/${KEY}/${ID}/${cut}/${ID}.jpeg`), { id: ID, original }, cut);
    assert.equal(fullSize(`https://image.civitai.com/${KEY}/${ID}/${cut}/${ID}.jpeg?x=1`), original);
  }
  assert.deepEqual(civitaiPicture(`https://image.civitai.com/${KEY}/${ID.toUpperCase()}/${ID}.jpeg`), { id: ID, original: `https://image.civitai.com/${KEY}/${ID.toUpperCase()}/original=true/${ID}.jpeg` },
    "with no size in it; which picture it is doesn't depend on the case");
  for (const not of ["https://image.civitai.com/", `https://image.civitai.com/${KEY}/${ID}`, `http://image.civitai.com/${KEY}/${ID}/width=450/a.jpeg`, `https://image.civitai.com.evil.example/${KEY}/${ID}/width=450/a.jpeg`,
    `https://evil.example/image.civitai.com/${KEY}/${ID}/width=450/a.jpeg`, `https://image.civitai.com/${KEY}/${ID}/a/b/c.jpeg`, `https://civitai.com/images/5`, "", null]) {
    assert.equal(civitaiPicture(not), null, String(not));
  }
  assert.equal(fullSize("https://civitai.com/images/5"), "https://civitai.com/images/5");
  // the name follows what the file turned out to be (CivitAI's addresses say .jpeg for every one)
  assert.equal(withExt("civitai_5.jpg", ".png"), "civitai_5.png");
  assert.equal(withExt("a.b.jpeg", ".webp"), "a.b.webp");
  assert.equal(withExt("civitai_5.jpg", ""), "civitai_5.jpg");
  assert.equal(withExt("picture", ".png"), "picture.png");
});

test("a CivitAI image as a picture to save: its file, its page, its number, who posted it", () => {
  const url = "https://image.civitai.com/key/abc-1/width=832/abc-1.jpeg";
  const it = civitaiItem({ id: 2001, url, username: "lantern_maker", type: "image", meta: { prompt: "x" } }, "https://civitai.red/images/2001?from=feed");
  assert.deepEqual(it, { src: "https://image.civitai.com/key/abc-1/original=true/abc-1.jpeg", page: "https://civitai.red/images/2001", site: "civitai", post: "2001",
    artist: "lantern_maker", artist_url: "https://civitai.red/user/lantern_maker", video: false });
  assert.equal(fileNameFor(it), "civitai_2001.jpeg", "named by the site and the image's number (the extension then follows the file)");
  const note = noteFor(it);
  assert.deepEqual([note.site, note.post, note.artist, note.artist_url, note.page, note.video], ["civitai", "2001", "lantern_maker", "https://civitai.red/user/lantern_maker", "https://civitai.red/images/2001", undefined]);
  assert.equal(noteFor({ ...it, parameters: "a prompt" }).parameters, undefined, "(the generation data goes into the file, not the note)");
  assert.equal(civitaiItem({ id: 7, url, type: "video" }, "https://civitai.com/images/7").video, true);
  // a name that isn't one, or no name: no artist, and no address made from it
  for (const username of [undefined, null, 7, "", "a b", "a/b", "x".repeat(61), "a?b"]) {
    const x = civitaiItem({ id: 1, url, username }, "https://civitai.com/images/1");
    assert.deepEqual([x.artist, x.artist_url], [undefined, undefined], String(username));
  }
  assert.equal(civitaiItem({ id: 1, url, username: "名前" }, "https://civitai.com/images/1").artist_url, "https://civitai.com/user/%E5%90%8D%E5%89%8D");
  // not a picture of CivitAI's, not an image's page, no number: nothing to save
  for (const [item, page] of [[{ id: 1, url: "https://evil.example/x.png" }, "https://civitai.com/images/1"], [{ id: 1, url }, "https://civitai.com/models/1"],
    [{ id: 1, url }, "https://evil.example/images/1"], [{ id: "1/2", url }, "https://civitai.com/images/1"], [{ url }, "https://civitai.com/images/1"], [null, "https://civitai.com/images/1"]]) {
    assert.equal(civitaiItem(item, page), null, JSON.stringify(item));
  }
});
