// Saving pictures and videos for Model Librarian Gallery, on the sites the extension knows: a save button on the ones you
// rest the mouse on, and the answers the right-click menu and the popup's "Save from this page" ask for. Each
// site's reader finds the full picture (not the preview shown), who made it, the post's title and its tags; the
// service worker saves the picture into Downloads\Model Librarian Gallery with that as a note beside it.
(() => {
  // On a site that is turned on this runs on every page and shows the button. On one that is off, the service worker puts
  // it into the one page the right-click menu or the popup was used on, to read the post there: no button (__mlQuiet).
  // Put in again when the site is turned on with the page open: the button, then.
  if (window.__mlGallery) { window.__mlGallery.show?.(); return; }
  const here = window.__mlGallery = {};

  // (which site this is, and the names its pictures are saved under: content/shared.js, which the tests check)
  const { siteOf, booruName, tweetName, deviationName } = MLShared;
  const MIN = 150;  // pictures smaller than this (avatars, icons) get no button
  const ext = (u, d = ".jpg") => { const m = String(u).split(/[?#]/)[0].match(/\.([A-Za-z0-9]{2,5})$/); return m ? "." + m[1].toLowerCase() : d; };
  const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
  const meta = (p, doc = document) => doc.querySelector(`meta[property="${p}"], meta[name="${p}"]`)?.content || "";
  // (read in a document of its own, where nothing loads or runs: a description's pictures and handlers stay out of this page)
  const plain = (html) => new DOMParser().parseFromString(String(html || "").replace(/<br\s*\/?>/gi, "\n"), "text/html").body.textContent.trim();
  const json = async (url) => { const r = await fetch(url, { credentials: "include" }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
  const page = async (url) => new DOMParser().parseFromString(await (await fetch(url, { credentials: "include" })).text(), "text/html");
  const abs = (u, base = location.href) => { try { return new URL(u, base).toString(); } catch { return u; } };
  // a picture's or a video's own address as the page has it ("" for a drawn one, Pixiv's animations; a video the site
  // plays in pieces has a blob: address, which is no file)
  const srcOf = (el) => (el ? el.currentSrc || el.src || el.querySelector?.("source[src]")?.src || "" : "");
  const isVideo = (el) => !!el && el.tagName === "VIDEO";
  const VIDEO_FILE = /\.(mp4|webm|mov|m4v)$/i;
  const PIECES = "This site plays the video in pieces and gives no file of it, so it can't be saved.";

  // ---------------------------------------------------------------- the readers: a post -> its pictures, with what's known
  const pixiv = {
    // the picture's own artwork first (its link, or its file's name), the page's only for the page's own pictures
    id: (img) => (img?.closest("a[href*='/artworks/']")?.getAttribute("href").match(/\/artworks\/(\d+)/) || [])[1]
      || (srcOf(img).match(/\/(\d+)_p\d+/) || [])[1] || (location.pathname.match(/\/artworks\/(\d+)/) || [])[1],
    async post(id) {
      const [{ body: b }, { body: pages }] = await Promise.all([json(`/ajax/illust/${id}`), json(`/ajax/illust/${id}/pages`)]);
      const known = { page: `https://www.pixiv.net/artworks/${id}`, site: "pixiv", post: id, artist: b.userName, artist_url: `https://www.pixiv.net/users/${b.userId}`,
        title: b.illustTitle || b.title, description: plain(b.illustComment || b.description), tags: (b.tags?.tags || []).map((t) => t.tag) };
      if (b.illustType === 2) {  // an animation: Pixiv has its frames in a zip, and how long each is shown (offscreen.js makes one file of them)
        const { body: a } = await json(`/ajax/illust/${id}/ugoira_meta`);
        return [{ src: a.originalSrc || a.src, frames: (a.frames || []).map((f) => ({ file: String(f.file), delay: Number(f.delay) })), thumb: b.urls?.small || pages[0]?.urls?.small,
          name: `${id}_p0.webp`, ...known }];
      }
      return pages.map((p) => ({ src: p.urls.original, thumb: p.urls.small || p.urls.thumb_mini, name: p.urls.original.split("/").pop(), ...known }));
    },
    async one(img) {
      const id = this.id(img);
      if (!id) return null;
      const all = await this.post(id);
      const n = Number((srcOf(img).match(/_p(\d+)/) || [])[1] || 0);
      return [all[n] || all[0]];
    },
    async all() { const id = this.id(); return id ? this.post(id) : []; },
  };

  const x = {
    article: (img) => img.closest("article"),
    status(art) {
      const a = [...art.querySelectorAll("a[href*='/status/']")].find((l) => l.querySelector("time")) || art.querySelector("a[href*='/status/']");
      const m = a && a.getAttribute("href").match(/^\/([^/]+)\/status\/(\d+)/);
      return m ? { handle: m[1], id: m[2], when: a.querySelector("time")?.getAttribute("datetime") } : null;
    },
    items(art) {
      const s = this.status(art);
      if (!s) return [];
      const words = text(art.querySelector("[data-testid='tweetText']"));
      // (a quoted post sits inside as a card, a link of its own: its pictures are its author's, not this post's)
      const own = (sel) => [...art.querySelectorAll(sel)].filter((el) => !el.closest("div[role='link']"));
      const known = { page: `https://x.com/${s.handle}/status/${s.id}`, site: "x", post: s.id, artist: s.handle, artist_url: `https://x.com/${s.handle}`, title: words.slice(0, 200),
        description: words.length > 200 ? words : "", tags: (words.match(/#[\p{L}\p{N}_]+/gu) || []).map((t) => t.slice(1)) };
      return [...own("img[src*='pbs.twimg.com/media/']").map((img, i) => {
        const u = new URL(img.src);
        u.searchParams.set("name", "orig");
        const fmt = u.searchParams.get("format") || "jpg";
        return { src: u.toString(), thumb: img.src, name: tweetName(s.handle, s.id, s.when, i + 1, "." + fmt), ...known };
      }), ...own("video").filter((v) => this.gif(v)).map((v, i) => (  // (a GIF on X is a little MP4 that the page has the address of)
        { src: srcOf(v), thumb: v.poster || undefined, name: tweetName(s.handle, s.id, s.when, i + 1, ext(srcOf(v), ".mp4"), "gif"), ...known }))];
    },
    gif: (v) => /^https:\/\/video\.twimg\.com\/tweet_video\//.test(srcOf(v)),
    async one(img) {
      if (isVideo(img) && !this.gif(img)) return [{ cant: "X plays its videos in pieces and gives a page no file of them, so this one can't be saved. A GIF on X can." }];
      const art = this.article(img);
      if (!art) return null;
      const all = this.items(art);
      const its = all.find((i) => (isVideo(img) ? i.src === srcOf(img) : i.thumb === img.src));
      return [its || (isVideo(img) ? null : all[0])].filter(Boolean);
    },
    async all() {
      const m = location.pathname.match(/\/status\/(\d+)/);
      const arts = [...document.querySelectorAll("article")];
      const main = m ? arts.find((a) => this.status(a)?.id === m[1]) : null;
      return (main ? [main] : arts).flatMap((a) => this.items(a));
    },
  };

  const deviantart = {
    async read(url, doc, video = null) {  // video: the film on the page, when that is what's being saved (og:image is only its still)
      const m = new URL(url).pathname.match(/^\/([^/]+)\/art\/(.+?)-(\d+)\/?$/);
      if (!m) return [];
      const [, artist, slug, id] = m;
      const img = doc === document ? document.querySelector("img[property='contentUrl'], img[fetchpriority='high']") : null;
      const src = video ? srcOf(video) : (img && img.src) || meta("og:image", doc);
      if (video && !/^https:/.test(src)) return [{ cant: PIECES }];
      if (!src) return [];
      const title = meta("og:title", doc).replace(/ by .+? on DeviantArt$/i, "") || slug.replace(/-/g, " ");
      return [{ src, thumb: video ? video.poster || undefined : src, name: deviationName(slug, artist, id, ext(src, video ? ".mp4" : ".jpg")),
        page: `https://www.deviantart.com/${artist}/art/${slug}-${id}`, site: "deviantart", post: id, artist, artist_url: `https://www.deviantart.com/${artist}`,
        title, description: meta("og:description", doc), tags: [...doc.querySelectorAll("a[href*='/tag/']")].map(text).filter((t) => t && t.length < 60) }];
    },
    async one(img) {
      const link = img.closest("a[href*='/art/']");
      if (/\/art\//.test(location.pathname) && (!link || abs(link.href) === location.href)) return this.read(location.href, document, isVideo(img) ? img : null);
      if (isVideo(img)) return null;  // (a film playing in a list: itself, as the page plays it)
      return link ? this.read(abs(link.href), await page(link.href)) : null;
    },
    async all() { return /\/art\//.test(location.pathname) ? this.read(location.href, document) : []; },
  };

  // Danbooru and e621 say it all as JSON; Gelbooru, Safebooru, yande.re and Konachan are read from the post's page
  const booru = {
    tag: (doc, type) => [...doc.querySelectorAll(`li.tag-type-${type}`)].map((li) => text([...li.querySelectorAll("a[href*='tags=']")].pop())).filter(Boolean),
    // (Danbooru's and e621's safe-mode mirrors, safebooru.donmai.us and e926.net, are the same posts under the same numbers:
    // the page is the one you saved from, the site the one the Gallery knows)
    async danbooru(id) {
      const p = await json(`/posts/${id}.json`);
      const artist = (p.tag_string_artist || "").split(" ")[0];
      // (an animation from Pixiv is kept as a zip of its frames: the video Danbooru made of it is what it plays, and what is saved)
      const zip = p.file_ext === "zip", src = zip ? (VIDEO_FILE.test(p.large_file_url || "") ? p.large_file_url : "") : p.file_url;
      if (zip && !src) return [{ cant: "Danbooru has this animation only as a zip of its frames, which the Gallery doesn't take." }];
      return [{ src, thumb: p.preview_file_url || p.file_url, name: booruName(p.md5, zip ? ext(src, ".webm") : "." + p.file_ext, artist, (p.tag_string_character || "").split(" ")[0]),
        page: `${location.origin}/posts/${id}`, site: "danbooru", post: String(id), artist: artist.replace(/_/g, " "),
        artist_url: artist ? `https://danbooru.donmai.us/artists/show_or_new?name=${encodeURIComponent(artist)}` : undefined,
        tags: [p.tag_string_character, p.tag_string_copyright, p.tag_string_general].join(" ").split(" ").filter(Boolean).map((t) => t.replace(/_/g, " ")),
        characters: (p.tag_string_character || "").split(" ").filter(Boolean) }];  // (each one as a character for the note: background.js)
    },
    async e621(id) {
      const { post: p } = await json(`/posts/${id}.json`);
      const artist = (p.tags.artist || []).find((a) => !["conditional_dnp", "sound_warning", "unknown_artist"].includes(a)) || "";
      return [{ src: p.file.url, thumb: p.preview?.url || p.file.url, name: booruName(p.file.md5, "." + p.file.ext, artist), page: `${location.origin}/posts/${id}`,
        site: "e621", post: String(id), artist: artist.replace(/_/g, " "), description: p.description || "",
        tags: [...(p.tags.character || []), ...(p.tags.species || []), ...(p.tags.general || [])].map((t) => t.replace(/_/g, " ")) }];
    },
    page(doc, url, site) {  // a Gelbooru-like or Moebooru post page
      const orig = doc.querySelector("#highres, a#png, a.original-file-unchanged, a.original-file-changed")?.getAttribute("href")
        || [...doc.querySelectorAll("a")].find((a) => /original image/i.test(a.textContent))?.getAttribute("href")
        || doc.querySelector("#image")?.getAttribute("src") || doc.querySelector("video source[src], video[src]")?.getAttribute("src") || meta("og:image", doc);
      if (!orig) return [];
      const id = new URL(url).searchParams.get("id") || (url.match(/\/post\/show\/(\d+)/) || [])[1];
      const artist = this.tag(doc, "artist")[0] || "";
      const src = abs(orig, url);
      const md5 = (src.match(/([0-9a-f]{32})/) || [])[1];
      return [{ src, thumb: VIDEO_FILE.test(src.split(/[?#]/)[0]) ? meta("og:image", doc) || undefined : src, name: md5 ? booruName(md5, ext(src), artist, this.tag(doc, "character")[0]) : undefined, page: url, site, post: id,
        artist: artist.replace(/_/g, " "), tags: [...this.tag(doc, "character"), ...this.tag(doc, "copyright"), ...this.tag(doc, "general")].map((t) => t.replace(/_/g, " ")) }];
    },
    site: () => siteOf(location.href),
    idOf(href) {
      const u = new URL(href, location.href);
      return u.searchParams.get("id") || (u.pathname.match(/\/posts?\/(?:show\/)?(\d+)/) || [])[1];
    },
    async read(id, href) {
      const s = this.site();
      if (s === "danbooru") return this.danbooru(id);
      if (s === "e621") return this.e621(id);
      return this.page(href === location.href ? document : await page(href), href, s);
    },
    async one(img) {
      const link = img.closest("a[href]");
      const here = this.idOf(location.href);
      if (here && (!link || this.idOf(link.href) === here || /#|javascript:/.test(link.getAttribute("href")))) return this.read(here, location.href);
      const id = link && this.idOf(link.href);
      return id ? this.read(id, abs(link.href)) : null;
    },
    async all() { const id = this.idOf(location.href); return id ? this.read(id, location.href) : []; },
  };

  const pawchive = {
    where: (url) => (new URL(url, location.href).pathname.match(/^\/([a-z]+)\/user\/([^/]+)\/post\/([^/]+)/) || []).slice(1),
    async read(url) {
      const [service, user, id] = this.where(url);
      if (!id) return [];
      const doc = url === location.href ? document : await page(url);
      const p = await json(`/api/v1/${service}/user/${user}/post/${id}`);
      const artist = text(doc.querySelector(".post__user-name")) || meta("og:title", doc).replace(/^.* by (.+?) from .*$/, "$1");
      const pic = /\.(png|jpe?g|webp|gif|avif|bmp|mp4|webm|mov|m4v)$/i;
      const links = new Map([...doc.querySelectorAll("a.fileThumb, a[href*='/data/']")].map((a) => [new URL(a.href).pathname, a.href]));
      return [p.file, ...(p.attachments || [])].filter((f) => f && f.path && pic.test(f.name || f.path)).map((f) => ({
        src: links.get(`/data${f.path}`) || `https://n${f.node || 2}.pawchive.pw/data${f.path}?f=${encodeURIComponent(f.name)}`,
        thumb: VIDEO_FILE.test(f.name || f.path) ? undefined : `https://img.pawchive.pw/thumbnail/data${f.path}`, name: f.name, page: `https://pawchive.pw/${service}/user/${user}/post/${id}`,
        site: "pawchive", post: id, artist, artist_url: `https://pawchive.pw/${service}/user/${user}`, title: p.title, description: plain(p.content),
        tags: Array.isArray(p.tags) ? p.tags : [] }));
    },
    async one(img) {
      const here = this.where(location.href).length ? location.href : null;
      const link = img.closest("a[href*='/post/']");
      const all = await this.read(here || (link && abs(link.href)) || "");
      const path = (srcOf(img).match(/\/data(\/[^?]+)/) || [])[1];
      return here ? [all.find((i) => path && i.src.includes(path)) || (isVideo(img) ? null : all[0])].filter(Boolean) : all;
    },
    async all() { return this.where(location.href).length ? this.read(location.href) : []; },
  };

  const site = siteOf(location.href);  // (the boorus are read alike; the others each have a reader of their own)
  const reader = { pixiv, x, deviantart, pawchive }[site] || (site ? booru : null);
  if (!reader) return;

  // a picture the reader can't place (an odd page), or whose post couldn't be read (the site changed, or didn't answer):
  // itself, as the page shows it, with the page it's on. asShown says which, so the save doesn't pass for a full one:
  // "unread" (a post that couldn't be read) or "plain" (no post to read)
  // A video with no file to save is an item too, {cant: why}: nothing is saved, and the reason is said.
  const plainItem = (img, why) => {
    const src = srcOf(img), film = img.tagName !== "IMG";
    if (film && !/^https?:/.test(src)) return { cant: isVideo(img) ? PIECES : "Model Librarian couldn't read this animation from the site." };
    return { src, thumb: film ? img.poster || undefined : img.src, ext: film ? ".mp4" : undefined, page: location.href, title: document.title, asShown: why };
  };
  async function itemsFor(img) {
    try {
      const got = await reader.one(img) || [];
      const full = got.filter((it) => it && (it.src || it.cant));
      if (full.length) return full;
      return [plainItem(img, got.length ? "unread" : "plain")];  // (a post whose file the site won't give: read, but not its picture)
    } catch (e) {
      console.warn("Model Librarian: couldn't read this post", e);
      return [plainItem(img, "unread")];
    }
  }

  // ---------------------------------------------------------------- the save button on a picture
  let saveButton = null;
  here.show = () => { if (!window.__mlQuiet) { saveButton = saveButton || button(); saveButton.on(true); } };
  function button() {
  let off = false;
  // (the button of the version before, left on the page when the extension was updated: this one takes its place)
  for (const old of [...document.documentElement.children]) {
    const r = old.tagName === "DIV" ? chrome.dom.openOrClosedShadowRoot(old) : null;
    if (r && !r.querySelector(".panel") && r.querySelector("button > img")?.src === chrome.runtime.getURL("icons/icon32.png")) old.remove();
  }
  const box = document.createElement("div");
  // closed: the page's own scripts can't reach the button, so they can't press it
  const root = box.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    :host { all: initial; }
    button { position: fixed; z-index: 2147483000; display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px 0 8px; border-radius: 999px;
      border: 1px solid rgba(255,255,255,.18); background: rgba(18,19,24,.88); color: #f2f2f4; font: 600 12px system-ui, "Segoe UI", sans-serif; cursor: pointer; white-space: nowrap;
      box-shadow: 0 4px 14px rgba(0,0,0,.4); }
    button:hover { background: #1f6ae0; border-color: #2f7cf6; }
    button[hidden] { display: none; }
    img { width: 16px; height: 16px; }
  </style><button type="button" hidden title="Save to Downloads\\Model Librarian Gallery, with its artist, title and tags, for the Gallery to file">
    <img alt=""><span>Save</span></button>`;
  const btn = root.querySelector("button");
  root.querySelector("img").src = chrome.runtime.getURL("icons/icon32.png");
  const label = root.querySelector("span");
  const TITLE = btn.title;
  // what the button says of a picture saved as the page shows it, instead of the post's own with its details
  const AS_SHOWN = {
    unread: "Model Librarian couldn't read this post (the site may have changed, or didn't answer), so it was saved as this page shows it, which may be smaller than the original, without its artist, title or tags.",
    plain: "This isn't one of a post Model Librarian can read here, so it was saved as this page shows it, without an artist, title or tags.",
  };
  let target = null, hideTimer = null;
  document.documentElement.append(box);
  // After the extension is updated or reloaded, this page's script is cut off from it until the page is reloaded:
  // the button says so, instead of waiting for an answer that can't come.
  const STALE = {};
  const send = async (msg) => {
    try { return await chrome.runtime.sendMessage(msg); }
    catch (e) { return !chrome.runtime?.id || /context invalidated/i.test(String(e && e.message)) ? STALE : { error: String((e && e.message) || e) }; }
  };
  const stale = () => { label.textContent = "Reload the page"; btn.title = "Model Librarian for Chrome was updated: reload this page to save pictures again."; };

  const place = () => {
    if (!target || !target.isConnected) return hide();
    const r = target.getBoundingClientRect();
    if (r.width < MIN || r.height < MIN || r.bottom < 0 || r.top > innerHeight) return hide();
    btn.style.top = `${Math.max(8, r.top + 8)}px`;
    btn.hidden = false;  // (shown first: its width, which its words change, puts its right side by the picture's)
    btn.style.left = `${Math.max(8, Math.min(innerWidth - 8, r.right - 8) - btn.offsetWidth)}px`;
  };
  const hide = () => { btn.hidden = true; target = null; };
  // What the mouse is on: a picture, or a video. A site's player lays its controls over the video, so the mouse never is
  // on the video itself there: what lies under it is looked at too, on a page that has a video at all. (Pixiv draws its
  // animations on a canvas.)
  const MOVING = site === "pixiv" ? "video, canvas" : "video";
  const under = (e) => e.target.closest?.(`img, ${MOVING}`)
    || (e.target !== box && document.querySelector(MOVING) ? document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.matches(MOVING)) : null) || null;
  document.addEventListener("mouseover", (e) => {
    if (off) return;
    const el = under(e);
    if (el && el === target) return clearTimeout(hideTimer);
    if (el && (el.tagName === "IMG" ? el.naturalWidth : el.getBoundingClientRect().width) >= MIN) {
      clearTimeout(hideTimer);
      target = el;
      label.textContent = "Save";
      btn.title = TITLE;
      place();
    } else if (!el && target && target.tagName !== "IMG" && e.target !== box) hideTimer = setTimeout(hide, 250);  // (left the player, whose controls were what the mouse was on)
  }, true);
  document.addEventListener("mouseout", (e) => {
    if (e.target === target && e.relatedTarget !== box) hideTimer = setTimeout(hide, 250);
  }, true);
  btn.addEventListener("mouseenter", () => clearTimeout(hideTimer));
  btn.addEventListener("mouseleave", () => { hideTimer = setTimeout(hide, 250); });
  addEventListener("scroll", () => { if (!btn.hidden) place(); }, { passive: true, capture: true });
  btn.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const img = target;
    if (!img) return;
    if (!chrome.runtime?.id) return stale();
    label.textContent = "Saving…";
    const items = await itemsFor(img);
    if (items[0].cant) { label.textContent = "Can't save"; btn.title = items[0].cant; return; }
    if (items[0].frames) label.textContent = "Making one file…";
    const r = await send({ type: "gallerySave", items });
    if (r === STALE) return stale();
    const shown = r && r.saved ? AS_SHOWN[items[0].asShown] : null;  // (not the post's own picture: said, not passed off as one)
    // (saved, but the note beside it couldn't be written: the Gallery won't know its artist, title or tags)
    const bare = r && r.saved && r.bare ? "Saved, but without its artist, title or tags: the note beside the picture couldn't be written." : null;
    label.textContent = r && r.saved ? (shown ? "Saved as shown" : bare ? "Saved, no details" : r.saved > 1 ? `Saved ${r.saved}` : "Saved ✓") : "Didn't save";
    btn.title = r && r.error ? r.error : shown || bare || TITLE;
  });
  return { on(yes) { off = !yes; if (off) hide(); } };
  }
  here.show();

  // ---------------------------------------------------------------- what the right-click menu and the popup ask
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === "siteOff") { if (saveButton && (msg.sites || []).includes(site)) saveButton.on(false); return false; }  // (turned off with this page open)
    if (msg?.type === "galleryItemsFor") {  // the picture or video right-clicked (by its address)
      const img = [...document.images, ...document.querySelectorAll("video")].find((i) => i.src === msg.src || srcOf(i) === msg.src);
      (img ? itemsFor(img) : Promise.resolve([{ src: msg.src, thumb: msg.src, page: location.href, title: document.title }])).then(reply);
      return true;
    }
    if (msg?.type === "galleryPage") {  // every picture of the post on the page
      reader.all().then((all) => {
        const items = all.filter((it) => it && it.src), cant = all.find((it) => it && it.cant);
        const film = site === "x" && /\/status\/\d+/.test(location.pathname) && [...document.querySelectorAll("article video")].some((v) => !x.gif(v));
        // (cant: why there's nothing to save of a post that was read: said, and no other pictures of the page offered in its place)
        reply({ items, known: true, cant: items.length ? undefined : cant ? cant.cant : film ? "X plays its videos in pieces and gives a page no file of them, so they can't be saved." : undefined });
      }, (e) => reply({ items: [], known: true, error: e.message }));
      return true;
    }
    return false;
  });
})();
