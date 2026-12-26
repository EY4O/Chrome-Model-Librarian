// A "Model Librarian" panel on CivitAI model pages: the version on the page, its files, and
// a Download button per file. Clicks go to the extension's queue, which hands them to Model
// Librarian in ComfyUI (now, or as soon as ComfyUI is running). CivitAI is a single-page
// app, so the panel follows the address; the model's details come from CivitAI's API (via
// the extension), not from the page markup. Everything lives in a shadow root, so the
// site's styles and ours never mix.
(() => {
  if (window.__mlCivitai) return;
  window.__mlCivitai = true;

  const CSS = `
    :host { all: initial; }
    .wrap { color-scheme: dark; position: fixed; right: 18px; bottom: 18px; z-index: 2147483000; font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: #e8e8ea; }
    .pill { display: inline-flex; align-items: center; gap: 8px; height: 34px; padding: 0 14px 0 10px; border-radius: 999px; border: 1px solid #3a3d46;
      background: rgba(22,23,28,.92); color: #e8e8ea; cursor: pointer; box-shadow: 0 6px 18px rgba(0,0,0,.35); font: 600 12.5px system-ui, sans-serif; }
    .pill:hover { border-color: #2f7cf6; }
    .pill img, .head img { width: 18px; height: 18px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #777; flex: none; }
    .dot.ok { background: #3fb950; } .dot.wait { background: #d29922; }
    .panel { width: 360px; max-width: calc(100vw - 36px); max-height: 70vh; overflow: auto; border-radius: 12px; border: 1px solid #3a3d46; background: rgba(22,23,28,.97);
      box-shadow: 0 12px 32px rgba(0,0,0,.45); }
    .head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #2c2f37; font-weight: 600; }
    .head .x { margin-left: auto; background: none; border: 0; color: #9a9aa3; font-size: 18px; cursor: pointer; line-height: 1; }
    .body { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 8px; }
    .name { font-weight: 600; font-size: 14px; }
    .dim { color: #9a9aa3; font-size: 12px; }
    .warn { color: #e3b341; font-size: 12px; }
    .err { color: #f0727e; font-size: 12px; }
    select { width: 100%; background: #111216; color: #e8e8ea; border: 1px solid #3a3d46; border-radius: 8px; padding: 6px 8px; font: inherit; }
    .file { display: flex; align-items: center; gap: 8px; padding: 8px; border: 1px solid #2c2f37; border-radius: 9px; background: #191a20; }
    .file .meta { flex: 1; min-width: 0; }
    .file .fn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    button.dl { flex: none; border: 0; border-radius: 8px; padding: 6px 12px; background: #1f6ae0; color: white; font: 600 12px system-ui, sans-serif; cursor: pointer; }
    button.dl:hover { background: #1a5cc4; }
    button.dl.ghost { background: #2c2f37; color: #e8e8ea; } button.dl.ghost:hover { background: #3a3d46; }
    button.dl.small { padding: 3px 8px; font-size: 11px; }
    select.pick { max-width: 150px; border: 1px solid #2c2f37; border-radius: 7px; padding: 3px 6px; background: #111; color: #e8e8ea; font: 12px system-ui, sans-serif; }
    .link { font-size: 11.5px; text-align: right; }
    .upd { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; background: rgba(47,124,246,.14); border: 1px solid rgba(47,124,246,.45); }
    .prog { height: 4px; border-radius: 2px; background: #2c2f37; overflow: hidden; } .prog > div { height: 100%; background: #2f7cf6; }
    .state { flex: none; font-size: 12px; text-align: right; min-width: 92px; }
    .ok { color: #3fb950; } .q { color: #e3b341; }
    .bar { height: 4px; border-radius: 2px; background: #2c2f37; overflow: hidden; margin-top: 4px; }
    .bar > div { height: 100%; background: #2f7cf6; }
    .fit { font-size: 11.5px; margin-top: 3px; }
    .fit.good { color: #7ee2a8; } .fit.slow { color: #e3b341; } .fit.no { color: #f0727e; }
    .file.best { border-color: #2f7cf6; }
    .tag { display: inline-block; font-size: 10.5px; font-weight: 700; color: #fff; background: #1f6ae0; border-radius: 5px; padding: 0 5px; margin-right: 5px; }
    .rec { display: flex; align-items: center; gap: 8px; padding: 7px 9px; border-radius: 9px; background: rgba(47,124,246,.12); border: 1px solid rgba(47,124,246,.45); font-size: 12px; }
    .rec b { color: #fff; }
    .needs { display: flex; flex-direction: column; gap: 5px; padding-top: 4px; border-top: 1px solid #2c2f37; }
    .needs .row { display: flex; align-items: center; gap: 8px; font-size: 12px; }
    .needs .row .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .needs .h { font-size: 12px; font-weight: 600; }
    .item { display: flex; align-items: center; gap: 8px; padding: 7px 8px; border: 1px solid #2c2f37; border-radius: 9px; background: #191a20; }
    .item .meta { flex: 1; min-width: 0; }
    .kind { font-size: 10.5px; font-weight: 700; text-transform: uppercase; color: #9a9aa3; letter-spacing: .4px; }
    .prompt { font-size: 12px; color: #c9c9cf; max-height: 54px; overflow: hidden; }
    .used { max-width: 150px; margin-top: 2px; text-align: right; }
    .acts { display: flex; flex-wrap: wrap; gap: 6px; }
    .file > .acts, .item > .acts { flex-direction: column; flex-wrap: nowrap; align-items: stretch; flex: none; }
    .choices { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .choices button { padding: 0; border: 1px solid #2c2f37; border-radius: 7px; background: #111; cursor: pointer; aspect-ratio: 1; overflow: hidden; position: relative; }
    .choices img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .choices .nometa { position: absolute; inset: auto 0 0 0; font-size: 9.5px; background: rgba(0,0,0,.7); color: #e3b341; }
    .thumb { width: 54px; height: 54px; object-fit: cover; border-radius: 7px; flex: none; }
    .rec button { margin-left: auto; flex: none; border: 0; border-radius: 7px; padding: 4px 9px; background: #1f6ae0; color: #fff; font: 600 11.5px system-ui, sans-serif; cursor: pointer; }
  `;

  const ICON = chrome.runtime.getURL("icons/icon32.png");
  const host = document.createElement("div");
  host.id = "model-librarian-ext";
  // closed: the page's own scripts can't reach into the panel, so they can't read it or press its buttons
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = CSS;
  const wrap = document.createElement("div");
  wrap.className = "wrap";
  root.append(style, wrap);

  // (the panel's building blocks, the list's keys and which page this is: content/shared.js, which the tests check)
  const { h, fmtSize, ML_PAGE, looking, atLeast, usedIn, notThere, send, planKey, fileState, civitaiPage, COLLECT_MOST, collectLeft } = MLShared;

  const s = { page: null, key: null, open: false, info: null, error: null, versionId: null, queue: [], conn: { ok: false }, needs: {},
    recipe: null, imageUrl: null, saved: false, opened: null, prompto: null, withNeeds: true, later: [], collect: null,
    // opened: the recipe sent to ComfyUI: "sending", "done", or "none" (no ComfyUI page is open to show it)
    links: {},  // version id -> {phase: reading | pick | linking | done | error, list, text}: Link to a character, kept across redraws
    pictures: {} };  // an image's address -> {phase: saving | done | error, text}: Save picture for the Gallery, kept across redraws

  const look = () => send({ type: "look" });  // is ComfyUI still there? (content/shared.js: looking says when)
  const page = () => civitaiPage(location.href);

  // ---------------------------------------------------------------- an image or post: every model it used
  async function loadRecipe(url) {
    const p = s.page;
    Object.assign(s, { recipe: null, error: null, saved: false, sentPrompto: false, opened: null, imageUrl: url });
    render();
    const r = await send({ type: "recipe", url });
    if (s.page !== p || s.imageUrl !== url) return; // the page changed, or another image was clicked meanwhile
    if (r && (r.recipe || r.choices)) s.recipe = r;
    // (ComfyUI not running isn't a failure to read the image: the panel says so, and offers the Gallery's way)
    else if (!(r && r.offline)) s.error = (r && r.error) || "Couldn't read this image's generation data";
    if (s.prompto === null) send({ type: "promptoStatus" }).then((x) => { s.prompto = !!(x && x.recipe); render(); });
    render();
  }

  const KINDS = { checkpoint: "Checkpoint", lora: "LoRA", vae: "VAE", embedding: "Embedding", unet: "Diffusion model", upscaler: "Upscaler" };
  const itemState = (it) => (it.download ? s.queue.find((x) => x.key === planKey(it.download)) : null);

  const freeLater = (it) => !!(it.available_at && Date.parse(it.available_at) > Date.now());

  function getItem(it, later = false) {
    return send({ type: "enqueue", item: { kind: "plan", download: it.download, title: `${KINDS[it.kind] || it.kind}: ${it.name}${it.version ? ` (${it.version})` : ""}`,
      file: it.download.rel.split("/").pop(), size: it.download.size || null, pageUrl: it.page_url || it.download.page_url || "",
      ...(later && freeLater(it) ? { notBefore: Date.parse(it.available_at) + AFTER_FREE, why: it.note } : {}) } });
  }

  function recipeRow(it) {
    const q = itemState(it);
    let right;
    if (it.status === "present" || (q && ["done", "have"].includes(q.status))) right = h("span", { class: "state ok", title: it.local || "" }, "✓ In your library");
    else if (q && q.status === "downloading") right = h("span", { class: "state" }, q.total ? `${Math.floor((100 * q.done) / q.total)}%` : "Starting…");
    else if (q && q.status === "queued") right = h("span", { class: "state q" }, s.conn.ok ? "Sending…" : "Queued");
    else if (q && q.status === "scheduled") right = h("div", { class: "state q", title: q.why || "" }, `⏰ ${day(q.notBefore)}`,
      h("div", null, h("button", { class: "dl ghost", style: "padding:2px 8px;margin-top:3px", onclick: () => send({ type: "retry", key: q.key }) }, "Try now")));
    else if (q && q.status === "error") right = h("div", { class: "acts" },
      h("button", { class: "dl ghost", title: q.error || "", onclick: () => send({ type: "retry", key: q.key }) }, "Retry"),
      freeLater(it) ? h("button", { class: "dl", onclick: () => send({ type: "schedule", key: q.key, until: it.available_at, why: it.note }) }, `Wait for ${day(it.available_at)}`) : null);
    else if (it.download && freeLater(it)) right = h("div", { class: "acts" },
      h("button", { class: "dl", title: `Waits in the downloads list and starts by itself after ${day(it.available_at)}`, onclick: () => getItem(it, true) }, `Get it on ${day(it.available_at)}`),
      h("button", { class: "dl ghost", title: "If you've bought it on CivitAI", onclick: () => getItem(it) }, "Try now"));
    else if (it.download) right = h("button", { class: "dl", "aria-label": `Download ${it.name}`, onclick: () => getItem(it) }, "Download");
    else right = h("span", { class: "state dim", title: it.note || "" }, "Not available");
    return h("div", { class: "item" },
      h("div", { class: "meta" },
        h("div", { class: "kind" }, KINDS[it.kind] || it.kind, it.weight != null && it.kind === "lora" ? ` · ${it.weight}` : ""),
        h("div", { class: "fn", title: it.name }, it.name, it.version ? h("span", { class: "dim" }, ` · ${it.version}`) : null),
        it.download ? h("div", { class: "dim" }, [`${it.download.folder}/${it.download.rel}`, fmtSize(it.download.size)].filter(Boolean).join(" · ")) : null,
        it.note ? h("div", { class: it.status === "unavailable" || /purchase/i.test(it.note) ? "warn" : "dim" }, it.note) : null,
        q && q.status === "error" ? h("div", { class: "err" }, q.error) : null),
      right);
  }

  // The picture itself for Model Librarian Gallery: the file as it was uploaded goes into the Gallery's New downloads,
  // with its page, who posted it and its generation data (CivitAI's is written into a file that has none of its own).
  const PICTURE_SAID = {
    file: "It's in the Gallery's New downloads, with the generation data the file came with.",
    written: "It's in the Gallery's New downloads. The file had no generation data: CivitAI's was written into it.",
    unwritten: "It's in the Gallery's New downloads, without generation data: CivitAI lists some, but this kind of file can't be given it.",
    unread: "It's in the Gallery's New downloads, as CivitAI has it: it couldn't be read first, so CivitAI's generation data wasn't written into it.",
    video: "It's in the Gallery's New downloads: the video as it was uploaded. CivitAI's generation data can't be written into a video, so the Gallery has only what the file itself carries.",
    none: "It's in the Gallery's New downloads. Neither the file nor CivitAI has generation data for it.",
  };
  const imageNow = () => { const u = s.imageUrl || (s.page && s.page.url) || ""; return /\/images\/\d+$/.test(u) ? u : null; };  // (not a post's list of images)
  function shownPicture() {  // the image's page's own picture, for an image CivitAI's API doesn't show: the biggest of CivitAI's there
    const pics = [...[...document.images].map((i) => ({ src: i.currentSrc || i.src, area: i.naturalWidth * i.naturalHeight })),
      ...[...document.querySelectorAll("video")].map((v) => ({ src: v.currentSrc || v.src || v.querySelector("source[src]")?.src || "", area: v.clientWidth * v.clientHeight }))]
      .filter((p) => /^https:\/\/image\.civitai\.com\//.test(p.src)).sort((a, b) => b.area - a.area);
    return pics.length ? pics[0].src : null;
  }
  async function savePicture(url) {
    const set = (v) => { s.pictures[url] = v; render(); };
    set({ phase: "saving" });
    const r = await send({ type: "galleryImage", url, page: location.href, shown: s.page && s.page.kind === "image" && url === s.page.url ? shownPicture() : null });
    if (r && r.ok) set({ phase: "done", text: (PICTURE_SAID[r.gen] || PICTURE_SAID.none) + (r.bare ? " The note beside it couldn't be written, so the Gallery won't know its page or who posted it." : "") });
    else set({ phase: "error", text: (r && r.error) || "Couldn't save it" });
  }
  function pictureButton() {
    const url = imageNow();
    if (!url) return null;
    const st = s.pictures[url] || {};
    return h("button", { class: "dl ghost", "data-act": "picture", disabled: st.phase === "saving" || st.phase === "done",
      title: "The picture's own file, with its generation data, into Downloads\\Model Librarian Gallery", onclick: () => savePicture(url) },
      st.phase === "saving" ? "Saving the picture…" : st.phase === "done" ? "✓ Picture saved for the Gallery" : "Save picture for the Gallery");
  }
  function pictureSaid(body) {
    const st = s.pictures[imageNow()] || {};
    if (st.text) body.append(h("div", { class: st.phase === "error" ? "err" : "dim", "data-said": "picture" }, st.text));
  }

  function recipeBody(body) {
    if (s.error && !s.recipe) {
      body.append(h("div", { class: "err" }, s.error), h("div", { class: "acts" }, pictureButton(),
        s.page.kind === "post" && s.imageUrl !== s.page.url ? h("button", { class: "dl ghost", onclick: () => loadRecipe(s.page.url) }, "Back to the post's images") : null));
      return pictureSaid(body);
    }
    if (!s.recipe && s.conn.ok) return body.append(h("div", { class: "dim" }, "Reading the image's generation data…"));
    if (!s.recipe) return galleryBody(body);
    const r = s.recipe;
    if (r.choices) {
      return body.append(h("div", { class: "name" }, "Which image?"), h("div", { class: "dim" }, "Pick one to see the models it used."),
        h("div", { class: "choices" }, r.choices.slice(0, 24).map((c) => h("button", { title: c.has_meta ? "" : "No generation data", onclick: () => loadRecipe(c.url) },
          c.thumb ? h("img", { src: c.thumb, alt: "" }) : "?", c.has_meta ? null : h("span", { class: "nometa" }, "no data")))));
    }
    const rec = r.recipe || {};
    const items = r.items || [];
    const missing = items.filter((it) => it.status !== "present" && it.download && !itemState(it) && !freeLater(it));
    body.append(h("div", { class: "row", style: "display:flex;gap:8px;align-items:center" },
      r.thumb ? h("img", { class: "thumb", src: r.thumb, alt: "" }) : null,
      h("div", { style: "min-width:0" }, h("div", { class: "name" }, rec.title || "This image's recipe"),
        h("div", { class: "prompt", title: (rec.prompt && rec.prompt.positive) || "" }, (rec.prompt && rec.prompt.positive) || "(no prompt)"))));
    if (!items.length) body.append(h("div", { class: "dim" }, "No models are named in its generation data."));
    body.append(...items.map(recipeRow));
    body.append(h("div", { class: "acts" },
      missing.length ? h("button", { class: "dl", onclick: () => missing.forEach((it) => getItem(it)) }, `Get ${missing.length === 1 ? "the missing model" : `all ${missing.length} missing`}`) : null,
      s.conn.ok && atLeast(s.conn.version, "1.29.0") ? h("button", { class: "dl ghost", "data-act": "open", disabled: ["sending", "done"].includes(s.opened),
        title: "Opens this recipe in Model Librarian's Recipes tab, ready to fill your workflow. Nothing is queued.", onclick: () => openRecipe(rec) },
        s.opened === "sending" ? "Opening…" : s.opened === "done" ? "✓ Opened in ComfyUI" : "Open in ComfyUI") : null,
      h("button", { class: "dl ghost", disabled: s.saved, onclick: async () => {
        const x = await send({ type: "saveRecipe", recipe: rec, thumb: r.thumb || null });
        if (x && x.error) s.error = x.error; else s.saved = true;
        render();
      } }, s.saved ? "✓ Saved in Recipes" : "Save as recipe"),
      s.prompto ? h("button", { class: "dl ghost", disabled: s.sentPrompto, onclick: async () => {
        const { comfy, ...plain } = rec;
        const x = await send({ type: "prompto", recipe: plain, thumb: r.thumb || null });
        if (x && x.error) s.error = x.error; else s.sentPrompto = true;
        render();
      } }, s.sentPrompto ? "✓ Sent to Prompto" : "Send to Prompto") : null,
      pictureButton(),
      s.page.kind === "post" ? h("button", { class: "dl ghost", onclick: () => loadRecipe(s.page.url) }, "Other images") : null));
    if (s.opened === "none") body.append(h("div", { class: "warn", "data-said": "open" }, "ComfyUI is running, but no page of it is open to show the recipe. ",
      h("a", { href: s.conn.base, target: "_blank", rel: "noopener noreferrer", style: "color:#7fb0ff" }, "Open ComfyUI ↗"), ", then press Open in ComfyUI again."));
    pictureSaid(body);
    if (s.error) body.append(h("div", { class: "err" }, s.error));
    if (!s.conn.ok) body.append(notThere(s.conn));
  }

  async function openRecipe(rec) {
    const url = s.imageUrl;
    s.opened = "sending";
    s.error = null;
    render();
    const r = await send({ type: "openRecipe", url, recipe: rec });
    if (s.imageUrl !== url) return;  // (another image meanwhile)
    if (!r || r.error) { s.opened = null; s.error = (r && r.error) || "ComfyUI didn't take it"; } else s.opened = r.clients ? "done" : "none";
    render();
  }

  // ComfyUI isn't running: Model Librarian reads the image when it is. Model Librarian Gallery can take it meanwhile:
  // the picture itself, or its recipe (into the same Recipes) from a note left in Downloads
  function galleryBody(body) {
    const off = (s.conn.error || "ComfyUI isn't running") + (s.conn.need ? ", and it is what reads the image" : ". Model Librarian reads the image once it answers");
    const get = s.conn.need ? [" ", h("a", { href: ML_PAGE, target: "_blank", rel: "noopener noreferrer", style: "color:#7fb0ff" }, s.conn.need === "update" ? "Update Model Librarian ↗" : "Get Model Librarian ↗")] : null;
    if (s.page.kind !== "image") return void body.append(h("div", { class: "dim" }, `${off}, or open one of the post's images to save it or its recipe for Model Librarian Gallery.`, get));
    body.append(h("div", { class: "dim" }, `${off}. Save its recipe now, and it's in Model Librarian's Recipes once ComfyUI is back (or sooner, through Model Librarian Gallery with Recipes on). The picture itself is saved for the Gallery.`, get),
      h("div", { class: "acts" }, pictureButton(), h("button", { class: "dl ghost", "data-act": "recipe", disabled: s.leftForGallery === s.page.url, onclick: async () => {
        const x = await send({ type: "galleryRecipe", url: s.page.url, page: location.href });
        if (x && x.error) s.galleryError = x.error; else { s.galleryError = null; s.leftForGallery = s.page.url; }
        render();
      } }, s.leftForGallery === s.page.url ? "✓ Recipe saved for later" : "Save recipe for later")));
    pictureSaid(body);
    if (s.galleryError) body.append(h("div", { class: "err" }, s.galleryError));
  }

  async function loadModel() {
    const p = s.page;
    s.info = null;
    s.error = null;
    render();
    const r = await send({ type: "model", page: p });
    if (s.page !== p) return; // navigated away meanwhile
    if (r && r.model) {
      s.info = r;
      s.conn = r.conn || s.conn;
      const ids = r.model.versions.map((v) => v.id);
      s.versionId = ids.includes(p.versionId) ? p.versionId : ids[0] || null;
    } else s.error = (r && r.error) || "Couldn't read this model";
    render();
  }

  // (the download list first, then what the library said of the version's primary file)
  const stateOf = (v, f) => fileState(s.queue, v.id, f, s.info?.owned?.[String(v.id)]?.status);

  const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const AFTER_FREE = 15 * 60 * 1000;

  async function download(v, f, later = false) {
    const m = s.info.model;
    const r = await send({ type: "enqueue", item: {
      versionId: v.id, fileId: f.id, title: `${m.name} — ${v.name}`, file: f.name, size: f.size,
      pageUrl: `https://${s.page.host}/models/${m.id}?modelVersionId=${v.id}`,
      ...(later && v.accessUntil ? { notBefore: Date.parse(v.accessUntil) + AFTER_FREE, why: v.access } : {}),
    } });
    if (r && r.error) { s.error = r.error; render(); return; }
    // the text encoder and VAE it needs, with it (unless switched off, or you have them in some precision)
    const main = mainFile(v);
    if (s.withNeeds && main && main.id === f.id) {
      const n = s.needs[`${v.baseModel}|${f.name}`];
      for (const c of missingNeeds(n && n.companions)) getCompanion(v, f, c, m.name);
    }
  }

  const missingNeeds = (list) => (list || []).filter((c) => !c.have && !c.alt && !s.queue.some((x) => x.key === `c:${c.name.toLowerCase()}`));

  function setWithNeeds(on) {
    s.withNeeds = on;
    send({ type: "withNeeds", on });  // (kept: the popup's box and the other tabs follow)
    render();
  }

  // a LoRA you have, linked to one of your characters (Model Librarian's character list): Character Select loads it for them.
  // Where it's got to is kept in s.links, so the panel drawn again (a download's progress) doesn't lose it.
  const LORA_TYPES = ["LORA", "LOCON", "DORA"];  // (LyCORIS and DoRA are loaded as LoRAs too)
  const oldML = (x) => x && x.status === 404 && /ComfyUI answered 404/.test(x.error || "");  // (no such route: Model Librarian too old)
  function linkControl(v) {
    const own = s.info?.owned?.[String(v.id)];
    if (!own || own.status !== "have" || !own.rel || !LORA_TYPES.includes(String(s.info?.model?.type || "").toUpperCase())) return null;
    const st = s.links[v.id] || {};
    const set = (patch) => { s.links[v.id] = { ...(s.links[v.id] || {}), ...patch }; render(); };
    async function open() {
      set({ phase: "reading", text: "Reading your characters…" });
      const r = await send({ type: "charList" });
      if (!r || r.error || !Array.isArray(r.characters)) return set({ phase: "error", text: oldML(r) ? "Update Model Librarian (1.26.0+) to link LoRAs" : (r && r.error) || "Couldn't read your characters" });
      if (!r.characters.length) return set({ phase: "error", text: "No characters yet: add one with + Character on a booru post" });
      const list = [...r.characters].sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" }));
      set({ phase: "pick", list });
    }
    async function link(id, name) {
      set({ phase: "linking", text: "Linking…" });
      const x = await send({ type: "charLink", id, rel: own.rel });
      if (x && x.character) set({ phase: "done", text: `✓ ${name}'s LoRA` });
      else set({ phase: "error", text: oldML(x) ? "Update Model Librarian (1.26.0+) to link LoRAs" : (x && x.error) || "Not linked" });
    }
    const box = h("div", { class: "link" });
    if (st.phase === "pick") {
      const sel = h("select", { class: "pick", "data-list": `link-${v.id}`, "aria-label": "Character to link it to" }, h("option", { value: "" }, "Pick a character…"),
        ...st.list.map((c) => h("option", { value: c.id }, c.series ? `${c.name} (${c.series})` : c.name)));
      sel.addEventListener("change", () => { if (sel.value) link(sel.value, st.list.find((c) => c.id === sel.value)?.name || "the character"); });
      box.append(sel);
    } else if (st.phase) {
      box.append(h("span", { class: { reading: "dim", linking: "dim", done: "ok", error: "err" }[st.phase] }, st.text));
      if (st.phase === "done" || st.phase === "error") box.append(" ", h("button", { class: "dl ghost small", onclick: open }, "Link another"));
    } else {
      box.append(h("button", { class: "dl ghost small", title: "Character Select (in ComfyUI) loads it for that character, with its trigger words", onclick: open }, "Link to a character"));
    }
    return box;
  }

  function fileRow(v, f) {
    const st = stateOf(v, f);
    let right;
    if (!st && v.accessUntil) { // paid / early access for now: wait for it, or try now (bought it?)
      right = h("div", { class: "acts" },
        h("button", { class: "dl", title: `Waits in the downloads list and starts by itself after ${day(v.accessUntil)}`, onclick: () => download(v, f, true) }, `Get it on ${day(v.accessUntil)}`),
        h("button", { class: "dl ghost", title: "If you've bought it on CivitAI", onclick: () => download(v, f) }, "Try now"));
    } else if (!st) {
      right = h("button", { class: "dl", "aria-label": `Download ${f.name}`, onclick: () => download(v, f) }, "Download");
    } else if (st.status === "scheduled") {
      right = h("div", { class: "state q", title: st.why || "" }, `⏰ ${day(st.notBefore)}`,
        h("div", null, h("button", { class: "dl ghost", style: "padding:2px 8px;margin-top:3px", onclick: () => send({ type: "retry", key: st.key }) }, "Try now")));
    } else if (st.status === "queued") {
      right = h("div", { class: "state q", title: s.conn.ok ? "Being handed to Model Librarian" : "Starts as soon as ComfyUI is running" },
        s.conn.ok ? "Sending…" : "Queued");
    } else if (st.status === "downloading") {
      const pct = st.total ? Math.floor((100 * st.done) / st.total) : 0;
      right = h("div", { class: "state" }, st.total ? `${pct}%` : "Starting…", h("div", { class: "bar" }, h("div", { style: `width:${pct}%` })));
    } else if (st.status === "done" || st.status === "have") {
      right = h("div", { class: "state ok", title: st.dest || "" }, st.status === "done" ? "✓ Downloaded" : "✓ In your library");
      const used = f.primary ? usedIn(s.info?.owned?.[String(v.id)]?.pictures) : null;  // (the library's answer is about the primary file)
      if (used) right.append(h("div", { class: "dim used" }, used));
      const link = f.primary ? linkControl(v) : null;
      if (link) right = h("div", { class: "acts" }, right, link);
    } else if (st.status === "error" || st.status === "cancelled") {
      right = h("div", { class: "acts" },
        h("button", { class: "dl ghost", title: st.error || "Cancelled", onclick: () => send({ type: "retry", key: st.key }) }, "Retry"),
        v.accessUntil ? h("button", { class: "dl", title: `Retried by itself after ${day(v.accessUntil)}`, onclick: () => send({ type: "schedule", key: st.key, until: v.accessUntil, why: v.access }) }, `Wait for ${day(v.accessUntil)}`) : null);
    }
    const fit = s.info.fits && s.info.fits[f.id];
    const best = s.info.rec && s.info.rec.fileId === f.id;
    const mark = { good: "✓", slow: "◐", no: "✗" }[fit && fit.verdict] || "";
    return h("div", { class: "file" + (best ? " best" : "") },
      h("div", { class: "meta" },
        h("div", { class: "fn", title: f.name }, best ? h("span", { class: "tag" }, "★ Best for you") : null, f.name || "file"),
        h("div", { class: "dim" }, [f.label, fmtSize(f.size), f.primary ? "primary" : null].filter(Boolean).join(" · ")),
        fit && fit.notes.length ? h("div", { class: "fit " + fit.verdict, title: fit.notes.join("\n") }, `${mark} ${fit.notes.join(" · ")}`) : null,
        st && st.status === "error" ? h("div", { class: "err" }, st.error) : null),
      right);
  }

  // What a diffusion model also needs (text encoders, VAE), from ComfyUI's own workflow templates.
  const mainFile = (v) => v.files.find((f) => f.type === "Diffusion Model" || /\.gguf$/i.test(f.name || ""));
  function needsFor(v) {
    const f = mainFile(v);
    if (!f || !s.conn.ok) return null;
    const key = `${v.baseModel}|${f.name}`;
    if (!(key in s.needs)) {
      s.needs[key] = null; // loading
      send({ type: "companions", baseModel: v.baseModel, fileName: f.name }).then((r) => { s.needs[key] = r || { companions: [] }; render(); });
    }
    return { key, file: f, data: s.needs[key] };
  }

  function needsSection(v) {
    const n = needsFor(v);
    if (!n) return null;
    if (!n.data) return h("div", { class: "needs" }, h("div", { class: "dim" }, "Checking what else it needs…"));
    if (n.data.error === "update") return h("div", { class: "needs" }, h("div", { class: "dim" }, "Update Model Librarian to 1.13.0 to see the text encoder and VAE it needs."));
    const list = n.data.companions || [];
    if (!list.length) return null;
    const rows = list.map((c) => {
      const item = s.queue.find((x) => x.key === `c:${c.name.toLowerCase()}`);
      let right;
      if (item && item.status === "downloading") right = h("span", { class: "state" }, item.total ? `${Math.floor((100 * item.done) / item.total)}%` : "Starting…");
      else if (item && item.status === "queued") right = h("span", { class: "state q" }, s.conn.ok ? "Sending…" : "Queued");
      else if (c.have || (item && ["done", "have"].includes(item.status))) right = h("span", { class: "state ok", title: c.have || "" }, "✓ In your library");
      else if (item && item.status === "error") right = h("button", { class: "dl ghost", title: item.error || "", onclick: () => send({ type: "retry", key: item.key }) }, "Retry");
      else right = h("button", { class: "dl", "aria-label": `Download ${c.name}`, onclick: () => getCompanion(v, n.file, c) }, "Download");
      return h("div", { class: "row" },
        h("div", { class: "nm", title: `${c.folder}/${c.name}${c.alt ? `\nYou have ${c.alt}, the same model in another precision` : ""}` },
          h("span", { class: "dim" }, c.folder === "vae" ? "VAE " : c.folder === "clip_vision" ? "CLIP vision " : "Text encoder "), c.name,
          c.alt && !c.have ? h("div", { class: "dim" }, `≈ you have ${c.alt.split(/[\\/]/).pop()} (other precision)`) : null),
        right);
    });
    const missing = missingNeeds(list);
    return h("div", { class: "needs" },
      h("div", { class: "row" }, h("span", { class: "h" }, "Also needs"),
        h("span", { class: "dim", style: "flex:1" }, `from ComfyUI's ${n.data.family || ""} template`),
        missing.length > 1 ? h("button", { class: "dl ghost", onclick: () => missing.forEach((c) => getCompanion(v, n.file, c)) }, `Get ${missing.length}`) : null),
      ...rows,
      missing.length ? h("label", { class: "row dim", style: "cursor:pointer;gap:6px" },
        h("input", { type: "checkbox", checked: s.withNeeds, onchange: (e) => setWithNeeds(e.target.checked) }),
        "Get the missing ones when I download the model") : null);
  }

  async function getCompanion(v, f, c, modelName = s.info && s.info.model ? s.info.model.name : "") {
    const r = await send({ type: "enqueue", item: {
      kind: "companion", name: c.name, folder: c.folder, baseModel: v.baseModel, forFile: f.name,
      title: `${c.folder === "vae" ? "VAE" : c.folder === "clip_vision" ? "CLIP vision" : "Text encoder"} for ${modelName}`,
      file: c.name, pageUrl: c.url,
    } });
    if (r && r.error) { s.error = r.error; render(); }
  }

  function versionMark(v) {
    const rec = s.info.rec;
    if (rec && rec.versionId === v.id) return "★ ";
    const order = { good: 3, slow: 2, no: 1 };
    let best = null;
    for (const f of v.files) {
      const fit = s.info.fits && s.info.fits[f.id];
      if (fit && (!best || order[fit.verdict] > order[best])) best = fit.verdict;
    }
    return { good: "✓ ", slow: "◐ ", no: "✗ " }[best] || "";
  }

  // A list in the panel (a <select>) and drawing the panel again. Every redraw makes the panel anew, and replacing a
  // list that is open would close it under the mouse: an open list holds the redraw back, and it's tried again shortly.
  // A closed one that has the focus is drawn like the rest (the files of the version just picked, a download's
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

  let drawn = null;  // what the open panel last showed: while it's still that, it stays scrolled where it was
  function render() {
    if (listOpen() || pressing()) { held = held || setTimeout(() => { held = null; render(); }, 300); return; }
    // (the panel is drawn again on every step of a download: without this it would jump back to its top each time)
    const was = wrap.querySelector(".panel");
    const view = `${s.key}|${s.imageUrl || ""}`;
    const top = was && drawn === view ? was.scrollTop : 0;
    if (!s.page) { wrap.replaceChildren(); return void host.remove(); }
    if (!host.isConnected) document.documentElement.append(host);
    const dot = h("span", { class: "dot " + (s.conn.ok ? "ok" : "wait"), title: s.conn.ok ? `ComfyUI at ${s.conn.base}` : (s.conn.error || "ComfyUI isn't running") });
    const isModel = s.page.kind === "model";
    const isCollection = s.page.kind === "collection";
    if (!s.open) {
      wrap.replaceChildren(h("button", { class: "pill", onclick: () => { s.open = true; look(); if (!isModel && !isCollection && !s.recipe && !s.error) loadRecipe(s.imageUrl || s.page.url); render(); } },
        h("img", { src: ICON, alt: "" }), isModel ? "Download with Model Librarian" : isCollection ? "Get this collection with Model Librarian" : "Get its models with Model Librarian", dot));
      return;
    }
    const body = h("div", { class: "body" });
    if (isCollection) collectionBody(body);
    else if (!isModel) recipeBody(body);
    else if (s.error && !s.info) body.append(h("div", { class: "err" }, s.error));
    else if (!s.info) body.append(h("div", { class: "dim" }, "Reading the model…"));
    else {
      const m = s.info.model;
      const v = m.versions.find((x) => x.id === s.versionId) || m.versions[0];
      body.append(h("div", { class: "name" }, m.name), h("div", { class: "dim" }, [m.type, m.creator && `by ${m.creator}`].filter(Boolean).join(" · ")));
      if (!m.downloadable) body.append(h("div", { class: "warn" }, `ComfyUI doesn't load this kind of file${m.type ? ` (${m.type})` : ""} as a model, so Model Librarian doesn't download it.`));
      else if (!v) body.append(h("div", { class: "dim" }, "This model has no versions to download."));
      else {
        const rec = s.info.rec;
        const rv = rec && m.versions.find((x) => x.id === rec.versionId);
        const rf = rv && rv.files.find((x) => x.id === rec.fileId);
        if (rv && rf) {
          body.append(h("div", { class: "rec", title: ((s.info.fits[rf.id] || {}).notes || []).join("\n") },
            h("div", null, `★ Best for your ${s.info.gpu}: `, h("b", null, rv.name), ` · ${fmtSize(rf.size)}`),
            rv.id !== v.id ? h("button", { onclick: () => { s.versionId = rv.id; render(); } }, "Show") : null));
        }
        const newest = m.versions.find((x) => x.files.length);
        const ownedV = m.versions.filter((x) => ((s.info.owned || {})[String(x.id)] || {}).status === "have");
        const listed = newest && s.queue.some((x) => x.versionId === newest.id && !["error", "cancelled"].includes(x.status));
        if (newest && ownedV.length && !ownedV.includes(newest) && !listed) {
          const nf = (rec && rec.versionId === newest.id && newest.files.find((x) => x.id === rec.fileId)) || newest.files.find((x) => x.primary) || newest.files[0];
          body.append(h("div", { class: "upd" }, h("div", { style: "flex:1" }, `You have ${ownedV[0].name}; `, h("b", null, newest.name), " is newer."),
            h("button", { class: "dl small", onclick: () => { s.versionId = newest.id; download(newest, nf); } }, "Get update")));
        }
        if (m.versions.length > 1) {
          body.append(h("select", { "data-list": "version", "aria-label": "Version", onchange: (e) => { s.versionId = Number(e.target.value); render(); } },
            m.versions.map((x) => h("option", { value: x.id, selected: x.id === v.id }, `${versionMark(x)}${x.name}${x.baseModel ? ` · ${x.baseModel}` : ""}`))));
        } else body.append(h("div", { class: "dim" }, `${v.name}${v.baseModel ? ` · ${v.baseModel}` : ""}`));
        if (v.access) body.append(h("div", { class: "warn" }, `${v.access}. Your CivitAI key in Model Librarian is enough once you've bought it.`));
        else if (v.earlyAccess) body.append(h("div", { class: "warn" }, "Early access: the download may need a purchase and your CivitAI key in Model Librarian."));
        const rank = (f) => (rec && rec.fileId === f.id ? 0 : { good: 1, slow: 2, no: 3 }[(s.info.fits[f.id] || {}).verdict] || 2);
        body.append(...[...v.files].sort((a, b) => rank(a) - rank(b)).map((f) => fileRow(v, f)));
        const needs = needsSection(v);
        if (needs) body.append(needs);
        if (s.info.needsUpdate) body.append(h("div", { class: "dim" }, "Update Model Librarian to 1.12.0 or newer to see which file suits your PC."));
        else if (!s.conn.ok && !s.conn.need) body.append(h("div", { class: "dim" }, "With ComfyUI running, the panel also shows which file suits your PC."));
        if (!s.conn.ok) body.append(notThere(s.conn));
        else if (s.conn.civitaiKey === false) body.append(h("div", { class: "dim" }, "Tip: some models need your CivitAI key, set in Model Librarian's Settings."));
      }
      if (s.error) body.append(h("div", { class: "err" }, s.error));
    }
    const panel = h("div", { class: "panel" },
      h("div", { class: "head" }, h("img", { src: ICON, alt: "" }), "Model Librarian", dot, isModel ? laterButton() : null,
        h("button", { class: "x", style: isModel ? "margin-left:4px" : "", title: "Close", "aria-label": "Close", onclick: () => { s.open = false; render(); } }, "×")),
      body);
    place(panel);
    panel.scrollTop = top;
    drawn = view;
  }

  function sync() {
    const p = page();
    const key = !p ? null : p.kind === "model" ? `${p.host}/${p.modelId}/${p.versionId || ""}` : `${p.kind}/${p.id}`;
    if (key === s.key) return;
    const sameModel = p && s.page && p.kind === "model" && s.page.kind === "model" && p.modelId === s.page.modelId;
    s.key = key;
    s.page = p;
    if (!p) return render();
    if (p.kind === "collection") return render();
    if (p.kind !== "model") { // read when the panel is opened (it asks Model Librarian, which asks CivitAI)
      Object.assign(s, { recipe: null, error: null, saved: false, opened: null, imageUrl: p.url });
      if (s.open) loadRecipe(p.url);
      return render();
    }
    if (sameModel && s.info) { // another version of the same model: no new lookup
      if (s.info.model.versions.some((v) => v.id === p.versionId)) s.versionId = p.versionId;
      return render();
    }
    loadModel();
  }

  chrome.storage.local.get({ queue: [], conn: { ok: false }, settings: {}, saved: [], collect: null }, (st) => {
    Object.assign(s, { queue: st.queue, conn: st.conn, withNeeds: st.settings.withNeeds !== false, later: st.saved, collect: st.collect });
    render();
    badgesSoon(0);
  });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "local") return;
    if (ch.queue) s.queue = ch.queue.newValue || [];
    if (ch.saved) s.later = ch.saved.newValue || [];
    if (ch.collect) s.collect = ch.collect.newValue || null;
    if (ch.settings) s.withNeeds = (ch.settings.newValue || {}).withNeeds !== false;
    if (ch.conn) {
      const was = s.conn.ok;
      s.conn = ch.conn.newValue || { ok: false };
      if (!was && s.conn.ok && s.page && s.page.kind === "model") { s.needs = {}; loadModel(); } // connected now: library status, fit, companions (or the page's first answer, if there was none)
      if (!was && s.conn.ok && s.page && s.page.kind !== "model" && s.open && !s.recipe) loadRecipe(s.imageUrl || s.page.url);
      if (!was && s.conn.ok) { askedAt.clear(); badgesSoon(0); }  // (and which of the page's cards you have)
    }
    render();
  });
  // ---------------------------------------------------------------- a collection: every model on the page
  function cardsOnPage() {
    const seen = new Map();
    for (const a of document.querySelectorAll('a[href*="/models/"]')) {
      if (!a.querySelector("img, video") || a.closest("#model-librarian-ext")) continue;
      const m = a.getAttribute("href").match(/\/models\/(\d+)/);
      if (!m || seen.has(m[1])) continue;
      const name = (a.getAttribute("aria-label") || a.querySelector("img")?.alt || a.textContent || "").trim().replace(/\s+/g, " ").slice(0, 70);
      seen.set(m[1], name || `Model ${m[1]}`);
    }
    return [...seen];
  }

  function collectionBody(body) {
    const cards = cardsOnPage();
    // (missing: the ones Model Librarian said it doesn't have. One it hasn't answered about yet isn't counted either way)
    const missing = cards.filter(([id]) => (known.get(id) || {}).status === "missing");
    const unasked = cards.filter(([id]) => !known.has(id)).length;
    body.append(h("div", { class: "name" }, "This collection"),
      h("div", { class: "dim" }, `${cards.length} model${cards.length === 1 ? "" : "s"} on the page${missing.length ? `, ${missing.length} not in your library` : ""}. Scroll to load more first: only the ones shown count.`));
    if (unasked && !s.conn.ok) body.append(h("div", { class: "dim" }, `${s.conn.error || "ComfyUI isn't running"}. Which of these you have is shown once Model Librarian answers.`));
    else if (unasked) body.append(h("div", { class: "dim" }, unasked === cards.length ? "Checking which of them you have…" : `Checking ${unasked} more…`));
    // queued in the background, one by one: the panel shows how far it got (it carries on if you close it). One
    // collection is queued at a time: this page's waits its turn behind another that is still being queued.
    const jobs = s.collect ? [s.collect, ...(s.collect.next || []), ...(s.collect.done || [])] : [];
    const job = jobs.find((j) => j.host === s.page.host && j.page === location.pathname) || null;  // (the running one, a waiting one, else the last finished)
    const running = !!(job && job.pending && job.pending.length);
    const waiting = running && job !== s.collect;
    const start = (what, items) => send({ type: "getModels", host: s.page.host, page: location.pathname, what, items })
      .then((r) => { if (r && r.error) { s.error = r.error; render(); } });
    const coming = (v) => !!v && s.queue.some((x) => x.versionId === v && !["error", "cancelled"].includes(x.status));
    const updates = cards.filter(([id]) => { const k = known.get(id) || {}; return k.status === "update" && !coming((k.update || {}).version_id); });
    // (not the ones asked for already: a second click gets what a first one left, not the same ones again)
    const left = collectLeft(missing.map(([id]) => id), s.queue, job && job.what !== "updates" ? job.results : []);
    const best = "(best file for your PC)";
    if (left.length && !running) {
      body.append(h("button", { class: "dl", onclick: () => start("models", left.slice(0, COLLECT_MOST).map((id) => ({ id }))) },
        left.length === 1 ? `Get the missing model ${best}` : left.length > COLLECT_MOST ? `Get the first ${COLLECT_MOST} of ${left.length} missing ${best}` : `Get all ${left.length} missing ${best}`));
    }
    if (updates.length && !running) {
      body.append(h("button", { class: "dl ghost", onclick: () => start("updates", updates.slice(0, COLLECT_MOST).map(([id]) => ({ id, versionId: (known.get(id).update || {}).version_id || null }))) },
        updates.length === 1 ? "Get the update" : updates.length > COLLECT_MOST ? `Get the first ${COLLECT_MOST} of ${updates.length} updates` : `Get all ${updates.length} updates`));
    }
    if (job) {
      const res = job.results || [];
      if (waiting) {
        const left = (s.collect.pending || []).length;
        body.append(h("div", { class: "dim" }, `Another collection is still being queued (${left} to go). This one's ${job.total} follow${job.total === 1 ? "s" : ""} it.`));
      } else if (running) {
        body.append(h("div", { class: "dim" }, `Queueing ${job.what === "updates" ? "updates" : "models"}… ${res.length} of ${job.total}`),
          h("div", { class: "prog" }, h("div", { style: `width:${job.total ? Math.round((100 * res.length) / job.total) : 0}%` })));
      }
      const q = res.filter((x) => x.queued).length, have = res.filter((x) => x.have).length;
      const skipped = res.filter((x) => x.skip || x.error);
      if (!waiting) body.append(h("div", { class: "dim" }, `${q} queued${have ? `, ${have} already yours` : ""}${skipped.length ? `, ${skipped.length} skipped` : ""}. Progress is in the toolbar popup.`),
        ...skipped.slice(0, 6).map((x) => h("div", { class: "warn" }, `${x.name || `Model ${x.id}`}: ${x.skip || x.error}`)));
    }
    body.append(...cards.slice(0, 40).map(([id, name]) => {
      const st = known.get(id);
      return h("div", { class: "item" }, h("div", { class: "meta" }, h("div", { class: "fn", title: name }, name)),
        st && st.status === "update" ? h("button", { class: "dl small", title: `${(st.update || {}).name || "A newer version"}: its best file for your PC`, onclick: (e) => getUpdate(id, st, e.currentTarget) }, "↑ Get update") : null,
        h("span", { class: "state " + (st && st.status !== "missing" ? "ok" : "dim") }, !st ? "…" : st.status === "have" ? "✓ Have" : st.status === "update" ? "↑ Update" : ""));
    }));
  }

  // ---------------------------------------------------------------- save for later
  function laterButton() {
    const m = s.info && s.info.model;
    if (!m) return null;
    const on = s.later.some((x) => x.modelId === m.id);
    return h("button", { class: "x", style: "margin-left:auto;font-size:15px", title: on ? "Saved for later (click to remove)" : "Save for later", "aria-label": "Save for later", "aria-pressed": String(on),
      onclick: () => send({ type: "saveForLater", remove: on, entry: { modelId: m.id, name: m.name, type: m.type, url: `https://${s.page.host}/models/${m.id}` } }) }, on ? "★" : "☆");
  }

  // ---------------------------------------------------------------- badges on CivitAI's model cards
  // A small "✓ Have" / "↑ Update" on every card linking to a model you have (by model id, from Model Librarian).
  // "↑ Update" is a button: it queues the newer version's best file for your PC.
  const known = new Map();
  const askedAt = new Map();  // when each was last asked about: one that got no answer isn't asked again for a quarter of a minute
  const gotUpdate = new Set();
  async function getUpdate(id, st, el) {
    if (el) { el.textContent = "Queueing…"; el.disabled = true; }
    const r = await send({ type: "getUpdate", host: s.page ? s.page.host : location.hostname, modelId: Number(id), versionId: (st.update || {}).version_id || null });
    const ok = r && !r.error && !r.skip;
    if (ok) gotUpdate.add(String(id));
    if (el) {
      el.textContent = ok ? (r.have ? "✓ Have it" : "✓ Queued") : "↑ Get update";
      el.title = ok ? (r.title || "") : (r && (r.error || r.skip)) || "Couldn't queue it";
      el.disabled = ok;
    }
    if (ok) badgesSoon(0);  // (its card's badge says it's queued)
    if (s.open) render();
  }
  // The cards are looked at again when the page changes (cards added as you scroll, a card reused for another model),
  // not on a clock: a page that's sitting still isn't searched at all, a busy one no more often than the clock did it
  // (GAP), and a tab you aren't looking at not at all. A slow tick only asks again about what was learned two minutes ago.
  const CARD = 'a[href*="/models/"]';
  const GAP = 1500;
  let badgeTimer = null, scanned = 0;
  function badgesSoon(ms = Math.max(250, GAP - (Date.now() - scanned))) {
    if (badgeTimer || document.hidden) return;
    badgeTimer = setTimeout(() => { badgeTimer = null; scanned = Date.now(); badges(); }, ms);
  }
  let asking = false, askedMeanwhile = false;
  async function badges() {
    if (!s.conn.ok || document.hidden) return;
    if (asking) { askedMeanwhile = true; return; }  // (the cards that came meanwhile: looked at when the answer is in)
    const cards = [...document.querySelectorAll(CARD)].filter((a) => a.querySelector("img, video") && !a.closest("#model-librarian-ext"));
    const idOf = (a) => { const m = a.getAttribute("href").match(/\/models\/(\d+)/); return m ? m[1] : null; };
    const now = Date.now();
    const fresh = [...new Set(cards.map(idOf).filter((id) => id && !(known.get(id)?.at > now - 120000) && !(askedAt.get(id) > now - 15000)))] // asked again after 2 min
      .sort((a, b) => known.has(a) - known.has(b));  // (the ones with no answer yet first: on a long page they'd wait behind the old ones)
    if (fresh.length) {
      asking = true;
      const batch = fresh.slice(0, 100);
      for (const id of batch) askedAt.set(id, now);
      const r = await send({ type: "badges", modelIds: batch });
      asking = false;
      // (only what Model Librarian answered about: one it said nothing of isn't taken as missing from your library)
      if (r && !r.error) for (const id of batch) if (r[id]) known.set(id, { ...r[id], at: now });
      if (s.open && s.page && s.page.kind === "collection") render();
      if (askedMeanwhile || (r && !r.error && fresh.length > 100)) badgesSoon();  // (and the rest of a long page, 100 at a time)
      askedMeanwhile = false;
    }
    for (const a of cards) {
      const st = known.get(idOf(a));
      const old = a.querySelector(":scope > .ml-badge");
      const want = st && (st.status === "have" || st.status === "update") ? (st.status === "update" && gotUpdate.has(idOf(a)) ? "queued" : st.status) : null;
      if (!want) { if (old) old.remove(); continue; }
      if (old && old.dataset.s === want) continue;
      if (old) old.remove();
      if (getComputedStyle(a).position === "static") a.style.position = "relative";
      const b = document.createElement("span");
      b.className = "ml-badge";
      b.dataset.s = want;
      // (its words, and the click that gets the update, are kept out of the page's reach, as the panel is)
      const face = document.createElement("span");
      face.style.cssText = "display:block;padding:2px 7px;";
      face.textContent = want === "have" ? "✓ Have" : want === "queued" ? "✓ Update queued" : "↑ Get update";
      b.attachShadow({ mode: "closed" }).append(face);
      b.title = want === "have" ? `In your library (Model Librarian)${st.files > 1 ? `: ${st.files} files` : ""}${usedIn(st.pictures) ? `. ${usedIn(st.pictures)}` : ""}`
        : want === "queued" ? "In the download list (toolbar popup)" : `You have it; ${st.update ? st.update.name : "a newer version"} is out. Click to download it (best file for your PC)`;
      const button = want === "update";
      b.style.cssText = `position:absolute;top:8px;left:8px;z-index:20;pointer-events:${button ? "auto" : "none"};${button ? "cursor:pointer;" : ""}border-radius:999px;font:700 11px/16px system-ui,sans-serif;`
        + (want === "have" ? "background:rgba(22,101,52,.92);color:#dcfce7;" : "background:rgba(47,124,246,.95);color:#fff;");
      if (button) {
        const id = idOf(a);
        face.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); getUpdate(id, st, face); }); // not the card's link
      }
      a.append(b);
    }
  }
  // what changes the cards: one added (or something added inside one: its picture), a link pointed at another model, or
  // a badge of ours taken off by the page (its own badges put on aren't news)
  const isCard = (n) => n.nodeType === 1 && !n.classList.contains("ml-badge") && (n.matches(CARD) || !!n.closest(CARD) || !!n.querySelector(CARD));
  new MutationObserver((records) => {
    for (const r of records) {
      const touched = r.type === "attributes" ? r.target.matches(CARD) || String(r.oldValue || "").includes("/models/")
        : [...r.addedNodes].some(isCard) || [...r.removedNodes].some((n) => n.nodeType === 1 && n.classList.contains("ml-badge"));
      if (touched) return badgesSoon();
    }
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"], attributeOldValue: true });
  document.addEventListener("visibilitychange", () => badgesSoon(0));
  setInterval(badgesSoon, 30000, 0);

  sync();
  looking(() => s.open, look);
  // pushState from the page's own scripts isn't visible here, so watch the address.
  if (window.navigation) navigation.addEventListener("navigatesuccess", () => setTimeout(sync, 50));
  setInterval(sync, 800);
})();
