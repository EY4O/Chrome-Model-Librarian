// What the extension's scripts in web pages share. A content script can't import, but it can be given two files:
// this one is listed before content/civitai.js, content/sites.js and content/gallery.js in the manifest, and the unit
// tests load this very file (tests/shared.test.mjs), so what they check is what runs in the page.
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
  // Twitter Media Downloader's kind of name: <handle>-<post id>-<yyyymmdd_hhmmss>-img<n>.<ext>
  function tweetName(handle, id, when, n, ext) {
    const d = when ? new Date(when) : null;
    const p = (x) => String(x).padStart(2, "0");
    const stamp = d && !isNaN(d) ? `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}_${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}` : "00000000_000000";
    return `${handle}-${id}-${stamp}-img${n}${ext}`;
  }
  // DeviantArt's own name for a download: <title>_by_<artist>_d<id in base 36>
  function deviationName(slug, artist, id, ext) {
    const t = String(slug || "art").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "art";
    return `${t}_by_${String(artist).toLowerCase()}_d${Number(id).toString(36)}${ext}`;
  }

  return { h, fmtSize, STALE_MSG, send, keyOf, planKey, urlKey, fileState, civitaiPage, SITES, siteOf, booruName, tweetName, deviationName };
})();
