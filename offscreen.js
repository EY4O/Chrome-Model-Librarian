// A page with no window, for one thing a service worker can't do: hold a file fetched by the extension as a blob: URL
// for Chrome's downloader. Pixiv's originals only come with Pixiv as the referrer, which a download can't send, but a
// fetch from here can (the service worker's header rule sets it); the blob: URL then goes to chrome.downloads.
// A CivitAI picture is read here too (msg.read): what kind of file it is comes from the file, not its address, and
// one with no generation data of its own is given CivitAI's (msg.parameters) before it is handed on.
// A Pixiv animation is made one file here (msg.frames): Pixiv has it as a zip of its frames, which the Gallery doesn't take.
import { kindOf, hasGenData, withParameters, EXT, MIME } from "./lib/embed.js";
import { animatedWebp, frameDelays, zipEntries } from "./lib/ugoira.js";

const BIGGEST = 100 * 1024 * 1024;  // of a picture read whole
const PICTURES = ["png", "jpeg", "webp", "gif", "avif"];
const held = new Map();
const keep = (blob) => { const url = URL.createObjectURL(blob); held.set(url, true); return url; };

// A file asked for, and given up on when nothing more of it comes for a minute: a server that goes quiet would leave the
// save, and the ones after it, waiting for ever. (A slow one may take as long as it needs.) all(most): the whole of it,
// "blob" or "arrayBuffer", up to that many bytes. An error with `direct`: Chrome's own downloader may still manage it.
const QUIET = 60 * 1000;
async function get(url) {
  const ctl = new AbortController();
  let timer = null, got = 0;
  const heard = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(new Error("The site stopped sending it")), QUIET); };
  const why = (e) => (ctl.signal.aborted ? ctl.signal.reason : e);
  const tooBig = () => Object.assign(new Error("It's too big"), { direct: true });
  const stop = () => { clearTimeout(timer); ctl.abort(); };
  heard();
  let r;
  try { r = await fetch(url, { credentials: "omit", signal: ctl.signal }); }
  catch (e) { clearTimeout(timer); throw ctl.signal.aborted ? why(e) : Object.assign(e, { direct: true }); }
  if (!r.ok) { stop(); throw new Error(`The site said ${r.status}`); }
  const type = r.headers.get("content-type") || "";
  const all = async (as, most = Infinity) => {
    if (Number(r.headers.get("content-length")) > most) { stop(); throw tooBig(); }
    const counted = new TransformStream({ transform(chunk, out) { heard(); got += chunk.length; if (got > most) { const e = tooBig(); ctl.abort(e); throw e; } out.enqueue(chunk); } });
    try { return await new Response(r.body ? r.body.pipeThrough(counted) : null, { headers: { "Content-Type": type } })[as](); }
    catch (e) { throw why(e); }
    finally { clearTimeout(timer); }
  };
  return { type: type.split(";")[0].trim().toLowerCase(), all, stop };
}

// the zip's frames, each drawn and made a WebP, then put together: every frame for the time Pixiv shows it. Four at a
// time, each line with a canvas of its own (making a WebP takes the browser a while, on a thread of its own)
const LINES = 4;
const BIGGEST_ZIP = 300 * 1024 * 1024, BIGGEST_FRAME = 60 * 1024 * 1024;
async function animation(zip, said) {
  const files = zipEntries(zip).filter((f) => /\.(jpe?g|png|webp|gif)$/i.test(f.name));
  if (!files.length) throw new Error("There are no frames in it");
  if (files.some((f) => f.size > BIGGEST_FRAME)) throw new Error("A frame is too big");
  const delays = frameDelays(files, said), frames = new Array(files.length);
  const open = async (f) => {
    const packed = new Blob([f.data]);
    return createImageBitmap(f.method === 8 ? await new Response(packed.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob() : packed);
  };
  const first = await open(files[0]), { width, height } = first;  // (its size is the animation's)
  let next = 0;
  const line = async () => {
    const canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext("2d");
    while (next < files.length) {
      const i = next++;
      const bmp = i ? await open(files[i]) : first;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(bmp, 0, 0, width, height);
      bmp.close();
      const webp = await canvas.convertToBlob({ type: "image/webp", quality: 0.92 });
      frames[i] = { webp: new Uint8Array(await webp.arrayBuffer()), delay: delays[i] };
    }
  };
  try { await Promise.all(Array.from({ length: Math.min(LINES, files.length) }, line)); }
  catch (e) { next = files.length; throw e; }  // (one that can't be read: the other lines stop too)
  return new Blob(animatedWebp(frames, width, height), { type: "image/webp" });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // (only the extension's own service worker: its content scripts, inside web pages, share its id)
  if (sender.id !== chrome.runtime.id || sender.tab || !msg || msg.target !== "offscreen") return false;
  if (msg.type === "hold") {
    get(msg.url).then(async (r) => {
      if (msg.frames) return reply({ url: keep(await animation(new Uint8Array(await r.all("arrayBuffer", BIGGEST_ZIP)), msg.frames)), ext: ".webp" });
      if (!msg.read) return reply({ url: keep(await r.all("blob")) });
      if (r.type.startsWith("video/")) { r.stop(); return reply({ video: r.type }); }  // (not read: it may be very big)
      const bytes = new Uint8Array(await r.all("arrayBuffer", BIGGEST));
      const kind = kindOf(bytes);
      if (kind === "mp4" || kind === "webm") return reply({ video: MIME[kind] });
      if (!PICTURES.includes(kind)) throw new Error("The site gave no picture");
      const had = hasGenData(bytes);
      const out = !had && msg.parameters ? withParameters(bytes, String(msg.parameters)) : null;
      reply({ url: keep(new Blob([out || bytes], { type: MIME[kind] })), ext: EXT[kind], had, wrote: !!out });
    }).catch((e) => reply({ error: e.message, direct: !!e.direct }));
    return true;
  }
  if (msg.type === "release") {
    if (held.delete(msg.url)) URL.revokeObjectURL(msg.url);
    reply({ ok: true });
  }
  return false;
});
