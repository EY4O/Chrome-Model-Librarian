// Saving pictures for Model Librarian Gallery: the names they're saved under, the full-size address of a picture
// shown smaller, and the note saved beside each (<name>.mlg.json: the page, the artist, the title, the tags), which
// the Gallery's New downloads reads. Pure functions, shared by the service worker and the tests.

export const FOLDER = "Model Librarian Gallery";  // inside Downloads: the Gallery offers what's here for filing
export const NOTE = ".mlg.json";
const IMAGE = /\.(png|jpe?g|webp|gif|avif|bmp|tiff?|heic)$/i;
const VIDEO = /\.(mp4|webm|mov|m4v)$/i;

// a name Windows takes (no \ / : * ? " < > |, no trailing dot or space), not too long, keeping its extension
export function safeName(name, fallback = "picture", ext2 = ".jpg") {
  // (Chrome refuses a name with a character nobody sees, a joined emoji's or a soft hyphen, and one with a ~ at either end)
  let s = String(name || "").replace(/\p{Cf}+/gu, "").replace(/[\p{Cc}<>:"/\\|?*]+/gu, " ").replace(/\s+/g, " ").trim();
  const m = s.match(/(\.[A-Za-z0-9]{1,5})$/);
  let ext = m ? m[1].toLowerCase() : "";
  let stem = (m ? s.slice(0, -m[1].length) : s).replace(/^[. ~]+|[. ~]+$/g, "").trim();  // (Chrome refuses a name starting with a dot)
  if (!IMAGE.test(ext) && !VIDEO.test(ext)) { stem = m ? `${stem} ${ext.slice(1)}`.trim() : stem; ext = ext2; }  // only a picture's or a video's
  if (!stem || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem)) stem = fallback;  // (CON.anything is Windows' too)
  return stem.slice(0, 120).replace(/[\ud800-\udbff]$/, "") + ext;  // (not cut in the middle of an emoji)
}

// the extension of a picture from its address (or what it says it is), for a name that has none
export function extOf(url, fallback = ".jpg") {
  try {
    const u = new URL(url);
    const f = u.searchParams.get("format");
    if (f && /^(jpg|jpeg|png|webp|gif)$/i.test(f)) return "." + f.toLowerCase();
    const m = u.pathname.match(/\.([A-Za-z0-9]{2,5})$/);
    if (m && (IMAGE.test("." + m[1]) || VIDEO.test("." + m[1]))) return "." + m[1].toLowerCase();
  } catch {}
  return fallback;
}

// A picture on CivitAI's picture server (https://image.civitai.com/<key>/<the picture>/<how it's cut down>/<name>):
// which picture it is, and the address of the file as it was uploaded. null: not one of those.
const CIVITAI_PICTURE = /^https:\/\/image\.civitai\.com\/([\w-]+)\/([\w-]+)\/(?:[^/?#]+\/)?([^/?#]+)(?:[?#].*)?$/;
export function civitaiPicture(url) {
  const m = String(url || "").match(CIVITAI_PICTURE);
  return m ? { id: m[2].toLowerCase(), original: `https://image.civitai.com/${m[1]}/${m[2]}/original=true/${m[3]}` } : null;
}

// a name with another extension (the kind a file turned out to be, whatever its address said)
export const withExt = (name, ext) => (ext ? String(name).replace(/\.[A-Za-z0-9]{1,5}$/, "") + ext : String(name));

// the picture itself, not the smaller one a page shows: X's original size, CivitAI's file as it was uploaded; others
// are found by the site readers
export function fullSize(url) {
  let u;
  try { u = new URL(url); } catch { return url; }
  const civitai = civitaiPicture(url);
  if (civitai) return civitai.original;
  if (u.hostname === "pbs.twimg.com" && u.pathname.startsWith("/media/")) {
    u.searchParams.set("name", "orig");
    if (!u.searchParams.get("format")) {
      const m = u.pathname.match(/\.(jpg|png|webp)$/i);
      if (m) { u.pathname = u.pathname.slice(0, -m[0].length); u.searchParams.set("format", m[1].toLowerCase()); }
    }
    return u.toString();
  }
  if (u.hostname === "img.pawchive.pw" && u.pathname.startsWith("/thumbnail/data/")) {  // a thumbnail: the file (on n2, the node most are on)
    return `https://n2.pawchive.pw${u.pathname.replace(/^\/thumbnail/, "")}`;
  }
  return url;
}

// the name a picture is saved under: the site's own kind of name where the Gallery reads one (12345_p0.png, ..._by_artist_d1a2b3c,
// __..._drawn_by_artist__md5, artist-id-date-img1), else the post and a number, else the picture's own name
export function fileNameFor(item, index = 0) {
  // (the extension a reader gives is taken only if it is a picture's or a video's, and nothing but an extension)
  const said = typeof item.ext === "string" && /^\.[A-Za-z0-9]{2,5}$/.test(item.ext) && (IMAGE.test(item.ext) || VIDEO.test(item.ext)) ? item.ext.toLowerCase() : ".jpg";
  const ext = extOf(item.src, said);
  if (item.name) return safeName(IMAGE.test(item.name) || VIDEO.test(item.name) ? item.name : item.name + ext, "picture", ext);
  let fromUrl = "";
  try { fromUrl = decodeURIComponent(new URL(item.src).pathname.split("/").pop() || ""); } catch {}
  if (item.post) return safeName(`${item.site || "post"}_${item.post}${index ? `_${index + 1}` : ""}${ext}`);
  return safeName(IMAGE.test(fromUrl) || VIDEO.test(fromUrl) ? fromUrl : (fromUrl || "picture") + ext);
}

// the note saved beside a picture (only what's known). characters: a booru post's, each as + Character would file it
// ({tag, name, series, appearance, outfit}), for the Gallery to offer in New downloads
export function noteFor(item) {
  const text = (v, n) => (v == null ? undefined : String(v).trim().slice(0, n) || undefined);
  const tags = Array.isArray(item.tags) ? [...new Set(item.tags.map((t) => String(t).trim()).filter(Boolean))].slice(0, 64) : undefined;
  const list = (v) => (Array.isArray(v) ? v.map((t) => String(t).trim()).filter(Boolean).slice(0, 64) : []);
  const characters = Array.isArray(item.characters) ? item.characters.filter((c) => c && typeof c === "object" && c.tag).slice(0, 12)
    .map((c) => ({ tag: text(c.tag, 200), name: text(c.name, 100), series: text(c.series, 100), appearance: list(c.appearance), outfit: list(c.outfit) })) : [];
  const out = { v: 1, page: text(item.page, 2000), src: text(item.src, 2000), site: text(item.site, 40), post: text(item.post, 80),
    artist: text(item.artist, 100), artist_url: text(item.artist_url, 2000), title: text(item.title, 300), description: text(item.description, 3000),
    tags: tags && tags.length ? tags : undefined, characters: characters.length ? characters : undefined, saved: new Date().toISOString() };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

// How a "Save from this page" stands, for the popup (which may have been closed and opened again meanwhile) and for the
// notification when it ends with no popup there. g: {total, at, saved, failed, bare, error, done, stopped} (at: the one
// being saved, from 0; failed: how many didn't save; bare: how many were saved without their note; error: why the first
// of the failed didn't; stopped: the browser stopped the extension part-way).
export function saveStatus(g) {
  if (!g || !g.total) return "";
  if (!g.done) return `Saving ${Math.min((g.at || 0) + 1, g.total)} of ${g.total}…`;
  const saved = g.saved || 0, failed = g.failed || 0;
  const where = saved === 1 ? "It's in the Gallery's New downloads." : "They're in the Gallery's New downloads.";
  if (g.stopped) {
    return saved ? `Saved ${saved} of ${g.total}, then the browser stopped the extension: save the rest again. ${where}`
      : "The browser stopped the extension before anything was saved: try again.";
  }
  if (!saved) return `Didn't save: ${g.error || "something went wrong"}`;
  // (bare: saved, but the note beside the picture couldn't be written, so the Gallery won't know its artist or tags)
  const bare = g.bare ? `; ${g.bare === saved ? (saved === 1 ? "it has" : "they have") : `${g.bare} ${g.bare === 1 ? "has" : "have"}`} no artist or tags (the note couldn't be written)` : "";
  return `Saved ${saved}${failed ? `; ${failed} didn't (${g.error || "something went wrong"})` : ""}${bare}. ${where}`;
}

// A CivitAI image's recipe left for the Gallery when ComfyUI isn't running (<name>.mlrecipe.json in FOLDER): the
// Gallery reads the image from CivitAI and saves its recipe into Model Librarian's Recipes, then removes the file.
export const RECIPE_NOTE = ".mlrecipe.json";
const CIVITAI_IMAGE = /^https:\/\/(?:www\.)?(civitai\.(?:com|green|red))\/images\/(\d+)(?:[/?#]|$)/i;

// https://civitai.com/images/<id> for a CivitAI image's page (any of its sites), or null
export function civitaiImage(url) {
  const m = String(url || "").match(CIVITAI_IMAGE);
  return m ? `https://${m[1].toLowerCase()}/images/${m[2]}` : null;
}

// A CivitAI image as its API gives it ({id, url, username, type, …}), as a picture to save: the file as it was
// uploaded, the image's page, its number, and who posted it. null when the API names no picture of CivitAI's for it.
export function civitaiItem(item, page) {
  const pic = civitaiPicture(item && item.url), where = civitaiImage(page);
  if (!pic || !where || !/^\d+$/.test(String(item.id ?? ""))) return null;
  const user = typeof item.username === "string" && /^[^\s\/\\?#]{1,60}$/.test(item.username) ? item.username : "";
  return { src: pic.original, page: where, site: "civitai", post: String(item.id), artist: user || undefined,
    artist_url: user ? `${where.split("/images/")[0]}/user/${encodeURIComponent(user)}` : undefined, video: item.type === "video" };
}

export function recipeFileName(url, now = Date.now()) {
  const id = (civitaiImage(url) || "").split("/").pop() || "image";
  return `civitai-${id} ${now}${RECIPE_NOTE}`;
}

export function recipeNote(url, page) {
  const image = civitaiImage(url);
  const from = /^https:\/\/(?:www\.)?civitai\.(?:com|green|red)\//i.test(String(page || "")) ? String(page).slice(0, 2000) : image;  // (a post's page, say)
  return image ? { v: 1, url: image, page: from, saved: new Date().toISOString() } : null;
}
