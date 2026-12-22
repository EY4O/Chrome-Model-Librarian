// Talking to Model Librarian inside ComfyUI.
//
// ComfyUI answers 403 to requests whose Origin isn't its own when it runs on a local
// address (127.0.0.1 / localhost), unless it was started with --enable-cors-header.
// The extension's own requests to those addresses go out without an Origin header
// (a declarativeNetRequest rule, set up in background.js), so they work with no
// ComfyUI tab open, which matters for Comfy Desktop (its own window, not a browser tab).
// If ComfyUI still refuses, the request runs inside an open ComfyUI tab instead,
// where it's same-origin (the way Prompto talks to ComfyUI).

export const DEFAULT_PORTS = [8188, 8000, 8189]; // ComfyUI, Comfy Desktop, a second ComfyUI
export const MIN_ML = "1.15.2"; // HuggingFace / CivArchive routes, card badges, paid and early-access waiting
const PREFIX = "/sm-fetcher";

// Where Model Librarian comes from, said when ComfyUI answers without it ("get": it isn't installed, or is too old to
// say its version) or with one that is too old ("update"). "" for anything else.
export const ML_PAGE = "https://github.com/EY4O/ComfyUI-Model-Librarian";
export const howToGet = (need) => (need === "update"
  ? "To update it: in ComfyUI, open Manager, find Model Librarian among the custom nodes and update it, then restart ComfyUI."
  : need === "get"
    ? "To get it: in ComfyUI, open Manager, search the custom nodes for Model Librarian and install it (or update it, if it's there already), then restart ComfyUI."
    : "");

export function normalizeBase(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  const u = new URL(/^https?:\/\//i.test(s) ? s : "http://" + s);
  return u.origin;
}

export const isLoopback = (base) => {
  try { return ["127.0.0.1", "localhost"].includes(new URL(base).hostname); } catch { return false; }
};

// Host permission pattern for a base URL. Match patterns cover every port on a host.
export const originPattern = (base) => { const u = new URL(base); return `${u.protocol}//${u.hostname}/*`; };

export const candidates = (saved) => (saved ? [normalizeBase(saved)] : DEFAULT_PORTS.map((p) => `http://127.0.0.1:${p}`));

export function newer(a, b) { // a >= b, for "x.y.z" versions
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return true;
}

async function timed(fetchFn, url, opts = {}, ms = 2500) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetchFn(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}

// What a request carries. A POST always carries JSON, {} when there's nothing to say (Cancel, Retry): a web page can't
// post JSON to another site without asking first, so Model Librarian can refuse every POST that isn't JSON.
const bodyOf = (opts) => (opts.body ? JSON.stringify(opts.body) : opts.method === "POST" ? "{}" : null);

// Runs the request inside an open ComfyUI tab at `base` (same-origin there). null when there's no tab.
async function viaTab(base, path, opts) {
  const prefix = opts.raw ? "" : PREFIX;
  if (typeof chrome === "undefined" || !chrome.tabs || !chrome.scripting) return null;
  let tabs = [];
  try { tabs = (await chrome.tabs.query({ url: originPattern(base) })).filter((t) => t.url && t.url.startsWith(base)); } catch {}
  if (!tabs.length) return null;
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tabs[0].id }, world: "MAIN",
    func: async (url, method, body) => {
      try {
        const r = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body || undefined });
        return { status: r.status, text: await r.text() };
      } catch (e) { return { status: 0, text: String(e && e.message || e) }; }
    },
    args: [prefix + path, opts.method || "GET", bodyOf(opts)],
  });
  return result;
}

// Why a request was refused, in the words of the program that refused it ({"error": "..."}): shown as plain text, a few
// lines of it and not a page (Model Librarian's longest, about an address it doesn't know, is some 350 characters with
// the address in it). "" when it gave no reason of that kind.
export function said(text) {
  let json = null;
  try { json = JSON.parse(text); } catch {}
  const why = json && typeof json === "object" && typeof json.error === "string" ? json.error : "";
  return why.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
}

// -> parsed JSON. Throws Error(message) with .status (0 = unreachable, -1 = no answer in time). opts.raw: a ComfyUI path
// outside Model Librarian's (e.g. ComfyUI-Prompto's /prompto/...).
export async function api(base, path, opts = {}, fetchFn = fetch) {
  let status = 0, text = "";
  const body = bodyOf(opts);
  try {
    const res = await timed(fetchFn, base + (opts.raw ? "" : PREFIX) + path, {
      method: opts.method || "GET",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body || undefined,
    }, opts.timeout || 20000);
    status = res.status;
    text = await res.text();
  } catch (e) {
    if (e && e.name === "AbortError") throw Object.assign(new Error("ComfyUI didn't answer in time"), { status: -1 });
    throw Object.assign(new Error("ComfyUI isn't reachable"), { status: 0 });
  }
  if (status === 403) {
    const r = await viaTab(base, path, opts).catch(() => null);
    if (r) ({ status, text } = r);
    // (Model Librarian's own refusal says why, and what to do about it: the address it was asked under isn't one it
    // knows. A 403 with no such reason is ComfyUI's check of where the request comes from.)
    else throw Object.assign(new Error(said(text) || "ComfyUI refused the extension. Open ComfyUI in a tab, or start it with --enable-cors-header"), { status: 403 });
  }
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (status < 200 || status >= 300) throw Object.assign(new Error(said(text) || `ComfyUI answered ${status}`), { status });
  return json;
}

// Every ComfyUI with Model Librarian among the usual ports and the saved addresses (for choosing one).
// -> [{base, ok, version?, error?}]
export async function detectAll(saved = [], fetchFn = fetch) {
  const bases = [...new Set([...DEFAULT_PORTS.map((p) => `http://127.0.0.1:${p}`), ...saved.map(normalizeBase).filter(Boolean)])];
  return Promise.all(bases.map(async (base) => ({ ...(await detect(base, fetchFn)), base })));
}

// Which ComfyUI (if any) has Model Librarian, trying the saved address or the usual ports.
// -> {ok, base, version} | {ok:false, error, base?}
export async function detect(saved, fetchFn = fetch) {
  let best = null, old = null;
  for (const base of candidates(saved)) {
    try {
      const h = await api(base, "/ext/hello", { timeout: 2500 }, fetchFn);
      if (h && h.app === "model-librarian") {
        if (newer(h.version, MIN_ML)) return { ok: true, base, version: h.version, civitaiKey: !!h.civitai_key, freeBytes: h.free_bytes ?? null, system: h.system || null };
        // too old: said only if no other port has a newer one (a second ComfyUI may be the one kept up to date)
        old = old || { ok: false, base, need: "update", error: `Model Librarian ${h.version} is too old: update it to ${MIN_ML} or newer` };
      }
    } catch (e) {
      if (e.status === 404) best = best || { ok: false, base, need: "get", error: `ComfyUI is running at ${base}, but without Model Librarian ${MIN_ML} or newer` };
      else if (e.status === 403) best = best || { ok: false, base, error: e.message };
    }
  }
  return old || best || { ok: false, error: saved ? `ComfyUI isn't running at ${normalizeBase(saved)}` : "ComfyUI isn't running" };
}
