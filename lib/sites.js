// The picture sites and boorus, each turned on by itself from the popup: the extension has no access to any of them
// when it is installed. Turning one on asks Chrome for that site's addresses (optional host permissions); what is on
// is what Chrome says the extension may read, kept nowhere else, so a site turned off in Chrome's own settings is off
// here too. The scripts that show the Save and + Character buttons are registered for the sites that are on
// (background.js, syncSites). No chrome.* here.
//
// on: the pages its buttons are on. origins: what Chrome is asked for (the pages, and the servers its files are read
// from; the same as `on` when left out). posts: the pages with + Character. needed: even a single save, by the
// right-click menu or the popup, needs the site turned on (elsewhere those two work on a site that is off).
export const SITES = [
  { key: "pixiv", name: "Pixiv", on: ["https://www.pixiv.net/*"], origins: ["https://www.pixiv.net/*", "https://i.pximg.net/*"],
    needed: "Pixiv gives its files only to its own pages, so turn Pixiv on in the extension's popup to save from it." },
  { key: "x", name: "X", on: ["https://x.com/*", "https://twitter.com/*", "https://mobile.twitter.com/*"] },
  { key: "deviantart", name: "DeviantArt", on: ["https://www.deviantart.com/*"] },
  { key: "danbooru", name: "Danbooru", on: ["https://danbooru.donmai.us/*", "https://safebooru.donmai.us/*"], origins: ["https://*.donmai.us/*"],
    posts: ["https://danbooru.donmai.us/posts/*", "https://safebooru.donmai.us/posts/*"] },
  { key: "gelbooru", name: "Gelbooru", on: ["https://gelbooru.com/*"], origins: ["https://*.gelbooru.com/*"], posts: ["https://gelbooru.com/index.php*"] },
  { key: "safebooru", name: "Safebooru", on: ["https://safebooru.org/*"], posts: ["https://safebooru.org/index.php*"] },
  { key: "e621", name: "e621", on: ["https://e621.net/*", "https://e926.net/*"],
    origins: ["https://e621.net/*", "https://e926.net/*", "https://static1.e621.net/*", "https://static1.e926.net/*"], posts: ["https://e621.net/posts/*", "https://e926.net/posts/*"] },
  { key: "yandere", name: "yande.re", on: ["https://yande.re/*"] },
  { key: "konachan", name: "Konachan", on: ["https://konachan.com/*", "https://konachan.net/*"] },
  { key: "pawchive", name: "Pawchive", on: ["https://pawchive.pw/*"] },
];

export const originsOf = (site) => site.origins || site.on;
export const POSTS = SITES.flatMap((s) => s.posts || []);

const hostOf = (pattern) => (String(pattern).match(/^[^:]+:\/\/([^/:]+)/) || [])[1] || "";

// the site a page is on, by its address; null: none of these
export function siteAt(url) {
  let u;
  try { u = new URL(String(url)); } catch { return null; }
  const host = u.hostname.replace(/\.$/, "");
  return u.protocol === "https:" ? SITES.find((s) => s.on.some((p) => hostOf(p) === host)) || null : null;
}

// Everything Chrome has granted (permissions.getAll().origins) that is this site's, to give back when it is turned off.
// An update from a version that had the sites from the start leaves them granted, some by other patterns than asked now.
export function grantedOf(site, granted) {
  const hosts = [...new Set([...originsOf(site), ...site.on].map((p) => hostOf(p).replace(/^\*\./, "")))];
  return (Array.isArray(granted) ? granted : []).filter((p) => { const h = hostOf(p).replace(/^\*\./, ""); return hosts.some((x) => h === x || h.endsWith(`.${x}`)); });
}

// a site's scripts, as chrome.scripting registers them (and as a manifest lists them: lib/asks.js reads both alike)
export function scriptsOf(site) {
  const script = (id, matches, js) => ({ id: `${id}-${site.key}`, matches, js, runAt: "document_idle", persistAcrossSessions: true });
  return [script("save", site.on, ["content/shared.js", "content/gallery.js"]), ...(site.posts ? [script("characters", site.posts, ["content/booru.js"])] : [])];
}

// What to change for the sites that are on (their keys), given the scripts registered now: {remove: [id], add: [script]}
export function scriptChanges(on, registered) {
  const same = (a, b) => ["matches", "js"].every((k) => JSON.stringify([...(a[k] || [])].sort()) === JSON.stringify([...(b[k] || [])].sort()));
  const want = SITES.filter((s) => on.includes(s.key)).flatMap(scriptsOf), have = Array.isArray(registered) ? registered : [];
  return { remove: have.filter((h) => !want.some((w) => w.id === h.id && same(w, h))).map((h) => h.id),
    add: want.filter((w) => !have.some((h) => h.id === w.id && same(w, h))) };
}
