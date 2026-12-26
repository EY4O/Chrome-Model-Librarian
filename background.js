// Service worker: keeps the download queue, finds ComfyUI, hands downloads to Model Librarian
// and follows their progress. Clicks are stored first, so nothing is lost while ComfyUI is closed:
// the queue is sent when ComfyUI is reachable (checked every 30 s while something waits, when a ComfyUI tab opens,
// when a panel or the popup opens, and right after each click). With nothing waiting, this worker sleeps.
import * as comfy from "./lib/comfy.js";
import * as Q from "./lib/queue.js";
import { fetchImage, fetchModel, normalizeModel } from "./lib/civitai.js";
import { assess, recommend, gpuName, needsTextEncoder, textEncoderOf } from "./lib/fit.js";
import { FOLDER, NOTE, civitaiImage, civitaiItem, civitaiPicture, fileNameFor, fullSize, noteFor, recipeFileName, recipeNote, saveStatus, withExt } from "./lib/gallery.js";
import { EXT, MIME, parametersText } from "./lib/embed.js";
import { POSTS, SITES, grantedOf, originsOf, scriptChanges, scriptsOf, siteAt } from "./lib/sites.js";
import * as B from "./lib/booru.js";
import { WAITING_MOST, listed, nextLook, tryAgain } from "./lib/waiting.js";
import { askTable, collectItems, httpsOnly, laterEntry, queueable, shaList } from "./lib/asks.js";

const RULE_ID = 1;
const PIXIV_RULE = 2;  // Pixiv's originals only come with Pixiv as the referrer

// ---------------------------------------------------------------- storage
const DEFAULT_SETTINGS = { base: "", saved: [], withNeeds: true, notify: true };

async function load() {
  const s = await chrome.storage.local.get({ queue: [], settings: {}, conn: { ok: false } });
  return { ...s, settings: { ...DEFAULT_SETTINGS, ...s.settings } };
}

async function saveSettings(patch) {
  return locked(async () => {
    const { settings } = await load();
    await chrome.storage.local.set({ settings: { ...settings, ...patch } });
  });
}

// A desktop notification when a download finishes or fails (Settings: on by default).
async function notifyChanges(before, after) {
  const { settings } = await load();
  if (!settings.notify || !chrome.notifications) return;
  const was = new Map(before.map((x) => [x.key, x.status]));
  const changed = after.filter((x) => {
    const prev = was.get(x.key);
    return prev !== x.status && ["done", "error"].includes(x.status) && ["downloading", "queued"].includes(prev);
  });
  if (changed.length > 3) { // a collection's worth at once: one notice, not dozens
    const ok = changed.filter((x) => x.status === "done").length;
    chrome.notifications.create(`ml-batch-${Date.now()}`, { type: "basic", iconUrl: "icons/icon128.png",
      title: ok === changed.length ? `${ok} downloads finished` : `${ok} downloaded, ${changed.length - ok} failed`,
      message: "Details are in the toolbar popup.", priority: ok === changed.length ? 0 : 1 });
    return;
  }
  for (const x of changed) {
    chrome.notifications.create(`ml-${x.key}-${Date.now()}`, {
      type: "basic", iconUrl: "icons/icon128.png",
      title: x.status === "done" ? "Downloaded" : "Download failed",
      message: `${x.title || x.file}${x.status === "error" && x.error ? `: ${x.error}` : x.dest ? `
${x.dest}` : ""}`,
      priority: x.status === "error" ? 1 : 0,
    });
  }
}

// Every change to stored state goes through here, one at a time (clicks, the pump and the popup race otherwise).
let chain = Promise.resolve();
function locked(fn) {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

function withQueue(fn) {
  return locked(async () => {
    const { queue } = await chrome.storage.local.get({ queue: [] });
    const out = await fn(queue);
    if (out && out.queue) {
      await chrome.storage.local.set({ queue: out.queue });
      updateBadge(out.queue);
      setAlarm();
    }
    return out;
  });
}

// This worker wakes up by itself only while something waits for it (lib/waiting.js: nextLook). Set again whenever that
// changes; one that's right already is left alone, as setting it again would start its time over.
let alarmed = Promise.resolve();
function setAlarm() {
  alarmed = alarmed.then(async () => {
    const { queue, collect, waiting } = await chrome.storage.local.get({ queue: [], collect: null, waiting: [] });
    const want = nextLook(queue, collect, waiting), now = await chrome.alarms.get("pump");
    if (!want) { if (now) await chrome.alarms.clear("pump"); return; }
    if (now && (want.when ? !now.periodInMinutes && Math.abs(now.scheduledTime - want.when) < 60000 : now.periodInMinutes === want.periodInMinutes)) return;
    await chrome.alarms.create("pump", want);
  }).catch(() => {});
  return alarmed;
}

function updateBadge(queue) {
  const b = Q.badge(queue);
  chrome.action.setBadgeText({ text: b.text });
  chrome.action.setBadgeBackgroundColor({ color: b.color });
}

// ---------------------------------------------------------------- no Origin header on our own localhost requests
// Requests to ComfyUI wait for this: without the rule, a local ComfyUI refuses them.
let rulesReady = null;
function setupRules() {
  rulesReady = rulesReady || applyRules();
  return rulesReady;
}

async function applyRules() {
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [RULE_ID, PIXIV_RULE],
      addRules: [{
        id: RULE_ID, priority: 1,
        action: { type: "modifyHeaders", requestHeaders: [{ header: "origin", operation: "remove" }] },
        condition: { initiatorDomains: [chrome.runtime.id], requestDomains: ["127.0.0.1", "localhost"], resourceTypes: ["xmlhttprequest"] },
      }, {
        id: PIXIV_RULE, priority: 1,
        action: { type: "modifyHeaders", requestHeaders: [{ header: "referer", operation: "set", value: "https://www.pixiv.net/" }] },
        condition: { initiatorDomains: [chrome.runtime.id], requestDomains: ["i.pximg.net"], resourceTypes: ["xmlhttprequest", "image"] },
      }],
    });
  } catch (e) {
    console.warn("Model Librarian: couldn't set the localhost header rule", e);
  }
}

// ---------------------------------------------------------------- the pump
let pumping = null;
let rerun = null;
let again = null;

// One pass at a time. Asked again while one runs (e.g. the address just changed): one more pass
// runs right after it, and the caller waits for that one.
function pump() {
  if (pumping) {
    const again2 = () => { rerun = null; return pump(); };
    rerun = rerun || pumping.then(again2, again2); // also after a pass that failed
    return rerun;
  }
  pumping = (async () => {
    try { await pumpOnce(); } finally { pumping = null; }
  })();
  return pumping;
}

// A collection queued model by model. Its state is in storage, so it carries on if the browser restarts this
// worker part-way (the next pump picks it up). One is queued at a time; one asked for meanwhile waits its turn
// (lib/queue.js: collectAdd, collectStep, collectNext). What's kept is changed under the lock, as the queue is.
const withCollect = (fn) => locked(async () => {
  const { collect } = await chrome.storage.local.get({ collect: null });
  const next = fn(collect);
  if (next !== collect) { await chrome.storage.local.set({ collect: next }); setAlarm(); }
  return next;
});
let collecting = false;
async function runCollect() {
  if (collecting) return;
  collecting = true;
  try {
    for (;;) {
      const collect = await withCollect(Q.collectNext);  // (the one being queued, or the next waiting one once it's through)
      if (!Q.collectBusy(collect)) break;
      const { id, versionId } = collect.pending[0];
      let r;
      try {
        const b = await bestFile(collect.host, id, versionId);
        r = b.item ? { id, name: b.name, queued: (await withQueue((q) => Q.enqueue(q, b.item))).added } : { id, ...b };
      } catch (e) { r = { id, error: e.message }; }
      await withCollect((c) => Q.collectStep(c, collect.started, r));
      if (r.queued) pump();
    }
  } finally {
    collecting = false;
  }
}

const sameNameError = (item) => `Another file named ${Q.urlName(item.url)} is on its way into ${item.folder}. Pick another folder for this one, or rename the first when it's there.`;
// "have", but only because a file of that name is there? From 1.30.12 on Model Librarian compares the two, and says by_name
// where it can't tell. An older one says "have" to the name, whatever the file is: there, the SHA256 HuggingFace lists is
// looked for in the library (another file, one it hasn't read yet, or one in a folder it doesn't look through for this,
// such as text_encoders: which of them can't be told).
async function onlyTheName({ base, version }, r) {
  if (r && r.status === "have" && comfy.newer(version || "0", "1.30.12")) return !!r.by_name;
  const sha = String((r && r.status === "have" && r.sha256) || "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha)) return false;
  const a = await comfy.api(base, "/ext/lookup", { method: "POST", body: { hashes: [sha] } }).catch(() => null);
  return !!(a && a.hashes) && (a.hashes[sha] || {}).status !== "have";
}

const onlyNameError = (item) => `${item.folder} already has a file named ${Q.urlName(item.url)}, and Model Librarian can't tell whether it's this very file. If it isn't, pick another folder for this one.`;
const URL_WAIT = 45000;  // (a file of that name already there may be read first, to compare it: up to 1 GB)

// Has ComfyUI been looked for in the last half minute? (Remembered past this worker's sleep, not past the browser's.)
const LOOKED_LATELY = 30 * 1000;
async function lookedLately() {
  const { looked } = await chrome.storage.session.get({ looked: 0 });
  return Math.abs(Date.now() - looked) < LOOKED_LATELY;
}
// Looks for ComfyUI, and keeps what it found as `conn`. By itself, not as part of a pass: a pass may be sending a long
// list, and a panel can't wait for that.
let looking = null;
function look() {
  looking = looking || (async () => {
    await setupRules();
    const { settings } = await load();
    const conn = await comfy.detect(settings.base);
    await chrome.storage.session.set({ looked: Date.now() });
    const { conn: prev, met } = await chrome.storage.local.get({ conn: {}, met: false });
    if (conn.ok && !met) await chrome.storage.local.set({ met: true });  // (Model Librarian has answered once: the popup needn't introduce it)
    const { checked, ...prevSame } = prev || {};
    if (JSON.stringify(prevSame) !== JSON.stringify(conn)) await chrome.storage.local.set({ conn: { ...conn, checked: Date.now() } });
    return { conn, back: conn.ok && !(prev && prev.ok) };
  })().finally(() => { looking = null; });
  return looking;
}
async function lookNow() {
  const { conn, back } = await look();
  if (back) pump().catch(() => {});  // (it's back: what waits is sent)
  return conn;
}
// What is known of ComfyUI, looked at again when that is old. One that was there is waited for (it may be gone); one that
// wasn't isn't (unless wait): should it be there now, `conn` changes, and the panels see that.
async function fresh(wait = false) {
  const { conn } = await load();
  if (await lookedLately()) return conn;
  const now = lookNow();
  if (conn.ok || wait) return now;
  now.catch(() => {});
  return conn;
}

async function pumpOnce() {
  await setupRules();
  chrome.storage.local.get({ collect: null }).then(({ collect }) => { if (Q.collectBusy(collect) || (collect && (collect.next || []).length)) runCollect(); });
  await withQueue((q) => ({ queue: Q.prune(Q.wake(q)) })); // paid / early access ones whose day has come; old finished ones go
  await Promise.resolve(looking).catch(() => {});  // (one under way may have begun before the address was changed)
  const { conn } = await look();
  const { queue } = await load();
  deliver(conn).catch((e) => console.warn("Model Librarian: couldn't send what waited", e));  // (not waited for: a recipe takes a while to read)
  if (!conn.ok) return;
  for (const item of Q.pending(queue)) {
    let res;
    try {
      if (item.kind === "url") {
        const taken = Q.nameTaken((await load()).queue, item, ["downloading"]);
        if (taken) res = { error: sameNameError(item) };
        else {
          res = await comfy.api(conn.base, "/ext/download-url", { method: "POST", body: { url: item.url, folder: item.folder }, timeout: URL_WAIT });
          if (await onlyTheName(conn, res)) res = { error: onlyNameError(item) };
        }
      } else if (item.kind === "plan") { // planned by Model Librarian's recipe reader: its regular download
        const r = await comfy.api(conn.base, "/download", { method: "POST", body: { ...item.download, auto_place: item.download.folder === "checkpoints" } });
        res = { status: "started", job: r.job, dest: r.job && r.job.dest };
      } else res = item.kind === "companion"
        ? await comfy.api(conn.base, "/ext/companion-download", { method: "POST", body: { base_model: item.baseModel, file_name: item.forFile, name: item.name } })
        : await comfy.api(conn.base, "/ext/download", { method: "POST", body: { version_id: item.versionId, file_id: item.fileId } });
    } catch (e) {
      if (e.status === 0) return; // ComfyUI went away: the item stays queued
      // no answer in time (it may be busy, e.g. reading a big library): tried again, a few times
      res = { error: e.message, transient: e.status === 502 || e.status === 409 || e.status === -1 };
    }
    let orphan = null;  // a download Model Librarian started for an item cancelled or removed here meanwhile: stopped there too
    await withQueue(async (q) => {
      const cur = q.find((x) => x.key === item.key);
      if ((!cur || cur.status !== "queued") && !res.error && res.status === "started" && res.job && res.job.id) orphan = res.job.id;
      const next = Q.applySend(q, item.key, res, Date.now(), conn.base);
      await notifyChanges(q, next);
      return { queue: next };
    });
    if (orphan) comfy.api(conn.base, `/jobs/${encodeURIComponent(orphan)}/cancel`, { method: "POST" }).catch(() => {});
  }
  const { queue: now } = await chrome.storage.local.get({ queue: [] });
  const byBase = new Map();
  for (const x of Q.active(now)) {
    const b = x.base || conn.base;
    byBase.set(b, [...(byBase.get(b) || []), x.jobId]);
  }
  for (const [b, ids] of byBase) { // each download is followed on the ComfyUI it went to
    try {
      const { jobs } = await comfy.api(b, `/ext/jobs?ids=${ids.join(",")}`);
      await withQueue(async (q) => { const next = Q.applyJobs(q, jobs, Date.now(), ids); await notifyChanges(q, next); return { queue: next }; });
    } catch { // that ComfyUI isn't answering right now: tried again next time, and given up on after a while
      await withQueue(async (q) => { const next = Q.markUnreachable(q, b, Date.now()); await notifyChanges(q, next); return { queue: next }; });
    }
  }
  // while something is downloading, follow it closely (the alarm is the fallback)
  const { queue: after } = await chrome.storage.local.get({ queue: [] });
  clearTimeout(again);
  if (Q.active(after).length || Q.pending(after).length) again = setTimeout(pump, 2000);
}

// ---------------------------------------------------------------- model pages
// A model from CivitAI's public API, or, when that won't show it (mature, or only for signed-in users), from
// Model Librarian 1.21.0+, which asks CivitAI with your key. The key itself never reaches the extension.
async function fetchModelAny(host, modelId) {
  try {
    return await fetchModel(host, modelId);
  } catch (e) {
    const { conn } = await load();
    if (!conn.ok || !comfy.newer(conn.version || "0", "1.21.0")) throw e;
    try {
      return normalizeModel(await comfy.api(conn.base, `/ext/model?id=${encodeURIComponent(modelId)}&raw=1`, { timeout: 30000 }));
    } catch {
      throw e;
    }
  }
}

async function modelInfo(page, wait = false) {
  const [model, conn] = await Promise.all([fetchModelAny(page.host, page.modelId), fresh(wait)]);
  let owned = {};
  if (conn.ok) {
    try {
      owned = (await comfy.api(conn.base, "/ext/lookup", { method: "POST", body: { version_ids: model.versions.map((v) => v.id) } })).versions || {};
    } catch {}
  }
  // which file suits this PC (Model Librarian 1.12.0+ describes the system)
  const sys = conn.ok ? conn.system : null;
  const fits = {};
  const tes = {};
  if (sys) {
    // the text encoder each base model loads (Model Librarian 1.13.0+), looked up once per base model
    const firsts = new Map();
    for (const v of model.versions) {
      const f = v.files.find(needsTextEncoder);
      if (f && !firsts.has(v.baseModel)) firsts.set(v.baseModel, f.name);
    }
    await Promise.all([...firsts].map(async ([base, file]) => {
      const r = await companions(base, file);
      tes[base] = textEncoderOf(r && r.companions);
    }));
    for (const v of model.versions) {
      for (const f of v.files) {
        const a = assess(f, v.name, sys, { te: tes[v.baseModel] || null });
        fits[f.id] = { verdict: a.verdict, notes: a.notes, label: a.q.label };
      }
    }
  }
  return { model, owned, conn, fits, rec: recommend(model, sys, tes), gpu: sys ? gpuName(sys) : null, budget: sys ? sys.budget : null,
    needsUpdate: !!conn.ok && !sys };
}

// What a diffusion model also needs (text encoders, VAE), from ComfyUI's own workflow templates (Model Librarian 1.13.0+).
async function companions(baseModel, fileName) {
  const { conn } = await load();
  if (!conn.ok) return { companions: [], offline: true };
  try {
    return await comfy.api(conn.base, "/ext/companions", { method: "POST", body: { base_model: baseModel, file_name: fileName } });
  } catch (e) {
    return { companions: [], error: e.status === 404 || e.status === 405 ? "update" : e.message };
  }
}

// Calls fn(base) with the connected ComfyUI, or says why it can't.
async function withComfy(fn) {
  await setupRules();
  let { conn } = await load();
  if (!conn.ok || !(await lookedLately())) conn = await lookNow();
  if (!conn.ok) return { error: conn.error || "ComfyUI isn't running", offline: true };  // (offline: not a failure of the thing asked)
  try { return await fn(conn.base, conn); } catch (e) { return { error: e.message, status: e.status }; }
}

// Badges on CivitAI's model cards: have / update, by model id (remembered for two minutes).
const badgeCache = new Map();
async function badges(ids) {
  const now = Date.now();
  const want = [...new Set(ids.map(String))].filter((id) => !(badgeCache.get(id)?.at > now - 120000));
  if (want.length) {
    const r = await withComfy((base) => comfy.api(base, "/ext/lookup", { method: "POST", body: { model_ids: want } }));
    if (r && r.models) for (const id of want) badgeCache.set(id, { at: now, v: r.models[id] || { status: "missing" } });
  }
  return Object.fromEntries(ids.map(String).filter((id) => badgeCache.has(id)).map((id) => [id, badgeCache.get(id).v]));
}

// The file to get for a model when there's no time to choose (a collection, an update, a right-click): the
// best for this PC, else the newest version's primary file. versionId: that version (an update, a version link).
async function bestFile(host, modelId, versionId = null) {
  const info = await modelInfo({ host, modelId }, true);  // (queued as it's found: which file is best has to be known now)
  const m = info.model;
  if (!m.downloadable) return { skip: `${m.type || "This"} isn't a model ComfyUI loads`, name: m.name };
  const asked = versionId ? m.versions.find((x) => x.id === Number(versionId)) : null;
  if (versionId && !asked) return { skip: "That version isn't on CivitAI any more", name: m.name };
  const v = asked || (info.rec && m.versions.find((x) => x.id === info.rec.versionId)) || m.versions.find((x) => x.files.length);
  const f = v && ((info.rec && info.rec.versionId === v.id && v.files.find((x) => x.id === info.rec.fileId)) || v.files.find((x) => x.primary) || v.files[0]);
  if (!f) return { skip: "No file to download" };
  if ((info.owned[String(v.id)] || {}).status === "have") return { have: true, name: m.name };
  return { item: { versionId: v.id, fileId: f.id, title: `${m.name} — ${v.name}`, file: f.name, size: f.size,
    pageUrl: `https://${host}/models/${m.id}?modelVersionId=${v.id}` }, name: m.name, best: !!info.rec };
}

// ---------------------------------------------------------------- saving pictures for Model Librarian Gallery
// Each picture goes into Downloads\Model Librarian Gallery, and beside it <its name>.mlg.json: the page it's from, the
// artist, the title and the tags, which the Gallery's New downloads reads as it files it. Nothing needs the Gallery to be
// open. Chrome's download bubble is kept quiet meanwhile (two files a picture would fill it).
// timeout: how long it may go without getting any further (a big video may take much longer than that in all)
function downloaded(id, timeout = 5 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    let got = -1, since = Date.now();
    // (asked every few seconds too: a call to Chrome keeps this worker alive through a slow download, where waiting
    // for an event alone may see it stopped; and an event missed is caught)
    const poll = setInterval(() => check().catch(() => {}), 5000);
    const done = (fn, v) => { chrome.downloads.onChanged.removeListener(watch); clearInterval(poll); fn(v); };
    const check = async () => {
      const [d] = await chrome.downloads.search({ id });
      if (!d) return done(reject, new Error("The download went away"));
      if (d.state === "complete") return done(resolve, d);
      if (d.state === "interrupted") return done(reject, new Error(d.error ? `Couldn't download it (${d.error.toLowerCase().replace(/_/g, " ")})` : "Couldn't download it"));
      if (d.bytesReceived !== got) { got = d.bytesReceived; since = Date.now(); }
      else if (Date.now() - since > timeout) {  // (given up on: not left running, to turn up later without its note)
        chrome.downloads.cancel(id).catch(() => {});
        done(reject, new Error("The download stopped getting any further"));
      }
    };
    const watch = (delta) => { if (delta.id === id && delta.state) check(); };
    chrome.downloads.onChanged.addListener(watch);
    check();
  });
}

// a site that only gives its originals with itself as the referrer (a download can't send one: Chrome won't let it)
const REFERRED = /^https:\/\/i\.pximg\.net\//;
let offscreen = null;  // the page being made (two saves at once wait for the same one)
let closing = null;    // it being closed, when the last save is through (a save that starts meanwhile waits for that)
async function hold(url, how = {}) {  // how: {read, parameters} for a picture that is read before it is handed on (offscreen.js)
  if (closing) await closing;
  if (!(await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length) {
    offscreen ||= chrome.offscreen.createDocument({ url: "offscreen.html", reasons: ["BLOBS"], justification: "Hold a picture fetched with its site's referrer for the downloader" })
      .catch((e) => { if (!/single offscreen/i.test(e.message)) throw e; }).finally(() => { offscreen = null; });
    await offscreen;
  }
  // (a big picture, or an animation being made one file, takes a while: a call to Chrome now and then keeps this worker alive for the answer)
  const awake = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
  const r = await chrome.runtime.sendMessage({ target: "offscreen", type: "hold", url, ...how }).finally(() => clearInterval(awake));
  if (!r || r.error) throw Object.assign(new Error(r && r.error ? `Couldn't get it: ${r.error}` : "Couldn't get it"), { direct: !!(r && r.direct) });
  return r;
}

let quiet = 0;  // saves under way: the download bubble comes back when the last one ends
chrome.downloads.setUiOptions?.({ enabled: true }).catch(() => {});  // (a worker stopped mid-save left it off: back on as it starts again)
async function hush(on) {
  quiet += on ? 1 : -1;
  try { await chrome.downloads.setUiOptions({ enabled: quiet <= 0 }); } catch {}
  // (the page that held Pixiv's pictures for the downloader isn't kept open once nothing is being saved)
  if (quiet <= 0 && !closing && chrome.offscreen?.closeDocument) closing = chrome.offscreen.closeDocument().catch(() => {}).finally(() => { closing = null; });
}

// a booru post's characters, for the notes: each as + Character would file it (the post read once for its pictures)
async function withCharacters(list) {
  const posts = new Map();
  for (const it of list) {
    if (!Array.isArray(it.characters) || !it.characters.length || typeof it.characters[0] !== "string") continue;
    const where = B.postOf(String(it.page || ""));
    const tags = it.characters;
    try {
      if (!where || where.page || E_SITES.includes(where.site)) throw new Error("not Danbooru");
      if (!posts.has(where.id)) posts.set(where.id, B.fetchDanbooru(where, (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(8000) })));  // (never holding the save up)
      it.characters = B.noteCharacters(await posts.get(where.id));
    } catch {
      it.characters = tags.slice(0, 12).map((t) => ({ tag: t, name: B.nameFromTag(t) }));  // (Danbooru didn't answer: its name, sorted later)
    }
  }
}

// A CivitAI picture saved from its own image page by the right-click menu or "Save from this page": who posted it, its
// number and its generation data, as the panel's own button there gives them. Only the page's own image (another
// picture shown on the page is saved as a picture of that page, like anywhere else). CivitAI's public API is asked,
// without cookies, with the image's number.
const CIVITAI_FILE = /^https:\/\/image\.civitai\.com\//;
const quickly = (ms) => (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(ms) });
async function withCivitai(list) {
  const asked = new Map();
  for (const it of list) {
    const pic = civitaiPicture(it.src), page = civitaiImage(it.page);
    if (!pic || !page || it.site === "civitai") continue;
    if (!asked.has(page)) asked.set(page, fetchImage(new URL(page).hostname, page.split("/").pop(), quickly(8000)).catch(() => null));  // (never holding the save up)
    const item = await asked.get(page);
    const found = item && civitaiItem(item, page);
    if (!found || civitaiPicture(found.src).id !== pic.id) continue;
    const { video, ...known } = found;
    Object.assign(it, known, { title: undefined, name: undefined, parameters: parametersText(item) });
  }
}

// The panel's "Save picture for the Gallery" on a CivitAI image: the file as it was uploaded, with a note (its page, its
// number, who posted it), and CivitAI's generation data written into a file that has none of its own. shown: the picture
// as the image's page shows it, for an image CivitAI's API doesn't show.
async function civitaiSave(msg, tabId) {
  const page = civitaiImage(msg.url);
  if (!page) return { error: "Only a CivitAI image can be saved from here" };
  const id = page.split("/").pop();
  const item = await fetchImage(new URL(page).hostname, id, quickly(15000)).catch(() => null);
  let it = item ? civitaiItem(item, page) : null;
  if (it) it = { ...it, video: undefined, parameters: parametersText(item) };
  else {
    const shown = civitaiPicture(msg.shown);
    if (!shown) return { error: "CivitAI's API doesn't show this image, so its file couldn't be found." };
    it = { src: shown.original, page, site: "civitai", post: id };
  }
  const r = await gallerySave([it], tabId);
  if (!r.saved) return { error: r.error || "Couldn't save it" };
  return { ok: true, gen: (r.gen || [])[0] || "none", bare: !!r.bare, listed: !!item };
}

// after a save from a post: the characters in it you don't have yet, offered on the page (content/booru.js). Only the
// post in the tab's own (a related post's picture right-clicked there isn't this post); "live": Model Librarian said
// which you have (else as last heard, and the page doesn't say they aren't yours).
async function offerCharacters(tabId, list) {
  if (tabId == null) return;
  const here = B.postOf((await chrome.tabs.get(tabId).catch(() => null))?.url || "");
  const own = list.filter((it) => { const w = B.postOf(String(it.page || "")); return here && w && w.host === here.host && w.id === here.id; });
  const tags = [...new Set(own.flatMap((it) => (Array.isArray(it.characters) ? it.characters.map((c) => c.tag) : [])))];
  if (!tags.length) return;
  const known = await knownCharacters().catch(() => []);
  const missing = tags.filter((t) => !known.some((k) => B.hasTag(k, t)));
  if (missing.length) chrome.tabs.sendMessage(tabId, { type: "charOffer", tags: missing, live: !!knownCharacters.live }).catch(() => {});
}

// "Save from this page" is the popup's, and a popup closes as soon as you click anywhere else: how far a save has got is
// kept in storage (gsave), for a popup opened again to show, and how it went is a notification when no popup is there.
let tracked = 0;  // such saves under way in this worker
const popupOpen = async () => (await chrome.runtime.getContexts({ contextTypes: ["POPUP", "TAB"] }).catch(() => []))
  .some((c) => String(c.documentUrl || "").startsWith(chrome.runtime.getURL("popup.html")));
const pageSaved = (id, done) => chrome.notifications?.create(`ml-gallery-page-${id}`, { type: "basic", iconUrl: "icons/icon128.png",
  title: done.saved ? "Saved for Model Librarian Gallery" : "Didn't save", message: saveStatus(done), priority: done.failed || done.stopped ? 1 : 0 });
// (one the browser stopped this worker in the middle of: said so, not left as saving for ever)
chrome.storage.local.get({ gsave: null }).then(async ({ gsave }) => {
  if (!gsave || gsave.done || tracked) return;
  const done = { ...gsave, done: true, stopped: true, ended: Date.now() };
  await chrome.storage.local.set({ gsave: done });
  if (!(await popupOpen())) pageSaved(gsave.id, done);
}).catch(() => {});

async function gallerySave(items, tabId, track = false) {
  const list = (Array.isArray(items) ? items : []).filter((it) => it && /^https?:\/\//.test(String(it.src || ""))).slice(0, 200).map((it) => ({ ...it }));
  if (!list.length) return { saved: 0, failed: [], error: "Nothing to save" };
  if (!track) return saveList(list, tabId);
  const id = Date.now();
  const tell = (patch) => chrome.storage.local.set({ gsave: { id, total: list.length, ...patch } }).catch(() => {});
  let r;
  tracked++;
  try {
    await tell({ at: 0, saved: 0, failed: 0, done: false });
    r = await saveList(list, tabId, (at, saved, failed) => tell({ at, saved, failed, done: false }));
  } catch (e) {
    r = { saved: 0, failed: [], error: e.message };  // (it couldn't start: said, not left as saving)
  } finally {
    tracked--;
  }
  const done = { id, total: list.length, at: list.length, saved: r.saved, failed: r.failed.length, bare: r.bare || 0, error: r.failed.length ? r.failed[0].error : r.error,
    done: true, ended: Date.now() };
  await tell(done);
  if (!(await popupOpen())) pageSaved(id, done);
  return r;
}

// each picture into Downloads\Model Librarian Gallery with its note beside it; step(at, saved, failed) before each after the first
async function saveList(list, tabId, step = null) {
  await withCharacters(list);
  await withCivitai(list);
  await setupRules();
  await hush(true);
  let saved = 0, bare = 0;  // (bare: saved without the note beside it)
  // gen: what became of each one's generation data, for a CivitAI picture ("file": it came with its own; "written":
  // CivitAI's was written into it; "unwritten": CivitAI lists some, which this kind of file can't be given; "video":
  // a video, saved as it was uploaded; "unread": it couldn't be read first, so it was saved as CivitAI has it; "none")
  const failed = [], gen = [];
  try {
    for (const [i, raw] of list.entries()) {
      if (i && step) await step(i, saved, failed.length);
      const it = { ...raw, src: fullSize(raw.src) };
      gen.push(null);
      try {
        let held = null, name = fileNameFor(it, list.length > 1 && !it.name ? i : 0);
        if (REFERRED.test(it.src)) {  // (Pixiv: fetched with its referrer, then downloaded from here; an animation is made one file on the way)
          if (!(await isOn(PIXIV))) throw new Error(PIXIV.needed);
          const r = await hold(it.src, Array.isArray(it.frames) ? { frames: it.frames.slice(0, 1000) } : {});
          held = r.url;
          name = withExt(name, r.ext);
        }
        else if (CIVITAI_FILE.test(it.src)) {
          // (CivitAI: read first. Its address says .jpeg whatever the file is, and a file with no generation data of
          // its own is given CivitAI's. Its picture server lets any site read it: no permission is needed for that. One that
          // can't be read, or is too big for it, is downloaded as it is: a picture without its data beats none.)
          const r = await hold(it.src, { read: true, parameters: it.parameters || "" }).catch((e) => { if (e.direct) return null; throw e; });
          const kind = r && r.video ? Object.keys(MIME).find((k) => MIME[k] === r.video) || "mp4" : null;
          held = (r && r.url) || null;  // (a video isn't read, it may be very big: it is downloaded as it was uploaded)
          if (r) name = withExt(name, kind ? EXT[kind] : r.ext);
          gen[i] = !r ? "unread" : kind ? "video" : r.had ? "file" : r.wrote ? "written" : it.parameters ? "unwritten" : "none";
        }
        const release = () => { if (held) chrome.runtime.sendMessage({ target: "offscreen", type: "release", url: held }).catch(() => {}); };
        const put = (as) => chrome.downloads.download({ url: held || it.src, filename: `${FOLDER}/${as}`, conflictAction: "uniquify", saveAs: false });
        const id = await put(name).catch((e) => {  // (a name Chrome won't have, for a reason not known here: a plain one)
          if (!/filename/i.test(e.message)) throw e;
          return put(`picture${(name.match(/\.\w+$/) || [".jpg"])[0]}`);
        }).catch((e) => { release(); throw e; });
        const d = await downloaded(id).finally(release);
        const base = d.filename.split(/[\\/]/).pop();
        chrome.downloads.erase({ id }).catch(() => {});  // (out of Chrome's list: it's the Gallery's now)
        saved++;
        try {  // (the picture is on the disk by now: a note that can't be written doesn't make it one that didn't save)
          const note = JSON.stringify(noteFor(it));
          const noteId = await chrome.downloads.download({ url: `data:application/json;charset=utf-8,${encodeURIComponent(note)}`,
            filename: `${FOLDER}/${base}${NOTE}`, conflictAction: "overwrite", saveAs: false });
          await downloaded(noteId);
          chrome.downloads.erase({ id: noteId }).catch(() => {});
        } catch { bare++; }
      } catch (e) {
        failed.push({ src: it.src, error: e.message });
      }
    }
  } finally {
    await hush(false);
  }
  if (saved) offerCharacters(tabId, list);
  return { saved, failed, bare, gen, error: !saved && failed.length ? failed[0].error : undefined };
}

// The pictures of the page in the tab: a known site's reader says (the post's pictures, full size, with their artist);
// elsewhere, the big pictures on the page (the popup asks, so the tab can be read: activeTab).
async function galleryPage(tabId) {
  const site = siteAt((await chrome.tabs.get(tabId).catch(() => null))?.url);
  if (site && site.needed && !(await isOn(site))) return { items: [], known: true, error: site.needed };
  try {
    const r = await askReader(tabId, site, { type: "galleryPage" });
    if (r && r.items && r.items.length) return r;
    if (r && r.cant) return { items: [], known: true, error: r.cant };
  } catch {} // no reader on this page
  const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId }, func: () => {
    const seen = new Set();
    const films = [...document.querySelectorAll("video")].map((v) => ({ v, src: v.currentSrc || v.src }))
      .filter(({ v, src }) => /^https?:/.test(src) && v.clientWidth >= 300 && v.clientHeight >= 200)  // (one played in pieces has a blob: address: no file to save)
      .map(({ v, src }) => ({ src, thumb: v.poster || undefined, ext: ".mp4", page: location.href, title: document.title }));
    return [...document.images].filter((i) => i.naturalWidth >= 300 && i.naturalHeight >= 200 && /^https?:/.test(i.currentSrc || i.src))
      .map((i) => ({ src: i.currentSrc || i.src, thumb: i.src, page: location.href, title: document.title })).concat(films)
      .filter((x) => !seen.has(x.src) && seen.add(x.src)).slice(0, 100);
  } }).catch(() => [{}]);
  return { items: result || [], known: false };
}

// a picture or video right-clicked: what the site's reader knows of it, else itself and its page
async function saveImage(src, tab, video = false) {
  let items = null;
  if (tab && tab.id != null) items = await askReader(tab.id, siteAt(tab.url), { type: "galleryItemsFor", src }).catch(() => null);
  if (!Array.isArray(items) || !items.length) items = [{ src, page: tab && tab.url, title: tab && tab.title }];
  if (video) items = items.map((it) => ({ ext: ".mp4", ...it }));  // (for an address that doesn't say what the file is)
  const cant = items[0].cant || (video && !/^https?:/.test(String(items[0].src || "")) ? "This site plays the video in pieces and gives no file of it, so it can't be saved." : "");
  if (cant) return void chrome.notifications?.create(`ml-gallery-${Date.now()}`, { type: "basic", iconUrl: "icons/icon128.png", title: "Can't save it", message: cant });
  const r = await gallerySave(items, tab && tab.id);
  const unread = items[0].asShown === "unread";  // (a known site's post that couldn't be read: the picture as the page shows it)
  chrome.notifications?.create(`ml-gallery-${Date.now()}`, { type: "basic", iconUrl: "icons/icon128.png",
    title: r.saved ? `Saved for Model Librarian Gallery${r.saved > 1 ? ` (${r.saved})` : ""}` : "Didn't save it",
    message: !r.saved ? String(r.error || "")
      : unread ? "As the page shows it (it may be smaller than the original), without its artist or tags: the post couldn't be read. It's in the Gallery's New downloads."
        : r.bare ? "Without its artist, title or tags: the note beside it couldn't be written. It's in the Gallery's New downloads."
        : `${items[0].artist ? `By ${items[0].artist}. ` : ""}It's in the Gallery's New downloads, ready to file.` });
}

// ---------------------------------------------------------------- characters from booru posts
// "+ Character" on a post (content/booru.js): the post and each character's usual look are read here (lib/booru.js), the
// page's panel sorts them, and each is filed into Model Librarian's character list (1.24.0+). When ComfyUI isn't running,
// or its Model Librarian is older, it's left in Downloads\Model Librarian Gallery instead, for the Gallery to file.
const E_SITES = ["e621", "e926"];
const LOOKS_ASKED = 6;   // characters of one post whose look is asked of Danbooru
const LOOKS_KEPT = 300;  // looks remembered (each for a week)

// your characters by tag: Model Librarian's list when it's there (else as last heard), and the ones left for the Gallery since
async function knownCharacters() {
  const r = await withComfy((base) => comfy.api(base, "/ext/characters", { timeout: 5000 }));
  knownCharacters.live = !!(r && Array.isArray(r.characters));
  return locked(async () => {  // (two tabs adding characters at once: neither's is lost)
    let { charsKnown, charsLeft } = await chrome.storage.local.get({ charsKnown: [], charsLeft: [] });
    if (r && Array.isArray(r.characters)) {
      charsKnown = r.characters.map((c) => ({ id: c.id, tag: c.tag, name: c.name, aliases: c.aliases || [], series: c.series || "", outfits: c.outfits || [] }));
      charsLeft = charsLeft.filter((x) => !charsKnown.some((k) => B.hasTag(k, x.tag)));  // (the Gallery has filed it)
      await chrome.storage.local.set({ charsKnown, charsLeft });
    }
    return [...charsKnown, ...charsLeft];
  });
}

async function charDraft(msg) {
  const where = B.postOf(msg.url);
  if (!where) return { error: "This isn't a post Model Librarian can read" };
  const post = where.page ? B.postFromGroups(where, msg.groups || {}) : E_SITES.includes(where.site) ? await B.fetchE621(where) : await B.fetchDanbooru(where);
  const looks = {}, failed = [], skipped = [];
  if (!E_SITES.includes(post.site)) {  // (e621's characters aren't Danbooru's: the post alone says)
    const { looks: cache } = await chrome.storage.local.get({ looks: {} });
    for (const [k, v] of Object.entries(cache)) if (!v || Date.now() - v.at > B.LOOK_DAYS * 864e5) delete cache[k];
    // the one clicked first, then the others, up to LOOKS_ASKED (a group post would be many slow requests)
    const asked = Array.isArray(msg.only) && msg.only.length ? msg.only : msg.tag ? [msg.tag] : [];  // (the ones offered after a save, or the one clicked)
    const clicked = post.characters.filter((t) => asked.some((a) => B.norm(t) === B.norm(a)));
    const order = [...clicked, ...post.characters.filter((t) => !clicked.includes(t))];
    let busy = false;
    for (const [i, t] of order.entries()) {
      if (i >= LOOKS_ASKED || busy) { skipped.push(t); continue; }
      try { looks[t] = await B.fetchLook(t, cache); } catch (e) { looks[t] = null; failed.push(t); busy = e.status === 429; }  // (too many requests: no more now)
    }
    await locked(async () => {  // (with what another tab learned meanwhile)
      const { looks: now } = await chrome.storage.local.get({ looks: {} });
      const all = Object.entries({ ...now, ...cache }).filter(([, v]) => v && Date.now() - v.at <= B.LOOK_DAYS * 864e5);
      await chrome.storage.local.set({ looks: Object.fromEntries(all.sort((a, b) => b[1].at - a[1].at).slice(0, LOOKS_KEPT)) });
    });
  }
  const known = await knownCharacters();
  return { post, drafts: B.draftsFor(post, looks, known, Array.isArray(msg.only) && msg.only.length ? msg.only : msg.tag), failed, skipped,
    known: known.filter((k) => k.id).map((k) => ({ id: k.id, name: k.name, aliases: k.aliases || [], series: k.series || "", tag: k.tag || "", outfits: k.outfits || [] })) };
}

// a post's preview as a small picture (256 px at most) for the character, as a data: URL
async function smallPicture(src) {
  const res = await fetch(src, { credentials: "omit" });
  if (!res.ok) throw new Error(`The site said ${res.status}`);
  const bmp = await createImageBitmap(await res.blob());
  const k = Math.min(1, 256 / Math.max(bmp.width, bmp.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.85 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(bin)}`;
}

async function leaveForGallery(character, picture) {
  await hush(true);
  let note = null;
  try {
    const json = JSON.stringify(B.charFile(character, picture));
    const id = await chrome.downloads.download({ url: `data:application/json;charset=utf-8,${encodeURIComponent(json)}`,
      filename: `${FOLDER}/${B.charFileName(character.tag)}`, conflictAction: "uniquify", saveAs: false });
    note = await downloaded(id);
  } finally {
    await hush(false);
  }
  const { charsKnown } = await chrome.storage.local.get({ charsKnown: [] });
  await keepWaiting({ kind: "character", name: character.name, before: charsKnown.filter((k) => B.hasTag(k, character.tag)).map((k) => k.id) }, note, { character, picture });
  const outfits = character.outfit.tags.length ? [character.outfit.name] : [];
  await locked(async () => {
    const { charsLeft } = await chrome.storage.local.get({ charsLeft: [] });
    await chrome.storage.local.set({ charsLeft: [{ tag: character.tag, name: character.name, outfits }, ...charsLeft].slice(0, 200) });
  });
}

// a CivitAI image's recipe, left for the Gallery when ComfyUI isn't running: the Gallery reads it from CivitAI
async function recipeForGallery(msg) {
  const note = recipeNote(msg.url, msg.page);
  if (!note) return { error: "Only a CivitAI image can be left for the Gallery" };
  let file = null;  // (the note's download)
  await hush(true);
  try {
    const id = await chrome.downloads.download({ url: `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(note))}`,
      filename: `${FOLDER}/${recipeFileName(note.url)}`, conflictAction: "uniquify", saveAs: false });
    file = await downloaded(id);
  } catch (e) {
    return { error: `Couldn't leave it for the Gallery: ${e.message}` };
  } finally {
    await hush(false);
  }
  await keepWaiting({ kind: "recipe", name: `CivitAI image ${note.url.split("/").pop()}` }, file, { url: note.url, page: note.page });
  return { ok: true };
}

// ---------------------------------------------------------------- what waited for ComfyUI, sent when it's back
// A character or a recipe left for the Gallery is also kept here (what it is in `waiting`, the thing itself under a key of
// its own) and sent to Model Librarian once that answers. Its note's file says which of the two has it: gone means the
// Gallery took it (or you deleted it), and nothing is sent; there, it's removed first and sent then. After an answer that
// never came, Model Librarian's own list says whether it was saved after all. So each arrives once.
const bodyKey = (key) => `waits-${key}`;
const withWaiting = (fn, more = {}) => locked(async () => {
  const { waiting } = await chrome.storage.local.get({ waiting: [] });
  const next = fn(waiting);
  if (next !== waiting) { await chrome.storage.local.set({ waiting: next, ...more }); setAlarm(); }
  return next;
});
const patchWaiting = (w, patch) => { Object.assign(w, patch); return withWaiting((all) => all.map((x) => (x.key === w.key ? { ...x, ...patch } : x))); };

// note: the finished download of its file, as Chrome tells of it
async function keepWaiting(what, note, body) {
  const w = { ...what, file: note.id, path: note.filename, key: crypto.randomUUID(), at: Date.now() };
  const kept = await withWaiting((all) => (all.length >= WAITING_MOST ? all : [...all, w]), { [bodyKey(w.key)]: body }).then((all) => all.some((x) => x.key === w.key), () => false);
  if (!kept) await forgetNote(w);  // (no room: the Gallery's only, as its file is there)
}

async function letGo(w) {
  await chrome.storage.local.remove(bodyKey(w.key));  // (first: one stopped here is an entry with nothing in it, let go the next time)
  await withWaiting((all) => all.filter((x) => x.key !== w.key));
  await forgetNote(w);
}

// A note's download in Chrome's list, or null: once that list is cleared Chrome gives its numbers out again, so the same
// number may be a file of yours by now. Only one that this extension saved, under the very name of the note, is the note.
async function noteOf(w) {
  const [d] = w.path ? await chrome.downloads.search({ id: w.file }) : [];
  return d && d.byExtensionId === chrome.runtime.id && d.filename === w.path ? d : null;
}
const forgetNote = async (w) => { if (await noteOf(w)) await chrome.downloads.erase({ id: w.file }).catch(() => {}); };  // (out of Chrome's list; the file, if there, is the Gallery's)

// Is the note's file still there? true, false, or null when Chrome's list no longer has it. Asking is what makes Chrome
// look, but only so often (11 seconds apart as measured, now and then 14), and the answer after that has it:
// chromeLooks(true) waits for one that's sure (on a busy PC the answer itself takes a few seconds). Should it still be an
// old answer, nothing is made twice: Model Librarian's own list is asked as well (sendCharacter, sendRecipe).
async function chromeLooks(sure = false) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (sure) { await chrome.downloads.search({ limit: 1 }); await wait(15000); }
  await chrome.downloads.search({ limit: 1 });
  await wait(sure ? 6000 : 1000);
}
const noteThere = async (w) => { const d = await noteOf(w); return d ? d.exists : null; };

// the Gallery's note goes, so that it's sent from here only
async function removeNote(w) {
  if (!(await noteThere(w))) return;
  try {
    await chrome.downloads.removeFile(w.file);
  } catch (e) {
    if (!/already deleted/i.test(e.message)) throw new Error("Its file in Downloads is in use");
  }
}
async function claim(w, marks = {}) {  // (claimed is noted down first: one stopped in between is still sent from here)
  await patchWaiting(w, { claimed: true, ...marks });
  try { await removeNote(w); } catch (e) { await patchWaiting(w, { claimed: false }); throw e; }
}

// -> true: sent; false: it was there already. A character added to one with its tag, or to the one picked, adds its outfit
// once however often it's sent; one asked for as a new one would be made twice.
async function sendCharacter(base, w, body, there, all) {
  const { character, picture } = body;
  const marks = {};
  if (character.mode === "new") {
    const ids = ((await comfy.api(base, "/ext/characters")).characters || []).filter((c) => B.hasTag(c, character.tag)).map((c) => c.id);
    const since = ids.some((id) => !(w.before || []).includes(id));  // (one with its tag that wasn't there, and that this extension didn't make)
    if (since && w.claimed) return true;  // (sent before, and the answer never came)
    if (since && there) { await chromeLooks(true); there = await noteThere(w); }  // (the Gallery may have filed it since this pass began)
    if (since && !there) return false;
    if (!w.claimed) marks.before = ids;
  }
  await claim(w, marks);
  const r = await comfy.api(base, "/ext/characters", { method: "POST", body: { character, picture }, timeout: 15000 });
  const id = r && r.character && r.character.id;
  if (id && r.created) {  // (the others that wait mustn't take this one for theirs)
    const known = (x) => (x.kind === "character" && x.key !== w.key ? { ...x, before: [...(x.before || []), id] } : x);
    for (const x of all) Object.assign(x, known(x));
    await withWaiting((list) => list.map(known));
  }
  return true;
}

async function sendRecipe(base, w, body) {
  const id = body.url.split("/").pop();
  // is this image's recipe there since it was saved here: sent before without an answer, by the Gallery, or saved again since?
  const saved = async () => ((await comfy.api(base, "/recipes", { timeout: 30000 })).recipes || [])
    .some((r) => (civitaiImage(r.source_url) || "").split("/").pop() === id && Number(r.created) >= Math.floor(w.at / 1000));
  const already = async () => { const was = !!w.claimed; await removeNote(w); return was; };
  if (await saved()) return already();
  const { recipe, thumb } = await comfy.api(base, "/recipe/analyze", { method: "POST", body: { url: body.url }, timeout: 60000 });
  if (!recipe) throw Object.assign(new Error("Model Librarian found no recipe in it"), { status: 422 });
  await chromeLooks();  // (reading it took a while: the Gallery may have it by now)
  if (!w.claimed && (await noteThere(w)) === false) return false;
  if (await saved()) return already();
  await claim(w);
  const source = { ...recipe.source, url: (recipe.source && recipe.source.url) || body.page };
  await comfy.api(base, "/recipes", { method: "POST", body: { recipe: { ...recipe, source, created: Math.floor(Date.now() / 1000) }, thumb }, timeout: 30000 });
  return true;
}

let delivering = false, deliverNext = null;
async function deliver(conn) {
  if (delivering) { deliverNext = conn; return; }
  delivering = true;
  const sent = [], refused = [];
  try {
    const { waiting } = await chrome.storage.local.get({ waiting: [] });
    if (!waiting.length || (conn.ok && waiting.every((w) => (w.next || 0) > Date.now()))) return;
    await chromeLooks(true);
    for (const w of waiting) {
      if (!w.claimed && (await noteThere(w)) === false) { await letGo(w); continue; }  // (the Gallery took it, or you deleted it)
      if (!conn.ok || (w.next || 0) > Date.now() || (w.kind === "character" && !comfy.newer(conn.version, "1.24.0"))) continue;
      const body = (await chrome.storage.local.get(bodyKey(w.key)))[bodyKey(w.key)];
      if (!body) { await letGo(w); continue; }
      try {
        if (await (w.kind === "character" ? sendCharacter(conn.base, w, body, await noteThere(w), waiting) : sendRecipe(conn.base, w, body))) sent.push(w);
        await letGo(w);
      } catch (e) {
        if (e.status === 0) break;  // ComfyUI went away again: they still wait
        if (e.status === 422 && !w.claimed) { refused.push({ ...w, error: e.message }); await letGo(w); }  // (an image with no recipe in it)
        else await patchWaiting(w, tryAgain(w, e.message));  // (never dropped once its note is gone: this is the only copy)
      }
    }
  } finally {
    delivering = false;
    if (sent.length || refused.length) await saySent(sent, refused);
    const then = deliverNext;
    deliverNext = null;
    if (then && then.ok && !conn.ok) deliver(then).catch(() => {});  // (ComfyUI came back while the notes were being looked at)
  }
}

// what was sent is said once, in a notification, and in the popup for a day
async function saySent(sent, refused) {
  const text = [...(sent.length ? [`${listed(sent)}.`] : []), ...refused.map((w) => `Not ${w.name}: ${w.error}`)].join("\n");
  await chrome.storage.local.set({ delivered: { at: Date.now(), text, sent: sent.length } });
  const { settings } = await load();
  if (settings.notify) chrome.notifications?.create(`ml-sent-${Date.now()}`, { type: "basic", iconUrl: "icons/icon128.png",
    title: sent.length ? "Sent to Model Librarian" : "Model Librarian couldn't take it", message: text, priority: refused.length ? 1 : 0 });
}

// a CivitAI image's recipe, opened in ComfyUI (Model Librarian 1.29.0+): every open ComfyUI page is told, the first one
// takes it, and nothing is queued there. clients: how many pages were told; with none, nothing opened
async function openRecipe(msg) {
  const image = civitaiImage(msg.url);
  if (!image || !msg.recipe || typeof msg.recipe !== "object" || Array.isArray(msg.recipe)) return { error: "Only a CivitAI image's recipe can be opened from here" };
  const r = await withComfy((base) => comfy.api(base, "/gallery/open", { method: "POST", body: { recipe: msg.recipe, name: `CivitAI image ${image.split("/").pop()}`, from: "civitai" } }));
  if (r && r.status === 404) return { error: "Update Model Librarian to 1.29.0 or newer to open a recipe from here" };
  return r && r.error ? r : { clients: Number(r && r.clients) || 0 };
}

async function charSave(msg) {
  const post = msg.post || {};
  const where = B.postOf(String(post.url || ""));
  if (!where || !Array.isArray(msg.drafts)) return { error: "Nothing to save" };
  const from = { ...post, site: where.site, id: where.id };  // (the post's own address says which)
  const preview = B.pictureFrom(post.preview);  // (only from the booru's own picture servers)
  const picture = preview && B.isGeneral(from) ? await smallPicture(preview).catch(() => null) : null;
  const results = [];
  for (const d of msg.drafts.slice(0, 12)) {
    if (!d || !Array.isArray(d.buckets) || !d.tag) continue;
    const character = B.importOf(d, from);
    const r = await withComfy((base) => comfy.api(base, "/ext/characters", { method: "POST", body: { character, picture }, timeout: 15000 }));
    if (r && r.character) { results.push({ tag: character.tag, name: r.character.name, where: "ml", created: !!r.created }); continue; }
    // left for the Gallery only when ComfyUI isn't there (or its Model Librarian is too old to take it): any other answer
    // is said as it is (a timeout may have saved it after all: filing it twice would make two)
    const off = !r || r.status === undefined || r.status === 0, old = r && [404, 405].includes(r.status);
    if (!off && !old) {
      results.push({ tag: character.tag, name: character.name,
        error: r.status === -1 ? "Model Librarian didn't answer in time: it may have saved it anyway, so look in Character Select before trying again" : r.error || "Model Librarian couldn't save it" });
      continue;
    }
    try {
      await leaveForGallery(character, picture);
      results.push({ tag: character.tag, name: character.name, where: "gallery", why: old ? "update" : "off" });
    } catch (e) {
      results.push({ tag: character.tag, name: character.name, error: `Couldn't leave it for the Gallery: ${e.message}` });
    }
  }
  return { results };
}

// ---------------------------------------------------------------- messages from the page and the popup
// The popup may ask anything. A script of the extension in a web page asks only for what its own panel there does
// (lib/asks.js): the settings, the list's Remove and Clear, and anything another site's panel does aren't a page's to ask.
// On the sites turned on from the popup (lib/sites.js) the script may ask only while its site is on.
const mayAsk = askTable([...(chrome.runtime.getManifest().content_scripts || []), ...SITES.flatMap(scriptsOf)]);
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || (msg && msg.target === "offscreen")) return false;
  // the extension's own pages (the popup, even opened in a tab) vs. its scripts running inside web pages
  const fromPage = !String(sender.url || "").startsWith(`chrome-extension://${chrome.runtime.id}/`);
  if (fromPage && !mayAsk(sender.url, msg && msg.type)) { reply({ error: "not from this page" }); return false; }
  if (msg && msg.type === "enqueue") {
    const no = queueable(msg.item);
    if (no) { reply({ error: no }); return false; }
  }
  const site = fromPage ? siteAt(sender.url) : null;
  (async () => {
    if (site && !(await isOn(site))) return { error: `${site.name} is turned off: turn it on in the extension's popup.` };
    switch (msg && msg.type) {
      case "siteOn": return sitesTurnedOn(SITES.filter((s) => (msg.sites || []).includes(s.key)));  // (the popup asked Chrome for them, in the click)
      case "siteOff": return turnOff(SITES.find((s) => s.key === msg.site));
      case "look": await fresh(); return { ok: true };  // (a panel opened, or its tab came to the front: is ComfyUI still there?)
      case "model": return modelInfo(msg.page);
      case "companions": return companions(msg.baseModel, msg.fileName);
      case "recipe": return withComfy((base) => comfy.api(base, "/recipe/analyze", { method: "POST", body: { url: msg.url }, timeout: 60000 }));
      case "saveRecipe": return withComfy((base) => comfy.api(base, "/recipes", { method: "POST", body: { recipe: msg.recipe, thumb: msg.thumb } }));
      case "openRecipe": return openRecipe(msg);
      case "galleryRecipe": return recipeForGallery(msg);
      case "galleryImage": return civitaiSave(msg, fromPage ? sender.tab && sender.tab.id : msg.tabId);
      case "promptoStatus": return withComfy(async (base) => {
        const st = await comfy.api(base, "/prompto/status", { raw: true }).catch(() => null);
        return { recipe: !!(st && Array.isArray(st.capture_kinds) && st.capture_kinds.includes("recipe")) };
      });
      case "prompto": return withComfy((base) => comfy.api(base, "/prompto/captures", { raw: true, method: "POST",
        body: { kind: "recipe", source: "Model Librarian for Chrome", title: msg.recipe.title || "Recipe", recipe: msg.recipe, thumb: msg.thumb } }));
      case "badges": return badges(msg.modelIds || []);
      case "getModels": { // a collection (or its updates): queued one by one in the background, progress in storage
        const items = collectItems(msg.items || (msg.modelIds || []).map((id) => ({ id })));
        if (!items.length) return { error: "Nothing to get" };
        const job = { started: Date.now(), host: String(msg.host || ""), page: String(msg.page || "").slice(0, 300), what: msg.what === "updates" ? "updates" : "models",
          total: items.length, pending: items, results: [] };
        const now = await withCollect((c) => Q.collectAdd(c, job));  // (it waits its turn if another is still being queued)
        runCollect();
        if (!Q.collectHas(now, job.started)) return { error: `${Q.COLLECT_WAITING} collections are already waiting their turn: start this one when one of them is through.` };
        return { started: now.started === job.started, waiting: now.started !== job.started, total: items.length };
      }
      case "getUpdate": { // the newer version a badge points at: its best file
        const r = await bestFile(msg.host, msg.modelId, msg.versionId);
        if (!r.item) return r;
        const q = await withQueue((qq) => Q.enqueue(qq, r.item));
        pump();
        return { queued: q.added, name: r.name, title: r.item.title };
      }
      case "saveForLater": {
        const entry = laterEntry(msg.entry);  // (only what the list shows is kept: the model's number, name, type and page)
        if (!entry) return { error: "Nothing to save" };
        return locked(async () => {
          const { saved = [] } = await chrome.storage.local.get({ saved: [] });
          const rest = saved.filter((x) => x.modelId !== entry.modelId);
          await chrome.storage.local.set({ saved: msg.remove ? rest : [{ ...entry, added: Date.now() }, ...rest].slice(0, 200) });
          return { ok: true };
        });
      }
      case "urlPlan":
        if (queueable({ kind: "url", url: msg.url, folder: msg.folder })) return { error: "Only a file on huggingface.co" };
        return withComfy(async (base, conn) => {
          const r = await comfy.api(base, "/ext/download-url", { method: "POST", body: { url: msg.url, folder: msg.folder, dry_run: true }, timeout: URL_WAIT });
          return (await onlyTheName(conn, r)) ? { ...r, status: "taken" } : r;
        });
      case "hfHave": { // which of a HuggingFace repository's files are in the library already, by the SHA256 listed for each
        const hashes = shaList(msg.hashes);
        if (!hashes.length) return { hashes: {} };
        return withComfy((base) => comfy.api(base, "/ext/lookup", { method: "POST", body: { hashes } }));
      }
      case "civarchive": return withComfy((base) => comfy.api(base, "/ext/civarchive", { method: "POST", body: { sha256: msg.sha256 }, timeout: 45000 }));
      case "enqueue": {
        const out = await withQueue((q) => (Q.nameTaken(q, msg.item) ? { error: sameNameError(msg.item) }
          : Q.enqueue(q, { ...msg.item, pageUrl: httpsOnly(msg.item.pageUrl) })));  // (the popup shows it as a link)
        if (out.error) return out;
        pump();
        return { ok: true, item: out.item, added: out.added };
      }
      case "state": return load();
      case "gallerySave": return gallerySave(msg.items, fromPage ? sender.tab && sender.tab.id : msg.tabId, !fromPage);
      case "charDraft": return charDraft(msg);
      case "charSave": return charSave(msg);
      case "charList": return withComfy((base) => comfy.api(base, "/ext/characters", { timeout: 5000 }));
      case "charLink": { // a LoRA you have, as one of your characters' (CivitAI's panel)
        if (!/^chr_[a-z0-9]{1,32}$/.test(String(msg.id || "")) || typeof msg.rel !== "string" || !msg.rel) return { error: "Nothing to link" };
        return withComfy((base) => comfy.api(base, `/characters/${msg.id}/lora`, { method: "POST", body: { name: msg.rel } }));
      }
      case "galleryPage": return galleryPage(msg.tabId);
      case "retry": { // in Model Librarian when it still has the download (it carries on from where it stopped)
        const { queue, conn } = await load();
        const x = queue.find((i) => i.key === msg.key);
        if (x && x.jobId && x.status === "error") {
          try {
            const r = await comfy.api(x.base || conn.base, `/jobs/${encodeURIComponent(x.jobId)}/retry`, { method: "POST" });
            if (r && r.job) { await withQueue((q) => ({ queue: Q.resumed(q, x.key, r.job) })); pump(); return { ok: true, resumed: true }; }
          } catch {} // not there any more: sent again from the start
        }
        await withQueue((q) => ({ queue: Q.retry(q, msg.key) }));
        pump();
        return { ok: true };
      }
      case "cancel": { // stop it in Model Librarian too, not just here
        const { queue, conn } = await load();
        const x = queue.find((i) => i.key === msg.key);
        if (x && x.jobId && x.status === "downloading") {
          try { await comfy.api(x.base || conn.base, `/jobs/${encodeURIComponent(x.jobId)}/cancel`, { method: "POST" }); }
          catch (e) { if (e.status !== 404) return { error: `Model Librarian didn't cancel it: ${e.message}` }; }
        }
        await withQueue((q) => ({ queue: Q.cancel(q, msg.key) }));
        return { ok: true };
      }
      case "schedule": await withQueue((q) => ({ queue: Q.schedule(q, msg.key, msg.until, msg.why) })); return { ok: true };
      case "remove": await withQueue((q) => ({ queue: Q.remove(q, msg.key) })); return { ok: true };
      case "clear": await withQueue((q) => ({ queue: Q.clearFinished(q) })); return { ok: true };
      case "settings": { // any of base ("" = find it), saved, notify, withNeeds
        const patch = { ...msg };
        delete patch.type;
        if ("base" in patch) {
          patch.base = patch.base ? comfy.normalizeBase(patch.base) : "";
          const { settings } = await load();
          if (patch.base && !settings.saved.includes(patch.base)) patch.saved = [...settings.saved, patch.base];
        }
        if (patch.forget) {
          const { settings } = await load();
          patch.saved = settings.saved.filter((b) => b !== patch.forget);
          if (settings.base === patch.forget) patch.base = "";
          // its permission goes too (loopback addresses are part of the extension itself). It was asked for the host,
          // whatever the port (the popup's Save), so that is what's given back, unless another saved address is on that host
          const originOf = (b) => { try { return comfy.originPattern(b); } catch { return null; } };
          const origin = originOf(patch.forget);
          if (origin && !comfy.isLoopback(patch.forget) && !patch.saved.some((b) => originOf(b) === origin)) {
            chrome.permissions.remove({ origins: [origin] }).catch(() => {});
          }
          delete patch.forget;
        }
        await saveSettings(patch);
        pump(); // the popup isn't kept waiting for a whole send pass
        return load();
      }
      // the one setting a page's panel has too (its "Get the missing ones when I download the model"): the others,
      // the ComfyUI address above all, stay the popup's
      case "withNeeds": await saveSettings({ withNeeds: msg.on !== false }); return { ok: true };
      case "scan": {
        await setupRules();
        const { settings } = await load();
        return comfy.detectAll(settings.saved);
      }
      case "waitsForget": {
        const w = (await chrome.storage.local.get({ waiting: [] })).waiting.find((x) => x.key === msg.key);
        if (w) await letGo(w);
        return { ok: true };
      }
      case "pump": await pump(); return load();
      default: return { error: "unknown message" };
    }
  })().then(reply, (e) => reply({ error: String(e && e.message || e) }));
  return true; // answers asynchronously
});

// ---------------------------------------------------------------- right-click a CivitAI model link
const LINKS = ["https://civitai.com/models/*", "https://civitai.green/models/*", "https://civitai.red/models/*"];
function setupMenu() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "ml-download", title: "Download with Model Librarian", contexts: ["link"], targetUrlPatterns: LINKS });
    chrome.contextMenus.create({ id: "ml-gallery", title: "Save to Model Librarian Gallery", contexts: ["image", "video"] });
    chrome.contextMenus.create({ id: "ml-characters", title: "Add characters from this post", contexts: ["page"], documentUrlPatterns: POSTS });
  });
}

async function downloadLink(url) {
  let u;
  try { u = new URL(url); } catch { return; }
  const m = u.pathname.match(/^\/models\/(\d+)/);
  if (!m) return;
  let r;
  try { r = await bestFile(u.hostname, m[1], u.searchParams.get("modelVersionId")); } catch (e) { r = { error: e.message }; }
  let title, message;
  if (r.item) {
    const q = await withQueue((qq) => Q.enqueue(qq, r.item));
    pump();
    title = q.added ? "Queued for Model Librarian" : "Already in the download list";
    message = r.item.title + (r.best ? " (best file for your PC)" : "");
  } else if (r.have) { title = "Already in your library"; message = r.name || ""; }
  else { title = "Couldn't queue it"; message = `${r.name ? r.name + ": " : ""}${r.skip || r.error || ""}`; }
  chrome.notifications?.create(`ml-menu-${Date.now()}`, { type: "basic", iconUrl: "icons/icon128.png", title, message: String(message) });
}
chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "ml-download" && info.linkUrl) downloadLink(info.linkUrl);
  // + Character, and any save from Pixiv, need the site turned on: Chrome is asked right here, in the click (it asks
  // nobody when the site is on already). Everywhere else the click itself lets the extension into this one page.
  const site = siteAt(info.pageUrl || (tab && tab.url));
  const allowed = (needed) => (site && needed ? chrome.permissions.request({ origins: originsOf(site) }).catch(() => isOn(site)) : Promise.resolve(true));
  const refused = (title, message) => chrome.notifications?.create(`ml-site-${Date.now()}`, { type: "basic", iconUrl: "icons/icon128.png", title, message });
  if (info.menuItemId === "ml-gallery" && info.srcUrl) {
    allowed(site && site.needed).then((ok) => (ok ? saveImage(info.srcUrl, tab && { ...tab, url: tab.url || info.pageUrl }, info.mediaType === "video") : refused("Not saved", site.needed)));
  }
  if (info.menuItemId === "ml-characters" && tab && tab.id != null) {
    allowed(true).then((ok) => (ok ? openCharacters(tab, info.pageUrl || tab.url) : refused("Add characters", `${site.name} is turned off: turn it on in the extension's popup.`)));
  }
});

// ---------------------------------------------------------------- the picture sites, each turned on from the popup
// (lib/sites.js) What is on is what Chrome says the extension may read. The scripts registered are made to match it
// when this worker starts (an update forgets them), and whenever a site is turned on or off, here or in Chrome's own
// settings; one that goes on or off also does in its pages already open.
const PIXIV = SITES.find((s) => s.key === "pixiv");
const isOn = (site) => chrome.permissions.contains({ origins: originsOf(site) }).catch(() => false);
async function sitesOn() {
  const on = await Promise.all(SITES.map(isOn));
  return SITES.filter((_, i) => on[i]);
}
let syncing = Promise.resolve();
function syncSites() {
  syncing = syncing.catch(() => {}).then(async () => {
    const on = await sitesOn();
    const { remove, add } = scriptChanges(on.map((s) => s.key), await chrome.scripting.getRegisteredContentScripts());
    if (remove.length) await chrome.scripting.unregisterContentScripts({ ids: remove });
    if (add.length) await chrome.scripting.registerContentScripts(add);
    return on;
  });
  return syncing;
}

const READER = ["content/shared.js", "content/gallery.js"];
async function putReader(tabId, quiet) {
  await chrome.scripting.executeScript({ target: { tabId }, func: (q) => { window.__mlQuiet = q; }, args: [quiet] });
  await chrome.scripting.executeScript({ target: { tabId }, files: READER });
}
// what the site's reader says of the page in a tab. Not there (its site is off, or the page was open before it was turned
// on): put into this page, without the Save button when the site is off. The click on the menu or the popup is what
// lets the extension into the page then (activeTab).
async function askReader(tabId, site, msg) {
  try { return await chrome.tabs.sendMessage(tabId, msg); }
  catch (e) {
    if (!site) throw e;
    await putReader(tabId, !(await isOn(site)));
    return chrome.tabs.sendMessage(tabId, msg);
  }
}

async function sitesTurnedOn(sites) {
  const on = await syncSites();
  for (const s of sites.filter((x) => on.includes(x))) {
    for (const t of await chrome.tabs.query({ url: s.on }).catch(() => [])) await putReader(t.id, false).catch(() => {});  // (a tab that can't be reached: when it's loaded next)
    for (const t of s.posts ? await chrome.tabs.query({ url: s.posts }).catch(() => []) : []) {
      await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["content/booru.js"] }).catch(() => {});
    }
  }
  return { on: on.map((s) => s.key) };
}

async function sitesTurnedOff() {
  const on = await syncSites();
  const sites = SITES.filter((s) => !on.includes(s)).map((s) => s.key);
  for (const t of await chrome.tabs.query({}).catch(() => [])) chrome.tabs.sendMessage(t.id, { type: "siteOff", sites }).catch(() => {});
  return { on: on.map((s) => s.key) };
}

async function turnOff(site) {
  if (!site) return { error: "Not a site" };
  const { origins = [] } = await chrome.permissions.getAll();
  const its = grantedOf(site, origins);
  if (its.length) await chrome.permissions.remove({ origins: its });
  return sitesTurnedOff();
}

syncSites().catch((e) => console.warn("Model Librarian: couldn't set the picture sites' scripts", e));
chrome.permissions.onAdded.addListener((p) => { sitesTurnedOn(SITES.filter((s) => grantedOf(s, p.origins).length)).catch(() => {}); });
chrome.permissions.onRemoved.addListener(() => { sitesTurnedOff().catch(() => {}); });

// From a version that had the picture sites from the start: Chrome leaves on the ones it had as host permissions. If
// any went off with the update, that is said once: their Save buttons would only seem to have gone.
async function sayWhatWentOff(previous) {
  if (!previous || previous.localeCompare("0.14.0", undefined, { numeric: true }) >= 0) return;
  const on = await syncSites();
  if (on.length === SITES.length) return;
  chrome.notifications?.create("ml-sites", { type: "basic", iconUrl: "icons/icon128.png", title: "Picture sites are now turned on one by one",
    message: "To have the Save button back on Pixiv, X and the others you use, turn them on in the extension's popup." });
}

// "Add characters from this post": the page's panel; in a tab opened before the extension was (re)loaded, its script is
// put in first. A page that isn't a post (Gelbooru's lists share its post pages' address) is told so.
async function openCharacters(tab, url) {
  const say = (message) => chrome.notifications?.create(`ml-chars-${Date.now()}`, { type: "basic", iconUrl: "icons/icon128.png", title: "Add characters", message });
  if (!B.postOf(url)) return say("Open a post first: this page isn't one.");
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "charOpen" });
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content/booru.js"] });
      await chrome.tabs.sendMessage(tab.id, { type: "charOpen" });
    } catch (e) { say(`Couldn't open it here: ${e.message}`); }
  }
}

// ---------------------------------------------------------------- wake-ups
chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
  setupRules();
  setupMenu();
  pump();
  if (reason === "update") {
    sayWhatWentOff(previousVersion).catch(() => {});
    sitesTurnedOn(SITES).catch(() => {});  // (the buttons on pages already open are the old version's, and can't save any more: they get this one's)
  }
});
chrome.runtime.onStartup.addListener(() => { setupRules(); setupMenu(); pump(); });
setAlarm();
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "pump") pump(); });
chrome.tabs.onUpdated.addListener((_id, info, tab) => {
  if (info.status === "complete" && tab.url && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(tab.url)) pump();
});
chrome.storage.local.get({ queue: [] }).then(({ queue }) => updateBadge(queue));
setupRules();
