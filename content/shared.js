// What the extension's scripts in web pages share. A content script can't import, but it can be given two files:
// this one is listed before content/civitai.js and content/sites.js in the manifest, and before content/gallery.js in
// lib/sites.js, and the unit tests load this very file (tests/shared.test.mjs), so what they check is what runs in the page.
// It only defines things: nothing here looks at the page or talks to the extension until one of those scripts calls it.
// (Set outright, never "if it isn't there yet": an element of the page named MLShared would pass for it.)
globalThis.MLShared = (() => {
  // ---------------------------------------------------------------- the panels' building blocks
  const h = (tag, attrs, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else if (k === "style") el.style.cssText = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
    return el;
  };
  const fmtSize = (b) => {
    if (!b) return "";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return `${b >= 100 || i === 0 ? Math.round(b) : b.toFixed(1)} ${u[i]}`;
  };
  // Is ComfyUI still there? Asked as the page opens or comes to the front, when its panel opens (the script asks
  // that itself), and every half minute while that is open: the service worker looks for it by itself only while something waits.
  const looking = (open, look) => {
    document.addEventListener("visibilitychange", () => { if (!document.hidden) look(); });
    setInterval(() => { if (open() && !document.hidden) look(); }, 30000);
    if (!document.hidden) look();
  };
  // how many of your own pictures used a model, as Model Librarian heard it from the Gallery ({n, last, s: the usual
  // strength}): "In 340 of your pictures, usually at 0.7". null when it didn't say
  const usedIn = (p) => {
    const n = Math.floor(Number(p && p.n)), at = p && typeof p.s === "number" && Number.isFinite(p.s) ? String(Math.round(p.s * 100) / 100) : null;
    if (!(n > 0)) return null;
    return `In ${n === 1 ? "one" : n.toLocaleString("en-US")} of your pictures${at === null ? "" : `, ${n === 1 ? "" : "usually "}at ${at}`}`;
  };
  // is version a the same as b or newer ("1.29.0")? (as lib/comfy.js: newer)
  const atLeast = (a, b) => {
    const [x, y] = [a, b].map((v) => String(v || "0").split(".").map(Number));
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return true;
  };
  // While Model Librarian isn't there: why, what becomes of a download clicked now, and where Model Librarian comes from
  // when a ComfyUI answered without it, or with one that is too old (conn.need: lib/comfy.js, as the address is)
  const ML_PAGE = "https://github.com/EY4O/ComfyUI-Model-Librarian";
  const notThere = (conn) => h("div", { class: "dim" }, `${conn.error || "ComfyUI isn't running"}. Downloads wait in the extension until then.`,
    conn.need ? [" ", h("a", { href: ML_PAGE, target: "_blank", rel: "noopener noreferrer", style: "color:#7fb0ff" }, conn.need === "update" ? "Update Model Librarian ↗" : "Get Model Librarian ↗")] : null);
  // after the extension is updated or reloaded, a page's script is cut off from it: say so once, plainly
  const STALE_MSG = "Model Librarian for Chrome was updated: reload this page to use it again.";
  const send = (msg) => new Promise((res) => {
    if (!chrome.runtime?.id) return res({ error: STALE_MSG });
    try { chrome.runtime.sendMessage(msg, (r) => res(chrome.runtime.lastError ? { error: /context invalidated/i.test(chrome.runtime.lastError.message) ? STALE_MSG : chrome.runtime.lastError.message } : r)); }
    catch (e) { res({ error: /context invalidated/i.test(String(e.message || e)) ? STALE_MSG : String(e.message || e) }); }
  });

  // ---------------------------------------------------------------- the download list, as a page's panel reads it
  // the keys lib/queue.js files things under (a test holds the two together)
  const keyOf = (versionId, fileId) => `${versionId}:${fileId || "primary"}`;
  const planKey = (d) => `p:${d.folder}/${d.rel}`.toLowerCase();
  const urlKey = (url, folder) => `u:${url}|${folder}`.toLowerCase();
  // another file under way that has this HuggingFace file's name and folder (lib/queue.js: nameTaken; a test holds the two together)
  const urlName = (url) => {
    const last = String(url || "").split(/[?#]/)[0].split("/").pop();
    try { return decodeURIComponent(last).toLowerCase(); } catch { return last.toLowerCase(); }
  };
  const nameTaken = (queue, url, folder) => queue.find((x) => x.kind === "url" && x.url !== url && x.folder === folder
    && ["queued", "downloading"].includes(x.status) && urlName(x.url) === urlName(url)) || null;
  // Of the models a collection's page asks for, the ones still to ask for: not the ones in the download list, nor the ones
  // the page's last run passed over (yours already, or nothing to download). COLLECT_MOST: how many are taken in one go.
  const COLLECT_MOST = 200;
  function collectLeft(ids, queue, results) {
    const asked = new Set((results || []).filter((r) => r.skip || r.have).map((r) => String(r.id)));
    for (const x of queue) {
      const m = !["error", "cancelled"].includes(x.status) && String(x.pageUrl || "").match(/\/models\/(\d+)/);
      if (m) asked.add(m[1]);
    }
    return ids.filter((id) => !asked.has(String(id)));
  }
  // A file's state on a model page: the download list first (a click on the version's main Download covers its primary
  // file), then what the library said of the version, which is about its primary file only.
  function fileState(queue, versionId, file, owned) {
    const item = queue.find((x) => x.key === keyOf(versionId, file.id)) || (file.primary ? queue.find((x) => x.key === keyOf(versionId, null)) : null);
    if (item) return item;
    if (owned === "have" && file.primary) return { status: "have" };
    if (owned === "downloading" && file.primary) return { status: "downloading", done: 0, total: 0 };
    return null;
  }

  // ---------------------------------------------------------------- which page this is
  // A CivitAI page the panel has something for: a model, a collection, an image or a post (on any of its sites), else null.
  function civitaiPage(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    const name = u.hostname.replace(/\.$/, "");  // (civitai.com. is civitai.com)
    if (!/(^|\.)civitai\.(com|green|red)$/.test(name)) return null;
    const host = name.replace(/^www\./, "");
    const col = u.pathname.match(/^\/collections\/(\d+)/);
    if (col) return { kind: "collection", host, id: Number(col[1]), url: `https://${host}/collections/${col[1]}` };
    const im = u.pathname.match(/^\/(images|posts)\/(\d+)/);
    if (im) return { kind: im[1] === "images" ? "image" : "post", host, id: Number(im[2]), url: `https://${host}/${im[1]}/${im[2]}` };
    const m = u.pathname.match(/^\/models\/(\d+)/);
    if (!m) return null;
    const v = u.searchParams.get("modelVersionId");
    return { kind: "model", host, modelId: Number(m[1]), versionId: v && /^\d+$/.test(v) ? Number(v) : null };
  }

  // ---------------------------------------------------------------- HuggingFace pages and files
  const FOLDERS = ["checkpoints", "diffusion_models", "loras", "text_encoders", "vae", "clip_vision", "controlnet", "upscale_models",
    "embeddings", "model_patches", "audio_encoders", "style_models"];
  const MODEL_EXT = /\.(safetensors|sft|gguf|ckpt|pt|pth|bin)$/i;
  // A model file's ComfyUI folder, guessed from its path (Comfy-Org repos use the folder names) and name.
  function guessFolder(path) {
    const p = String(path || "").toLowerCase();
    const seg = FOLDERS.find((f) => p.split("/").includes(f)) || (p.split("/").includes("unet") ? "diffusion_models" : p.split("/").includes("clip") ? "text_encoders" : null);
    if (seg) return seg;
    // (a repository in the diffusers layout names its folders after a pipeline's parts)
    const part = p.split("/").slice(0, -1).pop() || "";
    if (/^text_encoder(_\d+)?$/.test(part)) return "text_encoders";
    if (/^transformer(_\d+)?$/.test(part)) return "diffusion_models";
    if (part === "image_encoder") return "clip_vision";
    const n = p.split("/").pop();
    if (/vae/.test(n)) return "vae";
    if (/lora|lycoris|locon/.test(n)) return "loras";
    if (/(^|[_-])(t5|umt5|clip_[lg]|qwen.*vl|gemma|llama|text_?enc)/.test(n)) return "text_encoders";
    if (/controlnet|control_/.test(n)) return "controlnet";
    if (/esrgan|upscale|\dx[_-]/.test(n)) return "upscale_models";
    if (n.endsWith(".gguf")) return "diffusion_models";
    return "checkpoints";
  }
  // huggingface.co's own sections: the first part of an address that isn't a user or an organization
  const HF_SECTIONS = new Set(["datasets", "spaces", "models", "docs", "blog", "settings", "organizations", "collections", "papers", "posts",
    "learn", "tasks", "new", "join", "login", "logout", "pricing", "enterprise", "api", "chat", "changelog", "notifications", "billing",
    "inference", "inference-endpoints", "storage", "welcome", "search", "terms-of-service", "privacy", "content-guidelines", "brand",
    "support", "jobs", "languages", "licenses", "metrics", "oauth", "subscribe", "front", "static", "assets", "kernels"]);
  const unesc = (x) => { try { return decodeURIComponent(x); } catch { return x; } };  // (a malformed %-escape: as it is)
  // A HuggingFace page the panel has something for. "hf": one model file's page. "hfrepo": a model repository's front
  // page or one of its folders (its model files are listed when the panel is opened; only then is it known to be a
  // model repository at all). Else null.
  function hfPage(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.hostname.replace(/\.$/, "") !== "huggingface.co") return null;
    const seg = u.pathname.split("/").filter(Boolean);
    if (seg.length < 2 || HF_SECTIONS.has(seg[0].toLowerCase()) || !/^[\w.-]+$/.test(seg[0]) || !/^[\w.-]+$/.test(seg[1])) return null;
    const repo = `${seg[0]}/${seg[1]}`;
    if (seg.length >= 5 && (seg[2] === "blob" || seg[2] === "resolve")) {
      const raw = seg.slice(4).join("/");
      if (!MODEL_EXT.test(raw)) return null;
      const path = unesc(raw);
      return { site: "hf", url: `https://huggingface.co/${repo}/blob/${seg[3]}/${raw}`, repo, path, name: path.split("/").pop() };
    }
    if (seg.length === 2) return { site: "hfrepo", repo, rev: "main", dir: "" };
    if (seg[2] === "tree" && seg.length >= 4) return { site: "hfrepo", repo, rev: unesc(seg[3]), dir: seg.slice(4).map(unesc).join("/") };
    return null;
  }
  const hfPath = (path) => String(path).split("/").map(encodeURIComponent).join("/");
  // HuggingFace's own list of a repository's files (its public API; one page of it), and a file's page
  const hfTreeUrl = (p) => `https://huggingface.co/api/models/${p.repo}/tree/${encodeURIComponent(p.rev)}${p.dir ? "/" + hfPath(p.dir) : ""}?recursive=true`;
  const hfFileUrl = (repo, rev, path) => `https://huggingface.co/${repo}/blob/${encodeURIComponent(rev)}/${hfPath(path)}`;
  // the model files in one page of that list: {path, name, size, sha} (the SHA256 only where HuggingFace gives one)
  function hfModelFiles(list) {
    const out = [];
    for (const e of Array.isArray(list) ? list : []) {
      if (!e || e.type !== "file" || typeof e.path !== "string" || e.path.length > 400 || !MODEL_EXT.test(e.path)) continue;
      const lfs = e.lfs && typeof e.lfs === "object" ? e.lfs : {};
      const sha = /^[0-9a-f]{64}$/i.test(String(lfs.oid || "")) ? String(lfs.oid).toLowerCase() : null;
      const size = [lfs.size, e.size].map(Number).find((n) => Number.isFinite(n) && n > 0) || null;  // (the file's own size, not its pointer's)
      out.push({ path: e.path, name: e.path.split("/").pop(), size, sha });
    }
    return out;
  }
  // where the list goes on (the answer's Link header): followed only on HuggingFace's own API
  function hfNext(link) {
    const m = String(link || "").match(/<([^>]+)>\s*;\s*rel="?next"?/i);
    if (!m) return null;
    try {
      const u = new URL(m[1]);
      return u.origin === "https://huggingface.co" && u.pathname.startsWith("/api/models/") ? u.href : null;
    } catch { return null; }
  }

  // the picture sites the extension reads (the full picture, the artist, the tags), by the name the Gallery knows each under
  const SITES = {
    pixiv: ["www.pixiv.net"],
    x: ["x.com", "twitter.com", "mobile.twitter.com"],
    deviantart: ["www.deviantart.com"],
    danbooru: ["danbooru.donmai.us", "safebooru.donmai.us"],  // (and its safe-mode mirror: the same posts)
    gelbooru: ["gelbooru.com"],
    safebooru: ["safebooru.org"],
    yandere: ["yande.re"],
    konachan: ["konachan.com", "konachan.net"],
    e621: ["e621.net", "e926.net"],
    pawchive: ["pawchive.pw"],
  };
  function siteOf(url) {
    let host;
    try { host = new URL(url).hostname.toLowerCase().replace(/\.$/, ""); } catch { return null; }
    return Object.keys(SITES).find((k) => SITES[k].includes(host)) || null;
  }

  // ---------------------------------------------------------------- the names pictures are saved under
  // (each site's own kind of name, which the Gallery reads the artist from)
  // a Danbooru-style name: __<character>_drawn_by_<artist>__<md5>.<ext>
  function booruName(md5, ext, artist, character = "") {
    const tag = (s) => String(s || "").trim().replace(/\s+/g, "_").replace(/[^\w()'-]+/g, "").slice(0, 60);
    const who = tag(character);
    return artist ? `__${who ? who + "_" : ""}drawn_by_${tag(artist)}__${md5}${ext}` : `${md5}${ext}`;
  }
  // Twitter Media Downloader's kind of name: <handle>-<post id>-<yyyymmdd_hhmmss>-img<n>.<ext> (kind: gif for a GIF)
  function tweetName(handle, id, when, n, ext, kind = "img") {
    const d = when ? new Date(when) : null;
    const p = (x) => String(x).padStart(2, "0");
    const stamp = d && !isNaN(d) ? `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}_${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}` : "00000000_000000";
    return `${handle}-${id}-${stamp}-${kind}${n}${ext}`;
  }
  // DeviantArt's own name for a download: <title>_by_<artist>_d<id in base 36>
  function deviationName(slug, artist, id, ext) {
    const t = String(slug || "art").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "art";
    return `${t}_by_${String(artist).toLowerCase()}_d${Number(id).toString(36)}${ext}`;
  }

  return { h, fmtSize, ML_PAGE, looking, atLeast, usedIn, notThere, STALE_MSG, send, keyOf, planKey, urlKey, nameTaken, COLLECT_MOST, collectLeft, fileState, civitaiPage, FOLDERS, MODEL_EXT, guessFolder, hfPage, hfTreeUrl, hfFileUrl,
    hfModelFiles, hfNext, SITES, siteOf, booruName, tweetName, deviationName };
})();
