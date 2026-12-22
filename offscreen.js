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

// the zip's frames, each drawn and made a WebP, then put together: every frame for the time Pixiv shows it
const BIGGEST_ZIP = 300 * 1024 * 1024, BIGGEST_FRAME = 60 * 1024 * 1024;
async function animation(zip, said) {
  const files = zipEntries(zip).filter((f) => /\.(jpe?g|png|webp|gif)$/i.test(f.name));
  if (!files.length) throw new Error("There are no frames in it");
  const delays = frameDelays(files, said), frames = [];
  let canvas = null, ctx = null;
  for (const [i, f] of files.entries()) {
    if (f.size > BIGGEST_FRAME) throw new Error("A frame is too big");
    const packed = new Blob([f.data]);
    const picture = f.method === 8 ? await new Response(packed.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob() : packed;
    const bmp = await createImageBitmap(picture);
    if (!canvas) { canvas = new OffscreenCanvas(bmp.width, bmp.height); ctx = canvas.getContext("2d"); }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const webp = await canvas.convertToBlob({ type: "image/webp", quality: 0.92 });
    frames.push({ webp: new Uint8Array(await webp.arrayBuffer()), delay: delays[i] });
  }
  return new Blob([animatedWebp(frames, canvas.width, canvas.height)], { type: "image/webp" });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // (only the extension's own service worker: its content scripts, inside web pages, share its id)
  if (sender.id !== chrome.runtime.id || sender.tab || !msg || msg.target !== "offscreen") return false;
  if (msg.type === "hold") {
    fetch(msg.url, { credentials: "omit" }).then(async (r) => {
      if (!r.ok) throw new Error(`The site said ${r.status}`);
      if (msg.frames) {
        if (Number(r.headers.get("content-length")) > BIGGEST_ZIP) throw new Error("It's too big");
        return reply({ url: keep(await animation(new Uint8Array(await r.arrayBuffer()), msg.frames)), ext: ".webp" });
      }
      if (!msg.read) return reply({ url: keep(await r.blob()) });
      const type = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      const stop = () => { try { r.body?.cancel().catch(() => {}); } catch {} };
      if (type.startsWith("video/")) { stop(); return reply({ video: type }); }  // (not read: it may be very big)
      if (Number(r.headers.get("content-length")) > BIGGEST) { stop(); throw new Error("It's too big"); }
      const bytes = new Uint8Array(await r.arrayBuffer());
      const kind = kindOf(bytes);
      if (kind === "mp4" || kind === "webm") return reply({ video: MIME[kind] });
      if (!PICTURES.includes(kind) || bytes.length > BIGGEST) throw new Error(PICTURES.includes(kind) ? "It's too big" : "The site gave no picture");
      const had = hasGenData(bytes);
      const out = !had && msg.parameters ? withParameters(bytes, String(msg.parameters)) : null;
      reply({ url: keep(new Blob([out || bytes], { type: MIME[kind] })), ext: EXT[kind], had, wrote: !!out });
    }).catch((e) => reply({ error: e.message }));
    return true;
  }
  if (msg.type === "release") {
    if (held.delete(msg.url)) URL.revokeObjectURL(msg.url);
    reply({ ok: true });
  }
  return false;
});
