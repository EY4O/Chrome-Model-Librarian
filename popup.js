// The toolbar popup: is ComfyUI there, the download queue with progress, and the ComfyUI address.
import { fmtSize } from "./lib/civitai.js";
import { listed } from "./lib/waiting.js";
import { ML_PAGE, howToGet, newer, isLoopback, normalizeBase, originPattern } from "./lib/comfy.js";
import { saveStatus } from "./lib/gallery.js";
import { SITES, originsOf, siteAt } from "./lib/sites.js";

const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

const STATUS = {
  queued: (x, conn) => h("span", { class: "warn" }, conn.ok ? "Sending to Model Librarian…" : conn.need ? "Waiting for Model Librarian in ComfyUI" : "Waiting for ComfyUI to start"),
  downloading: (x) => {
    const pct = x.total ? Math.floor((100 * x.done) / x.total) : 0;
    return h("span", null, x.total ? `${pct}% · ${fmtSize(x.done)} of ${fmtSize(x.total)}${x.speed ? ` · ${fmtSize(x.speed)}/s` : ""}` : "Starting…");
  },
  done: () => h("span", { class: "ok" }, "✓ Downloaded and verified"),
  have: () => h("span", { class: "ok" }, "✓ Already in your library"),
  cancelled: () => h("span", { class: "dim" }, "Cancelled in Model Librarian"),
  error: (x) => h("span", { class: "err" }, x.error || "Failed"),
  scheduled: (x) => h("span", { class: "warn", title: x.why || "" },
    `⏰ Waiting until ${new Date(x.notBefore).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, then it starts by itself${x.why ? ` (${String(x.why).replace(/^CivitAI refused it even with your API key\. /, "").replace(/\.$/, "")})` : ""}`),
};

// A redraw between a press and its release would put a new button under the mouse, and the click would be lost: it waits
// until the button is let go (as in the panels; two seconds at most, as a release outside the popup is never heard of).
let pressed = 0, held = null;
addEventListener("pointerdown", (e) => { if (e.button === 0) pressed = Date.now(); }, true);
addEventListener("click", () => { pressed = 0; }, true);
for (const up of ["pointerup", "pointercancel"]) addEventListener(up, () => setTimeout(() => { pressed = 0; }), true);
const pressing = () => Date.now() - pressed < 2000;

let met = false;  // has Model Librarian ever answered here? (until it has, the popup says what it is and where to get it)
function render(state) {
  if (pressing()) {
    if (!held) setTimeout(() => { const st = held; held = null; render(st); }, 300);
    held = state;
    return;
  }
  const { queue, conn, settings } = state;
  $("dot").className = "dot " + (conn.ok ? "ok" : "wait");
  $("conn").replaceChildren(conn.ok
    ? h("div", null, h("span", { class: "ok" }, "● "), `Connected to ComfyUI at ${conn.base}`, h("div", { class: "dim" },
        `Model Librarian ${conn.version}${conn.freeBytes != null ? ` · ${fmtSize(conn.freeBytes)} free in the models folder` : ""}`,
        conn.civitaiKey ? null : " · no CivitAI key yet, which some models need: add it in Model Librarian's Settings in ComfyUI"))
    : !met && !conn.need ? h("div", null, "Model downloads need ComfyUI with Model Librarian, a free add-on.",
        h("div", { class: "row", style: "margin:6px 0" }, h("a", { href: ML_PAGE, target: "_blank" }, "Get Model Librarian ↗"), h("button", { class: "small ghost", onclick: checkNow }, "Check now")),
        h("div", { class: "dim" }, "Have it already? Start ComfyUI, then press Check now. Saving pictures works without it."))
    : h("div", null, h("span", { class: "warn" }, "● "), conn.error || "Looking for ComfyUI…",
        // ComfyUI answered, without Model Librarian or with one too old: where it comes from
        howToGet(conn.need) ? h("div", { class: "dim how" }, howToGet(conn.need), " ", h("a", { href: ML_PAGE, target: "_blank" }, "Model Librarian on GitHub")) : null,
        h("div", { class: "dim" }, "Downloads you click wait here and start as soon as ComfyUI is running with Model Librarian."),
        h("div", { class: "row", style: "margin-top:6px" }, h("button", { class: "small ghost", onclick: checkNow }, "Check now"))));
  $("notify").checked = settings.notify !== false;
  $("withNeeds").checked = settings.withNeeds !== false;
  drawTargets(settings);
  const list = [...queue].sort((a, b) => b.added - a.added);
  $("clear").hidden = !queue.some((x) => ["done", "have", "cancelled"].includes(x.status));
  $("queue").replaceChildren(...(list.length ? list.map((x) => item(x, conn)) : [h("div", { class: "empty" }, "Nothing yet. Open a model on CivitAI and press Download with Model Librarian.")]));
}

function item(x, conn) {
  const pct = x.total ? Math.floor((100 * x.done) / x.total) : 0;
  return h("div", { class: "item" },
    h("div", { class: "row" },
      h("div", { class: "title", style: "flex:1" }, x.pageUrl ? h("a", { href: x.pageUrl, target: "_blank", title: x.title }, x.title) : x.title),
      ["error", "cancelled"].includes(x.status) ? h("button", { class: "small", onclick: () => send({ type: "retry", key: x.key }).then(refresh) }, "Retry") : null,
      x.status === "scheduled" ? h("button", { class: "small ghost", title: "If you've bought it on CivitAI", onclick: () => send({ type: "retry", key: x.key }).then(refresh) }, "Try now") : null,
      x.status === "downloading" ? h("button", { class: "small ghost", title: "Cancel it in Model Librarian (the part downloaded so far stays, so Retry carries on)",
        onclick: () => send({ type: "cancel", key: x.key }).then((r) => { if (r && r.error) alert(r.error); refresh(); }) }, "Cancel") : null,
      h("button", { class: "link", "aria-label": `Remove ${x.title}`, title: x.status === "downloading" ? "Stop following it here (Model Librarian keeps downloading)" : "Remove from the list",
        onclick: () => send({ type: "remove", key: x.key }).then(refresh) }, "×")),
    h("div", { class: "file dim", title: x.file }, [x.file, fmtSize(x.size)].filter(Boolean).join(" · ")),
    x.status === "downloading" ? h("div", { class: "bar" }, h("div", { style: `width:${pct}%` })) : null,
    (STATUS[x.status] || STATUS.error)(x, conn),
    x.dest && ["done", "have", "downloading"].includes(x.status) ? h("code", null, x.dest) : null);
}

// The ComfyUIs to choose from: "find it", what's answering on the usual ports, and saved addresses.
let found = [];
function drawTargets(settings) {
  const radio = (value, label, note, forget) => h("label", null,
    h("input", { type: "radio", name: "target", checked: (settings.base || "") === value, onchange: () => send({ type: "settings", base: value }).then(show) }),
    label, note ? h("span", { class: "dim" }, note) : null,
    forget ? h("button", { class: "link", title: "Forget this address", "aria-label": `Forget ${label}`, onclick: (e) => { e.preventDefault(); send({ type: "settings", forget: value }).then(show); } }, "×") : null);
  const bases = [...new Set([...found.filter((f) => f.ok).map((f) => f.base), ...(settings.saved || [])])];
  $("targets").replaceChildren(radio("", "Find it", "first one answering"),
    ...bases.map((b) => {
      const f = found.find((x) => x.base === b);
      const note = !f ? "" : f.ok ? `Model Librarian ${f.version}` : f.need === "update" ? "Model Librarian too old" : f.need === "get" ? "no Model Librarian" : "not answering";
      return radio(b, b.replace(/^https?:\/\//, ""), note, (settings.saved || []).includes(b));
    }));
}
async function scan() { const r = await send({ type: "scan" }); found = Array.isArray(r) ? r : []; refresh(); }
// an answer to show, or (an error) the current state instead
function show(st) { if (st && st.conn) render(st); else refresh(); }

async function drawLater() {
  if (pressing()) return void setTimeout(drawLater, 300);
  const { saved = [] } = await chrome.storage.local.get({ saved: [] });
  $("later").hidden = !saved.length;
  $("laterList").replaceChildren(...saved.map((x) => h("div", { class: "row" },
    h("a", { href: x.url, target: "_blank", style: "color:inherit;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, x.name),
    h("span", { class: "dim" }, x.type || ""),
    h("button", { class: "link", title: "Remove", "aria-label": `Remove ${x.name}`, onclick: () => send({ type: "saveForLater", remove: true, entry: x }).then(drawLater) }, "×"))));
}

// the characters and recipes that wait for ComfyUI, and for a day what was sent (background.js: deliver)
async function drawWaits() {
  const { waiting, delivered, conn } = await chrome.storage.local.get({ waiting: [], delivered: null, conn: {} });
  const late = conn.ok && waiting.find((w) => w.error), old = conn.ok && !newer(conn.version, "1.24.0") && waiting.some((w) => w.kind === "character");
  const told = delivered && Date.now() - delivered.at < 864e5 ? delivered : null;
  $("waits").hidden = !waiting.length && !told;
  $("waits").replaceChildren(
    ...(waiting.length ? [h("div", { id: "waitsFor" }, `${conn.ok ? "Waiting to be sent" : "Waiting for ComfyUI"}: ${listed(waiting)}`, old ? h("div", { class: "warn" }, "Update Model Librarian to 1.24.0 or newer to send characters.") : null,
      late ? h("div", { class: "warn" }, `${late.name} is tried again soon: ${late.error} `, h("button", { class: "link", onclick: () => { if (confirm(`Forget ${late.name}? It won't be sent.`)) send({ type: "waitsForget", key: late.key }); } }, "Forget it")) : null)] : []),
    ...(told ? [h("div", { id: "waitsSent" }, `${told.sent ? "Sent to Model Librarian" : "Model Librarian couldn't take it"} (${new Date(told.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}): ${told.text}`)] : []));
}

async function refresh() { const st = await send({ type: "state" }); if (st && st.conn) render(st); drawLater(); drawSave(); drawWaits(); }
async function check() { const st = await send({ type: "pump" }); if (st && st.conn) render(st); else refresh(); }
const checkNow = () => { check(); scan(); };  // (and which ComfyUIs there are to choose from)

// ---------------------------------------------------------------- the picture sites, each turned on by itself (lib/sites.js)
// What is on is what Chrome says. Chrome's question may close this popup: the service worker hears of the answer
// itself, and does the rest.
async function drawSites() {
  const has = await Promise.all(SITES.map((s) => chrome.permissions.contains({ origins: originsOf(s) }).catch(() => false)));
  const on = SITES.filter((_, i) => has[i]);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  const here = siteAt((tab && tab.url) || "");
  $("sitesOn").textContent = on.length === SITES.length ? "Save button on picture sites: all on" : on.length ? `Save button on ${on.map((s) => s.name).join(", ")}` : "Save button on picture sites: none on yet";
  $("siteList").replaceChildren(...SITES.map((s) => h("label", { title: s.on.map((p) => p.split("/")[2]).join(", ") },
    h("input", { type: "checkbox", "data-site": s.key, checked: on.includes(s), onchange: (e) => (e.target.checked ? turnOn([s]) : turnOff(s)) }), s.name)));
  $("sitesAll").hidden = on.length === SITES.length;
  $("siteHere").hidden = !here || on.includes(here);
  if (here) $("siteHere").replaceChildren(h("span", null, here.posts ? `Save and + Character are off on ${here.name}.` : `The Save button is off on ${here.name}.`), h("span", { class: "spacer" }),
    h("button", { class: "small", onclick: () => turnOn([here]) }, "Turn it on"));
}
// (Chrome is asked first thing: it only takes the question from a click)
async function turnOn(sites) {
  const asked = chrome.permissions.request({ origins: [...new Set(sites.flatMap(originsOf))] });
  const ok = await asked.catch((e) => { console.warn("Model Librarian:", e); return false; });
  if (ok) await send({ type: "siteOn", sites: sites.map((s) => s.key) });
  $("siteMsg").textContent = ok ? "" : "You didn't allow it in Chrome, so nothing was turned on.";
  drawSites();
}
async function turnOff(site) {
  const r = await send({ type: "siteOff", site: site.key });
  $("siteMsg").textContent = r && (r.on || []).includes(site.key) ? `Chrome lets the extension into every site: change that in its settings to turn ${site.name} off.` : (r && r.error) || "";
  drawSites();
}
$("sitesAll").onclick = () => turnOn(SITES);
chrome.permissions.onAdded.addListener(drawSites);
chrome.permissions.onRemoved.addListener(drawSites);

// ---------------------------------------------------------------- Save from this page (for Model Librarian Gallery)
// the post's pictures (a known site: full size, with the artist) or the page's big pictures, all ticked: untick, then save
let picks = [];
const isFilm = (it) => !!it.frames || it.ext === ".mp4" || /\.(mp4|webm|mov|m4v)$/i.test(it.name || String(it.src).split(/[?#]/)[0]);
function drawPicks() {
  $("galleryList").replaceChildren(...picks.map((p, i) => h("label", { class: "pick" + (p.on ? " on" : ""), title: p.item.name || p.item.src },
    h("input", { type: "checkbox", checked: p.on, "aria-label": p.item.name || `Picture ${i + 1}`, onchange: (e) => { picks[i].on = e.target.checked; ticked(); } }),
    p.item.thumb || !isFilm(p.item) ? h("img", { src: p.item.thumb || p.item.src, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }) : null,
    isFilm(p.item) ? h("span", { class: "film", title: "Video" }, "▶") : null)));
  ticked();
}
// (what is ticked, shown on the pictures already there: they aren't drawn again, so the keyboard stays where it was)
function ticked() {
  [...$("galleryList").children].forEach((el, i) => { el.classList.toggle("on", picks[i].on); el.querySelector("input").checked = picks[i].on; });
  const n = picks.filter((p) => p.on).length;
  $("gallerySave").textContent = n ? `Save ${n}` : "Save";
  $("gallerySave").disabled = !n || saving;
}
$("galleryPick").onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $("galleryMsg").textContent = "Looking at the page…";
  const r = tab ? await send({ type: "galleryPage", tabId: tab.id }) : null;
  picks = ((r && r.items) || []).map((item) => ({ item, on: true }));
  $("galleryList").hidden = $("galleryActs").hidden = !picks.length;
  $("galleryMsg").textContent = !picks.length ? (r && r.error) || "No pictures or videos to save on this page."
    : r.known ? `${picks.length} from this post, full size, with the artist and tags.`
      : `${picks.length} ${picks.some((p) => isFilm(p.item)) ? "pictures and videos" : "pictures"} on this page.`;
  drawPicks();
};
$("galleryAll").onclick = () => { picks.forEach((p) => { p.on = true; }); ticked(); };
$("galleryNone").onclick = () => { picks.forEach((p) => { p.on = false; }); ticked(); };
// How a save stands is kept by the service worker (gsave in storage), not here: this popup closes as soon as you click
// anywhere else, and the save carries on. Opened again, it shows how far it's got; how it went is said once (a
// notification said it meanwhile if no popup was open), unless that was long ago.
const SAVE_NEWS = 10 * 60000;
let saving = false, sending = false;  // a save under way (anyone's); this popup's own, asked for and not answered yet
async function drawSave() {
  const { gsave } = await chrome.storage.local.get({ gsave: null });
  saving = sending || (!!gsave && !gsave.done);
  if (gsave && !(gsave.done && Date.now() - (gsave.ended || 0) > SAVE_NEWS)) $("galleryMsg").textContent = saveStatus(gsave);
  if (gsave && gsave.done) chrome.storage.local.remove("gsave");
  $("gallerySave").disabled = saving || !picks.some((p) => p.on);
}
$("gallerySave").onclick = async () => {
  const items = picks.filter((p) => p.on).map((p) => p.item);
  sending = saving = true;
  $("gallerySave").disabled = true;
  $("galleryMsg").textContent = `Saving ${items.length}…`;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const r = await send({ type: "gallerySave", items, tabId: tab && tab.id });  // (a post's characters you don't have: offered on its page)
  if (!r || (r.error && !r.saved && !(r.failed || []).length)) $("galleryMsg").textContent = `Didn't save: ${(r && r.error) || "something went wrong"}`;  // (it never started)
  sending = false;
  drawSave();
};

$("clear").onclick = () => send({ type: "clear" }).then(refresh);
$("save").onclick = async () => {
  let base = "";
  try { base = normalizeBase($("base").value); } catch { return alert("That isn't an address. Example: http://127.0.0.1:8188"); }
  if (base && !isLoopback(base)) {
    // another PC: the extension needs permission to reach it (asked once, from this click)
    const ok = await chrome.permissions.request({ origins: [originPattern(base)] });
    if (!ok) return;
  }
  $("base").value = "";
  show(await send({ type: "settings", base }));
  scan();
};
$("notify").onchange = (e) => send({ type: "settings", notify: e.target.checked });
$("withNeeds").onchange = (e) => send({ type: "settings", withNeeds: e.target.checked });
chrome.storage.onChanged.addListener((ch, area) => { if (area !== "local") return; if (ch.met) met = !!ch.met.newValue; refresh(); });
met = (await chrome.storage.local.get({ met: false })).met;
refresh();
check();
scan();
drawSites();
