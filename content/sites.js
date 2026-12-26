// A "Model Librarian" panel on HuggingFace file pages and CivArchive pages.
//  - HuggingFace: the file on the page, into the ComfyUI folder you pick (guessed from its path and name). On a model
//    repository's front page or one of its folders: every model file in it, each with its folder.
//  - CivArchive: every file the page links by SHA256: already yours, or its live copies (CivitAI re-uploads,
//    HuggingFace mirrors) planned into the right folder by Model Librarian; other hosts as links. On a model
//    page, CivitAI's own download is offered first (CivArchive mirrors CivitAI's ids).
// Like the CivitAI panel, it lives in a shadow root and follows the address (both sites are single-page apps).
(() => {
  if (window.__mlSites) return;
  window.__mlSites = true;

  const CSS = `
    :host { all: initial; }
    .wrap { color-scheme: dark; position: fixed; right: 18px; bottom: 18px; z-index: 2147483000; font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: #e8e8ea; }
    .pill { display: inline-flex; align-items: center; gap: 8px; height: 34px; padding: 0 14px 0 10px; border-radius: 999px; border: 1px solid #3a3d46;
      background: rgba(22,23,28,.92); color: #e8e8ea; cursor: pointer; box-shadow: 0 6px 18px rgba(0,0,0,.35); font: 600 12.5px system-ui, sans-serif; }
    .pill:hover { border-color: #2f7cf6; }
    img.ic { width: 18px; height: 18px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #777; flex: none; }
    .dot.ok { background: #3fb950; } .dot.wait { background: #d29922; }
    .panel { width: 380px; max-width: calc(100vw - 36px); max-height: 70vh; overflow: auto; border-radius: 12px; border: 1px solid #3a3d46; background: rgba(22,23,28,.97); box-shadow: 0 12px 32px rgba(0,0,0,.45); }
    .head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #2c2f37; font-weight: 600; }
    .head .x { margin-left: auto; background: none; border: 0; color: #9a9aa3; font-size: 18px; cursor: pointer; }
    .body { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 8px; }
    .dim { color: #9a9aa3; font-size: 12px; } .warn { color: #e3b341; font-size: 12px; } .err { color: #f0727e; font-size: 12px; } .ok { color: #3fb950; }
    .item { display: flex; align-items: center; gap: 8px; padding: 8px; border: 1px solid #2c2f37; border-radius: 9px; background: #191a20; }
    .item .meta { flex: 1; min-width: 0; } .fn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
    button.dl { flex: none; border: 0; border-radius: 8px; padding: 6px 12px; background: #1f6ae0; color: white; font: 600 12px system-ui, sans-serif; cursor: pointer; }
    button.dl.ghost { background: #2c2f37; color: #e8e8ea; }
    a.lnk { color: #7fb0ff; font-size: 12px; }
    select { background: #111216; color: #e8e8ea; border: 1px solid #3a3d46; border-radius: 7px; padding: 4px 6px; font: inherit; }
    .state { flex: none; font-size: 12px; } .q { color: #e3b341; }
    .item.col { flex-direction: column; align-items: stretch; gap: 5px; }
    .line { display: flex; align-items: center; gap: 8px; min-width: 0; } .line .fn { flex: 1; min-width: 0; }
    .line .where { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `;
  const ICON = chrome.runtime.getURL("icons/icon32.png");
  const host = document.createElement("div");
  host.id = "model-librarian-ext";
  // closed: the page's own scripts can't reach into the panel, so they can't read it or press its buttons
  const root = host.attachShadow({ mode: "closed" });
  const wrap = Object.assign(document.createElement("div"), { className: "wrap" });
  root.append(Object.assign(document.createElement("style"), { textContent: CSS }), wrap);

  // (the panel's building blocks and the list's keys: content/shared.js, which the tests check)
  // (and what a HuggingFace address is, a file's folder guessed from its name, and reading HuggingFace's file list)
  const { h, fmtSize, looking, usedIn, notThere, send, planKey, urlKey: keyOfUrl, nameTaken, FOLDERS, guessFolder, hfPage, hfTreeUrl, hfFileUrl, hfModelFiles, hfNext } = MLShared;

  // repo: a repository's file list ({loading} | {files, more} | {error, none}); folders: the folder picked for a file of
  // it (by its path), where it isn't the guess; have: its files that are in the library already, by SHA256
  const s = { page: null, key: null, open: false, queue: [], conn: { ok: false }, folder: null, plan: null, files: {}, retries: {}, error: null,
    repo: null, folders: {}, have: {} };
  const look = () => send({ type: "look" });  // is ComfyUI still there? (content/shared.js: looking says when)

  function page() {
    if (location.hostname === "huggingface.co") return hfPage(location.href);
    if (/(^|\.)civarchive\.com$/.test(location.hostname)) {
      const shaPath = location.pathname.match(/^\/sha256\/([0-9a-f]{64})/i);
      const model = location.pathname.match(/^\/models\/(\d+)/);
      const v = new URLSearchParams(location.search).get("modelVersionId");
      if (!shaPath && !model) return null;
      return { site: "ca", sha: shaPath ? shaPath[1].toLowerCase() : null, modelId: model ? Number(model[1]) : null, versionId: v && /^\d+$/.test(v) ? Number(v) : null };
    }
    return null;
  }

  const stateLabel = (q, fallback) => {
    if (!q) return fallback;
    if (q.status === "downloading") return h("span", { class: "state" }, q.total ? `${Math.floor((100 * q.done) / q.total)}%` : "Starting…");
    if (q.status === "queued") return h("span", { class: "state q" }, s.conn.ok ? "Sending…" : "Queued");
    if (q.status === "done" || q.status === "have") return h("span", { class: "state ok", title: q.dest || "" }, q.status === "done" ? "✓ Downloaded" : "✓ In your library");
    if (q.status === "error" || q.status === "cancelled") return h("button", { class: "dl ghost", title: q.error || "Cancelled", onclick: () => send({ type: "retry", key: q.key }) }, "Retry");
    if (q.status === "scheduled") return h("span", { class: "state q", title: q.why || "" }, `⏰ ${new Date(q.notBefore).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`);
    return fallback;
  };

  // a file put in the download list; one it doesn't take is said (its name is taken in that folder)
  const enqueue = (item) => send({ type: "enqueue", item }).then((r) => { s.error = (r && r.error) || null; render(); });
  const TAKEN = "Name taken";

  // ---------------------------------------------------------------- HuggingFace
  async function planHf() {
    const p = s.page;
    s.plan = null;
    render();
    const r = await send({ type: "urlPlan", url: p.url, folder: s.folder });
    if (s.page === p) { s.plan = r; render(); }
  }

  function hfBody(body) {
    const p = s.page;
    const q = s.queue.find((x) => x.key === keyOfUrl(p.url, s.folder));
    const plan = s.plan || {};
    body.append(h("div", { class: "item" },
      h("div", { class: "meta" }, h("div", { class: "fn", title: p.path }, p.name), h("div", { class: "dim" }, p.repo, plan.size ? ` · ${fmtSize(plan.size)}` : ""),
        plan.error && !plan.offline ? h("div", { class: "err" }, plan.error) : null),  // (ComfyUI not running: said once, above)
      stateLabel(q, plan.status === "have" ? h("span", { class: "state ok" }, "✓ In your library")
        : plan.status === "downloading" ? h("span", { class: "state" }, "Downloading")  // (asked for in ComfyUI itself)
        : plan.status === "taken" || nameTaken(s.queue, p.url, s.folder) ? h("span", { class: "state q" }, TAKEN)
        : h("button", { class: "dl", "aria-label": `Download ${p.name}`, onclick: () => enqueue({ kind: "url", url: p.url, folder: s.folder, title: `${p.repo}: ${p.name}`, file: p.name, size: plan.size || null, pageUrl: p.url }) }, "Download"))));
    if (!q && plan.status === "taken") body.append(h("div", { class: "warn" }, `${s.folder} already has a file named ${p.name}, and Model Librarian can't tell whether it's this very file. If it isn't, pick another folder.`));
    else if (!q && nameTaken(s.queue, p.url, s.folder)) body.append(h("div", { class: "warn" }, `Another file named ${p.name} is on its way into ${s.folder}. Pick another folder for this one.`));
    body.append(h("div", { class: "row", style: "display:flex;align-items:center;gap:8px" }, h("span", { class: "dim" }, "Into"),
      h("select", { "data-list": "folder", "aria-label": "Folder in ComfyUI's models", onchange: (e) => { s.folder = e.target.value; planHf(); } }, FOLDERS.map((f) => h("option", { value: f, selected: f === s.folder }, f))),
      h("span", { class: "dim" }, `/${p.name}`)));
    body.append(h("div", { class: "dim" }, "The folder is a guess from the file's path and name: change it if it's wrong. The SHA256 HuggingFace lists is checked."));
  }

  // ---------------------------------------------------------------- a HuggingFace repository
  // Its model files, from HuggingFace's own file list (its public API, asked from this page as the site itself does: a
  // private or gated repository you're signed in to is listed too). Read when the panel is opened, not before.
  const LIST_PAGES = 5;  // of 1000 entries each, files of every kind
  const LISTED = 200;    // model files shown (and asked of Model Librarian in one go)
  async function listRepo() {
    const p = s.page;
    s.repo = { loading: true };
    s.have = {};
    render();
    let out;
    try {
      const files = [];
      let url = hfTreeUrl(p), pages = 0, more = false;
      while (url) {
        if (++pages > LIST_PAGES) { more = true; break; }
        const r = await fetch(url, { headers: { Accept: "application/json" } });
        if (!r.ok) throw Object.assign(new Error(`HuggingFace answered ${r.status}`), { status: r.status });
        files.push(...hfModelFiles(await r.json()));
        url = hfNext(r.headers.get("Link"));
      }
      files.sort((a, b) => a.path.localeCompare(b.path));
      out = { files, more };
    } catch (e) {
      const none = [401, 403, 404].includes(e.status);  // (not a model repository, or one to sign in for)
      out = { files: [], none, error: none ? "No model repository to read here, or one you'd have to sign in to HuggingFace for." : `Couldn't read the file list: ${e.message}` };
    }
    if (s.page !== p) return;
    s.repo = out;
    render();
    askHave();
  }
  // which of the listed files are in the library already (by the SHA256 HuggingFace lists for each)
  async function askHave() {
    const p = s.page;
    const shas = [...new Set(((s.repo && s.repo.files) || []).slice(0, LISTED).map((f) => f.sha).filter(Boolean))];
    if (!shas.length) return;
    const r = await send({ type: "hfHave", hashes: shas });
    if (s.page !== p || !r || r.error) return;  // (ComfyUI not running: asked again when it's there)
    s.have = Object.fromEntries(Object.entries(r.hashes || {}).filter(([, v]) => v && v.status === "have"));
    render();
  }

  function repoBody(body) {
    const p = s.page, r = s.repo || { loading: true };
    const where = p.dir ? `${p.repo}/${p.dir}` : p.repo;
    if (r.loading) return void body.append(h("div", { class: "dim" }, "Reading the repository's file list…"));
    if (r.error) return void body.append(h("div", { class: r.none ? "dim" : "err" }, r.error));
    if (!r.files.length) return void body.append(h("div", { class: "dim" }, `No model files in ${where}.`));
    const shown = r.files.slice(0, LISTED);
    body.append(h("div", { class: "dim" }, `${where} · ${r.files.length}${r.more ? "+" : ""} model file${r.files.length === 1 ? "" : "s"}`));
    shown.forEach((f, i) => {
      const folder = s.folders[f.path] || guessFolder(f.path);
      const url = hfFileUrl(p.repo, p.rev, f.path);
      const q = s.queue.find((x) => x.key === keyOfUrl(url, folder));
      const mine = f.sha ? s.have[f.sha] : null;
      const taken = !q && !mine && nameTaken(s.queue, url, folder);  // (another of the repository's files with this name, into this folder)
      const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/") + 1) : "";
      body.append(h("div", { class: "item col" },
        h("div", { class: "line" }, h("div", { class: "fn", title: f.path }, f.name),
          stateLabel(q, mine ? h("span", { class: "state ok", title: mine.folder && mine.rel ? `${mine.folder}/${mine.rel}` : "" }, "✓ In your library")
            : taken ? h("span", { class: "state q" }, TAKEN)
            : h("button", { class: "dl", "aria-label": `Download ${f.path || f.name}`, onclick: () => enqueue({ kind: "url", url, folder, title: `${p.repo}: ${f.name}`, file: f.name, size: f.size || null, pageUrl: url }) }, "Download"))),
        // (the size first: it's the folder that is cut short when the line is too long)
        mine ? [h("div", { class: "line dim" }, h("span", { class: "where", title: f.path }, [f.size ? fmtSize(f.size) : "", mine.folder && mine.rel ? `yours is ${mine.folder}/${mine.rel}` : ""].filter(Boolean).join(" · "))),
            usedIn(mine.pictures) ? h("div", { class: "dim used" }, usedIn(mine.pictures)) : null]
          : h("div", { class: "line dim" }, h("span", { class: "where", title: f.path }, [f.size ? fmtSize(f.size) : "", dir].filter(Boolean).join(" · ")), "Into",
            h("select", { "data-list": `folder-${i}`, "aria-label": `Folder in ComfyUI's models for ${f.name}`, onchange: (e) => { s.folders[f.path] = e.target.value; render(); } },
              FOLDERS.map((x) => h("option", { value: x, selected: x === folder }, x)))),
        taken ? h("div", { class: "warn" }, `Another ${f.name} is on its way into ${folder}. Pick another folder for this one.`) : null,
        q && q.status === "error" ? h("div", { class: "err" }, q.error) : null));
    });
    if (r.files.length > shown.length || r.more) body.append(h("div", { class: "dim" }, "There are more than are listed here: open a file's own page to get one of the others."));
    body.append(h("div", { class: "dim" }, "Each folder is a guess from the file's path and name: change it if it's wrong. The SHA256 HuggingFace lists is checked."));
  }

  // ---------------------------------------------------------------- CivArchive
  function shasOnPage() {
    const found = new Map();
    if (s.page.sha) found.set(s.page.sha, document.title.replace(/\s*[-|·].*$/, "") || s.page.sha.slice(0, 12));
    for (const a of document.querySelectorAll('a[href*="/sha256/"]')) {
      const m = a.getAttribute("href").match(/\/sha256\/([0-9a-f]{64})/i);
      if (m && !found.has(m[1].toLowerCase())) found.set(m[1].toLowerCase(), (a.textContent || "").trim().slice(0, 80) || m[1].slice(0, 12));
    }
    return [...found].slice(0, 12);
  }

  // Model Librarian saying no on purpose (409: asking CivArchive is turned off in its Settings, 1.30.2+): an answer, not
  // a failure. Said plainly, and not asked again until the panel is opened again (the setting may have changed by then).
  const declined = (r) => !!r && !!r.error && r.status === 409;
  const forgetDeclined = () => { for (const [sha, r] of Object.entries(s.files)) if (declined(r)) delete s.files[sha]; };
  function lookupFiles() {
    for (const [sha] of shasOnPage()) {
      if (s.files[sha]) continue;
      s.files[sha] = { loading: true };
      send({ type: "civarchive", sha256: sha }).then((r) => {
        s.files[sha] = r || { error: "No answer" };
        // (ComfyUI not running: not a failure, and asked again by itself when it's there)
        if ((!r || r.error) && !declined(r) && !(r && r.offline)) { // asked again later, waiting longer each time (not every 15 s for ever)
          const tries = (s.retries[sha] = (s.retries[sha] || 0) + 1);
          if (tries <= 5) setTimeout(() => { if (s.files[sha] === r || !r) delete s.files[sha]; }, 15000 * 2 ** (tries - 1));
        }
        render();
      });
    }
  }

  function caBody(body) {
    const p = s.page;
    if (p.versionId) {
      const key = `${p.versionId}:primary`;
      const q = s.queue.find((x) => x.key === key);
      body.append(h("div", { class: "item" },
        h("div", { class: "meta" }, h("div", { class: "fn" }, "From CivitAI"), h("div", { class: "dim" }, "If CivitAI still has this version (CivArchive mirrors its ids)")),
        stateLabel(q, h("button", { class: "dl", onclick: () => send({ type: "enqueue", item: { versionId: p.versionId, title: `CivitAI version ${p.versionId}`, pageUrl: location.href } }) }, "Download"))));
    }
    const shas = shasOnPage();
    if (!shas.length) body.append(h("div", { class: "dim" }, "No files with a SHA256 on this page yet."));
    for (const [sha, label] of shas) {
      const r = s.files[sha] || { loading: true };
      const rows = [];
      if (r.loading) rows.push(h("div", { class: "dim" }, "Asking Model Librarian…"));
      else if (r.offline) rows.push(h("div", { class: "dim" }, "Looked up when Model Librarian answers."));
      else if (r.error) rows.push(h("div", { class: declined(r) ? "dim" : "err" }, r.error));
      else if (r.status === "have") rows.push(h("div", { class: "ok" }, `✓ In your library: ${r.folder}/${r.rel}`));
      else if (r.status === "unknown" || r.status === "none") rows.push(h("div", { class: "dim" }, "No live copy to download."));
      for (const d of r.downloads || []) {
        const q = s.queue.find((x) => x.key === planKey(d));
        rows.push(h("div", { class: "item" }, h("div", { class: "meta" }, h("div", { class: "fn" }, `Copy on ${d.via}`), h("div", { class: "dim" }, `${d.folder}/${d.rel}${d.size ? ` · ${fmtSize(d.size)}` : ""}`)),
          stateLabel(q, h("button", { class: "dl", onclick: () => send({ type: "enqueue", item: { kind: "plan", download: d, title: r.name ? `${r.name}${r.version ? ` — ${r.version}` : ""}` : d.rel, file: d.rel.split("/").pop(), size: d.size, pageUrl: location.href } }) }, "Download"))));
      }
      for (const l of r.links || []) if (/^https:\/\//i.test(String(l.url))) rows.push(h("a", { class: "lnk", href: l.url, target: "_blank", rel: "noopener noreferrer" }, `Copy on ${l.via} ↗`));
      body.append(h("div", { style: "display:flex;flex-direction:column;gap:5px;padding-top:6px;border-top:1px solid #2c2f37" },
        h("div", { class: "fn", title: sha }, r.name || label, r.removed ? h("span", { class: "warn" }, " · removed from CivitAI") : null), ...rows));
    }
  }

  // ---------------------------------------------------------------- the panel
  // A list in the panel (a <select>) and drawing the panel again. Every redraw makes the panel anew, and replacing a
  // list that is open would close it under the mouse: an open list holds the redraw back, and it's tried again shortly.
  // A closed one that has the focus is drawn like the rest (what's known of the folder just picked, a download's
  // progress) and stays the very element on the page, with the new choices: it keeps the focus, so its arrow keys go
  // on working and a screen reader doesn't read it out again each time.
  let picked = false, held = null;
  root.addEventListener("change", (e) => {  // (a list's own change: it has closed, and the panel follows at once)
    if (e.target.tagName !== "SELECT") return;
    picked = true;
    setTimeout(() => { picked = false; });
  }, true);
  const focusedList = () => (root.activeElement && root.activeElement.tagName === "SELECT" ? root.activeElement : null);
  const listOpen = () => {
    const a = focusedList();
    if (!a || picked) return false;
    try { return a.matches(":open"); } catch { return true; }  // (a browser from before :open: open for as long as it has the focus)
  };
  // The same for a button being pressed: a redraw between the press and the release would put a new button under the
  // mouse, and the click would be lost. (Two seconds at most: a release outside the window is never heard of.)
  let pressed = 0;
  root.addEventListener("pointerdown", (e) => { if (e.button === 0 && e.target.tagName !== "SELECT") pressed = Date.now(); }, true);
  root.addEventListener("click", () => { pressed = 0; }, true);  // (before the button's own answer to it, which draws at once)
  for (const up of ["pointerup", "pointercancel"]) addEventListener(up, () => setTimeout(() => { pressed = 0; }), true);
  const pressing = () => Date.now() - pressed < 2000;
  // Escape closes the panel, and leaves the focus on the button that opens it
  root.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !s.open || e.target.tagName === "SELECT") return;
    e.stopPropagation();
    s.open = false;
    render();
    wrap.querySelector(".pill")?.focus({ preventScroll: true });
  });
  function place(panel) {
    const list = focusedList();
    const twin = list && list.dataset.list ? panel.querySelector(`select[data-list="${list.dataset.list}"]`) : null;
    const old = [...wrap.children];
    wrap.append(panel);
    try {
      if (twin) {
        const value = twin.value;  // (said again below: choices moved from one list to another don't keep which one is picked)
        twin.parentNode.moveBefore(list, twin);
        list.replaceChildren(...twin.children);
        list.value = value;
        twin.remove();
      }
    } catch { /* a browser that can't move it and leave it the focus: the new list is given the focus below */ }
    for (const el of old) el.remove();
    if (twin && twin.isConnected) twin.focus({ preventScroll: true });
  }

  let drawn = null;  // the page the open panel last showed: while it's still that, it stays scrolled where it was
  function render() {
    if (listOpen() || pressing()) { held = held || setTimeout(() => { held = null; render(); }, 300); return; }
    // (the panel is drawn again on every step of a download: without this it would jump back to its top each time)
    const was = wrap.querySelector(".panel");
    const top = was && drawn === s.key ? was.scrollTop : 0;
    if (!s.page) { wrap.replaceChildren(); return void host.remove(); }
    if (!host.isConnected) document.documentElement.append(host);
    const dot = h("span", { class: "dot " + (s.conn.ok ? "ok" : "wait"), title: s.conn.ok ? `ComfyUI at ${s.conn.base}` : (s.conn.error || "ComfyUI isn't running") });
    if (!s.open) {
      wrap.replaceChildren(h("button", { class: "pill", onclick: () => { s.open = true; look(); if (s.page.site === "ca") forgetDeclined(); ask(); render(); } },
        h("img", { class: "ic", src: ICON, alt: "" }), "Download with Model Librarian", dot));
      return;
    }
    const body = h("div", { class: "body" });
    if (!s.conn.ok) body.append(notThere(s.conn));
    if (s.page.site === "hf") hfBody(body); else if (s.page.site === "hfrepo") repoBody(body); else caBody(body);
    if (s.error) body.append(h("div", { class: "err" }, s.error));
    const panel = h("div", { class: "panel" }, h("div", { class: "head" }, h("img", { class: "ic", src: ICON, alt: "" }), "Model Librarian", dot,
      h("button", { class: "x", title: "Close", "aria-label": "Close", onclick: () => { s.open = false; render(); } }, "×")), body);
    place(panel);
    panel.scrollTop = top;
    drawn = s.key;
  }

  // what the open panel needs of the page it's on: asked when it opens, when the page changes, when ComfyUI is back
  function ask() {
    if (s.page.site === "hf") planHf(); else if (s.page.site === "hfrepo") listRepo(); else lookupFiles();
  }

  function sync() {
    const p = page();
    const key = p ? JSON.stringify(p) : null;
    if (key === s.key) { if (s.open && p && p.site === "ca") { lookupFiles(); } return; }
    Object.assign(s, { key, page: p, plan: null, files: {}, error: null, folder: p && p.site === "hf" ? guessFolder(p.path) : null, repo: null, folders: {}, have: {} });
    if (s.open && p) ask();
    render();
  }

  chrome.storage.local.get({ queue: [], conn: { ok: false } }, (st) => { Object.assign(s, { queue: st.queue, conn: st.conn }); render(); });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "local") return;
    if (ch.queue) s.queue = ch.queue.newValue || [];
    if (ch.conn) {
      const was = s.conn.ok;
      s.conn = ch.conn.newValue || { ok: false };
      if (!was && s.conn.ok && s.open && s.page) { s.files = {}; if (s.page.site === "hfrepo") askHave(); else ask(); } // connected now: ask again
    }
    render();
  });
  sync();
  looking(() => s.open, look);
  if (window.navigation) navigation.addEventListener("navigatesuccess", () => setTimeout(sync, 50));
  setInterval(sync, 1000);
})();
