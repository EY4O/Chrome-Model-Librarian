// A Pixiv animation ("ugoira") as one file Model Librarian Gallery takes. Pixiv gives an animation as a zip of its
// frames (JPEGs) and how long each is shown; the Gallery takes no zip, so the frames are put together as an animated
// WebP: every frame at its own duration, looping, as Pixiv plays it. Pure functions over bytes (Uint8Array): reading
// the zip, and putting frames that are each a WebP already into one animated WebP. No DOM and no chrome.* here
// (decoding a frame and making it a WebP is the browser's work: offscreen.js).

const u16 = (b, p) => b[p] | (b[p + 1] << 8);
const u32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
const le24 = (n) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff];
const le32 = (n) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const tag = (b, p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
const join = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

export const MOST_FRAMES = 1000;

// The files in a zip, in the order its directory lists them: [{name, method (0: as it is, 8: deflated), data (as
// stored in the zip), size (unpacked)}]. Throws when it isn't a zip that can be read (cut short, encrypted, too many
// files, a kind of zip this doesn't read).
export function zipEntries(b) {
  let end = -1;
  for (let p = b.length - 22; p >= 0 && p >= b.length - 22 - 0xffff; p--) if (u32(b, p) === 0x06054b50) { end = p; break; }
  if (end < 0) throw new Error("Not a zip");
  const count = u16(b, end + 10);
  let p = u32(b, end + 16);
  if (count > MOST_FRAMES) throw new Error("Too many frames");
  const out = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) throw new Error("The zip is cut short");
    const flags = u16(b, p + 8), method = u16(b, p + 10), packed = u32(b, p + 20), size = u32(b, p + 24);
    const nameLen = u16(b, p + 28), extraLen = u16(b, p + 30), noteLen = u16(b, p + 32), local = u32(b, p + 42);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + noteLen;
    if (flags & 1) throw new Error("The zip is encrypted");
    if (method !== 0 && method !== 8) throw new Error("A kind of zip this can't read");
    if (packed === 0xffffffff || local === 0xffffffff) throw new Error("A kind of zip this can't read");
    if (local + 30 > b.length || u32(b, local) !== 0x04034b50) throw new Error("The zip is cut short");
    const at = local + 30 + u16(b, local + 26) + u16(b, local + 28);
    if (at + packed > b.length) throw new Error("The zip is cut short");
    if (!name.endsWith("/")) out.push({ name, method, data: b.subarray(at, at + packed), size });
  }
  return out;
}

// The picture of one WebP file, as the pieces an animation's frame is made of: {data (its ALPH, if any, and its VP8 or
// VP8L piece, as they are), alpha}. null: not a WebP with one picture in it.
export function webpFrame(b) {
  if (b.length < 20 || tag(b, 0) !== "RIFF" || tag(b, 8) !== "WEBP") return null;
  const parts = [];
  let alpha = false, picture = false;
  for (let p = 12; p + 8 <= b.length;) {
    const t = tag(b, p), n = u32(b, p + 4), next = p + 8 + n + (n & 1);
    if (p + 8 + n > b.length) return null;
    if (t === "ANIM" || t === "ANMF") return null;  // (an animation already)
    if (t === "ALPH" && !picture) { parts.push(b.subarray(p, Math.min(next, b.length))); alpha = true; }
    if ((t === "VP8 " || t === "VP8L") && !picture) {
      parts.push(b.subarray(p, Math.min(next, b.length)));
      if (n & 1 && next > b.length) parts.push(Uint8Array.of(0));  // (a last piece of odd length, with its filling byte left off)
      picture = true;
      if (t === "VP8L" && n >= 5 && (b[p + 8 + 4] & 0x10)) alpha = true;  // (a lossless picture says in its own header whether it has alpha)
    }
    p = next;
  }
  return picture ? { data: parts.length === 1 ? parts[0] : join(parts), alpha } : null;
}

// One animated WebP from frames that are each a WebP of the same size: frames [{webp: bytes, delay: ms}], the size of
// them all. Each is shown for its own time, and the whole plays again and again. Given as the file's pieces in order
// (for a Blob): a long animation is hundreds of MB, and joining them would copy all of it twice. Throws when a frame isn't a WebP
// picture, or there is nothing to put together.
export function animatedWebp(frames, width, height) {
  if (!Array.isArray(frames) || !frames.length) throw new Error("No frames");
  if (!(width >= 1 && width <= 16384 && height >= 1 && height <= 16384)) throw new Error("Not a size a WebP can have");
  let alpha = false;
  const pieces = frames.flatMap((f) => {
    const one = webpFrame(f.webp);
    if (!one) throw new Error("A frame isn't a WebP picture");
    alpha = alpha || one.alpha;
    const ms = Math.max(1, Math.min(0xffffff, Math.round(Number(f.delay) || 100)));
    // where it sits (0, 0), its size, how long it is shown, then: drawn over what was there without blending, and left there
    const head = Uint8Array.from([...le24(0), ...le24(0), ...le24(width - 1), ...le24(height - 1), ...le24(ms), 0x02]);
    return [Uint8Array.from([...ascii("ANMF"), ...le32(head.length + one.data.length)]), head, one.data];
  });
  const vp8x = Uint8Array.from([...ascii("VP8X"), ...le32(10), 0x02 | (alpha ? 0x10 : 0), 0, 0, 0, ...le24(width - 1), ...le24(height - 1)]);
  const anim = Uint8Array.from([...ascii("ANIM"), ...le32(6), 0, 0, 0, 0, 0, 0]);  // (no background colour; 0: plays for ever)
  const body = [Uint8Array.from(ascii("WEBP")), vp8x, anim, ...pieces];
  return [Uint8Array.from([...ascii("RIFF"), ...le32(body.reduce((n, p) => n + p.length, 0))]), ...body];
}

// How long each frame is shown, as Pixiv says it ([{file, delay}]), for the zip's files in their order: by the file's
// name where Pixiv names it, else by its place; a tenth of a second where nothing is said.
export function frameDelays(entries, frames) {
  const said = new Map((Array.isArray(frames) ? frames : []).filter((f) => f && typeof f.file === "string").map((f) => [f.file, Number(f.delay)]));
  return entries.map((e, i) => {
    const d = said.has(e.name) ? said.get(e.name) : Number(((Array.isArray(frames) ? frames : [])[i] || {}).delay);
    return Number.isFinite(d) && d > 0 ? Math.min(Math.round(d), 60000) : 100;
  });
}
