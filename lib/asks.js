// Who may ask the service worker what. The popup (the extension's own page) may ask anything. A script of the
// extension inside a web page asks only for what its own panel there does: a message from a script in a page is taken
// as coming from that page, because a page that breaks out of its sandbox can send what that script can. So a picture
// site can't queue a model download, and a model site can't save pictures or characters (CivitAI's panel saves one
// thing: a CivitAI image, by its own page's address). No chrome.* here.

// each content script, and the messages its panel sends
export const ASKS = {
  "content/civitai.js": ["look", "model", "companions", "recipe", "saveRecipe", "openRecipe", "galleryRecipe", "galleryImage", "promptoStatus", "prompto", "badges", "getModels", "getUpdate",
    "saveForLater", "enqueue", "retry", "schedule", "withNeeds", "charList", "charLink"],
  "content/sites.js": ["look", "urlPlan", "hfHave", "civarchive", "enqueue", "retry"],
  "content/gallery.js": ["gallerySave"],
  "content/booru.js": ["charDraft", "charSave"],
};

// (the manifest's content_scripts, with lib/sites.js's for the picture sites) -> (url, type): may the extension's script
// in the page at url send this message? Each script may send its own messages from the sites it is put on (whatever the page there: a site that
// changes its address without loading a new page is still that site), and from nowhere else.
export function askTable(contentScripts, asks = ASKS) {
  const site = (p) => {  // a match pattern's scheme and host
    const m = String(p).match(/^(\*|https?):\/\/(\*\.)?([^/*:]+)\//);
    return m ? { scheme: m[1], sub: !!m[2], host: m[3].toLowerCase() } : null;
  };
  const on = (s, u) => {
    const name = u.hostname.replace(/\.$/, "");  // (civitai.com. is civitai.com, to the browser's own matching too)
    return (s.scheme === "*" ? /^https?:$/.test(u.protocol) : u.protocol === `${s.scheme}:`) && (name === s.host || (s.sub && name.endsWith(`.${s.host}`)));
  };
  const rows = contentScripts.map((cs) => ({ on: cs.matches.map(site).filter(Boolean), asks: new Set(cs.js.flatMap((f) => asks[f] || [])) }));
  return (url, type) => {
    let u;
    try { u = new URL(String(url)); } catch { return false; }
    return rows.some((r) => r.asks.has(type) && r.on.some((s) => on(s, u)));
  };
}

// What can be put in the download list: null, or why not. A HuggingFace file by its address there, a download Model
// Librarian planned (https only), a companion by its name, or a CivitAI version by its number.
export function queueable(item) {
  if (!item || typeof item !== "object") return "Nothing to queue";
  if (item.kind === "url") return /^https:\/\/huggingface\.co\/[^/]+\/[^/]+\//.test(String(item.url || "")) && typeof item.folder === "string" ? null : "Only a file on huggingface.co";
  if (item.kind === "plan") return /^https:\/\//.test(String((item.download || {}).url || "")) ? null : "Only https:// downloads";
  if (item.kind === "companion") return typeof item.name === "string" && item.name ? null : "Nothing to queue";
  if (item.kind == null) return /^\d+$/.test(String(item.versionId ?? "")) && (item.fileId == null || /^\d+$/.test(String(item.fileId))) ? null : "Nothing to queue";
  return "Nothing to queue";
}

// An address kept to be shown as a link (a download's page, a model saved for later): an https one, or none.
export const httpsOnly = (url) => (typeof url === "string" && /^https:\/\/[^\s]+$/i.test(url) ? url.slice(0, 500) : "");

// A model saved for later, as it is kept: its number, a name, a type and its page on CivitAI. null: nothing to keep.
export function laterEntry(e) {
  if (!e || !/^\d+$/.test(String(e.modelId ?? ""))) return null;
  return { modelId: Number(e.modelId), name: String(e.name || "").slice(0, 200), type: String(e.type || "").slice(0, 40), url: httpsOnly(e.url) };
}

// SHA256s to ask Model Librarian about (a HuggingFace repository's files): 64 hex digits each, 200 at most (what it takes).
export const shaList = (hashes) => [...new Set((Array.isArray(hashes) ? hashes : []).filter((x) => typeof x === "string" && /^[0-9a-f]{64}$/i.test(x))
  .map((x) => x.toLowerCase()))].slice(0, 200);

// A collection's models as asked for: numbers only, 200 at most.
export const collectItems = (items) => (Array.isArray(items) ? items : []).filter((x) => x && /^\d+$/.test(String(x.id ?? ""))).slice(0, 200)
  .map((x) => ({ id: String(x.id), versionId: /^\d+$/.test(String(x.versionId ?? "")) ? Number(x.versionId) : null }));
