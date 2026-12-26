// A picture's own generation data: whether a file carries any (as Model Librarian Gallery and the usual tools read
// it), and writing it into one that carries none. A CivitAI original mostly comes with it; where CivitAI lists the
// data and the file has none (it was typed in on the site), it is written in the way A1111 writes it: a PNG's
// "parameters" text, a JPEG's EXIF UserComment. Pure functions over bytes (Uint8Array): no DOM and no chrome.* here.

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const starts = (b, sig, at = 0) => b.length >= at + sig.length && sig.every((x, i) => b[at + i] === x);
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const latin1 = (b) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return s; };

// what kind of file the bytes are: "png" | "jpeg" | "webp" | "gif" | "avif" | "mp4" | "webm" | null
export function kindOf(b) {
  if (starts(b, PNG)) return "png";
  if (starts(b, [0xff, 0xd8, 0xff])) return "jpeg";
  if (starts(b, ascii("RIFF")) && starts(b, ascii("WEBP"), 8)) return "webp";
  if (starts(b, ascii("GIF8"))) return "gif";
  if (starts(b, ascii("ftyp"), 4)) return /^(avif|avis)/.test(latin1(b.subarray(8, 12))) ? "avif" : "mp4";
  if (starts(b, [0x1a, 0x45, 0xdf, 0xa3])) return "webm";
  return null;
}
export const EXT = { png: ".png", jpeg: ".jpg", webp: ".webp", gif: ".gif", avif: ".avif", mp4: ".mp4", webm: ".webm" };
export const MIME = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif", mp4: "video/mp4", webm: "video/webm" };

// ---------------------------------------------------------------- reading
const u16 = (b, p, le) => (le ? b[p] | (b[p + 1] << 8) : (b[p] << 8) | b[p + 1]);
const u32 = (b, p, le) => (le ? (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) : ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3])) >>> 0;

// the keys a PNG's text is written under by the tools that make pictures (ComfyUI, A1111 and Forge, InvokeAI, Model Librarian)
const PNG_KEYS = new Set(["parameters", "prompt", "workflow", "recipe", "invokeai_metadata"]);
// A comment is anybody's ("Created with GIMP", "Screenshot"): it says what made the picture only when it reads like it,
// as A1111's settings or as JSON (NovelAI's PNG "Comment", others' EXIF comment)
const saysHow = (text) => /\bSteps: ?\d|Negative prompt:/.test(text) || /^\s*(\[\s*)?\{/.test(text);
const plainText = (b) => latin1(b).replace(/\0/g, "");  // (enough to tell what it is; UTF-16's empty halves left out)
// a PNG text piece's words, after its key: null for one that is packed
function pngText(type, data, end) {
  if (type === "tEXt") return plainText(data.subarray(end + 1));
  if (type !== "iTXt" || data[end + 1]) return null;
  let at = end + 3;  // (packed or not, how; then its language and the key in it, each closed by a 0)
  for (let i = 0; i < 2; i++) { const z = data.indexOf(0, at); if (z < 0) return ""; at = z + 1; }
  return plainText(data.subarray(at));
}

function* pngChunks(b) {
  for (let p = 8; p + 12 <= b.length;) {
    const n = u32(b, p), type = latin1(b.subarray(p + 4, p + 8));
    if (p + 12 + n > b.length) return;
    yield { type, at: p, data: b.subarray(p + 8, p + 8 + n) };
    if (type === "IEND") return;
    p += 12 + n;
  }
}

// EXIF (a TIFF): its comment (where A1111 writes a JPEG's or WebP's parameters), and whether it holds ComfyUI's "prompt:{…}"
function exifOf(t) {
  if (starts(t, ascii("Exif\0\0"))) t = t.subarray(6);
  if (t.length < 8 || !(starts(t, ascii("II")) || starts(t, ascii("MM")))) return { comfy: false, comment: "" };
  const le = t[0] === 0x49;
  const entries = (off) => {
    const out = [];
    if (off + 2 > t.length) return out;
    const n = Math.min(u16(t, off, le), 512);
    for (let i = 0; i < n; i++) {
      const p = off + 2 + 12 * i;
      if (p + 12 > t.length) break;
      const tag = u16(t, p, le), typ = u16(t, p + 2, le), count = u32(t, p + 4, le);
      const size = ({ 3: 2, 4: 4, 5: 8, 9: 4, 10: 8 }[typ] || 1) * count;
      const at = size <= 4 ? p + 8 : u32(t, p + 8, le);
      out.push({ tag, typ, value: t.subarray(at, Math.min(at + size, t.length)) });
    }
    return out;
  };
  let sub = 0, comfy = false;
  for (const e of entries(u32(t, 4, le))) {
    if (e.tag === 0x8769) sub = u32(e.value, 0, le);
    else if (e.typ === 2 && e.tag >= 0x0100 && e.tag <= 0x0110 && /^[A-Za-z_]\w*:\s*[{[]/.test(latin1(e.value.subarray(0, 64)))) comfy = true;
  }
  const said = sub ? entries(sub).find((e) => e.tag === 0x9286) : null;
  return { comfy, comment: said ? plainText(said.value).replace(/^(UNICODE|ASCII|JIS)/, "").trim() : "" };
}
const exifSays = (t) => { const x = exifOf(t); return x.comfy || saysHow(x.comment); };

function* jpegSegments(b) {
  for (let p = 2; p + 4 <= b.length && b[p] === 0xff;) {
    const m = b[p + 1];
    if (m === 0xd9 || m === 0xda) return;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
    const n = u16(b, p + 2);
    if (n < 2 || p + 2 + n > b.length) return;
    yield { marker: m, at: p, end: p + 2 + n, data: b.subarray(p + 4, p + 2 + n) };
    p += 2 + n;
  }
}

function* webpChunks(b) {
  for (let p = 12; p + 8 <= b.length;) {
    const n = u32(b, p + 4, true);
    yield { type: latin1(b.subarray(p, p + 4)), data: b.subarray(p + 8, Math.min(p + 8 + n, b.length)) };
    p += 8 + n + (n & 1);
  }
}

// Does the file say what made it? (Not whether what it says can be understood: a file that says something is left as it is.)
export function hasGenData(b) {
  const kind = kindOf(b);
  if (kind === "png") {
    for (const c of pngChunks(b)) {
      if (c.type === "tEXt" || c.type === "zTXt" || c.type === "iTXt") {
        const end = c.data.indexOf(0);
        if (end < 1 || c.data.length <= end + 1) continue;
        const key = latin1(c.data.subarray(0, end));
        if (PNG_KEYS.has(key)) return true;
        if (key === "Comment") { const said = pngText(c.type, c.data, end); if (said === null || saysHow(said)) return true; }  // (a packed one: left as it is)
      } else if (c.type === "eXIf" && exifSays(c.data)) return true;
    }
    return false;
  }
  if (kind === "jpeg") {
    for (const s of jpegSegments(b)) if (s.marker === 0xe1 && starts(s.data, ascii("Exif\0\0")) && exifSays(s.data)) return true;
    return false;
  }
  if (kind === "webp") {
    for (const c of webpChunks(b)) if (c.type === "EXIF" && exifSays(c.data)) return true;
    return false;
  }
  return false;
}

// ---------------------------------------------------------------- writing
let table = null;
export function crc32(bytes) {
  table ||= Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  let c = 0xffffffff;
  for (const x of bytes) c = table[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const be32 = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const be16 = (n) => [(n >>> 8) & 0xff, n & 0xff];
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

const LONGEST = 1 << 20;  // (a megabyte of text is no prompt)

// The same picture with the text in it as its generation data, or null when it can't be written into this file (not a
// PNG or JPEG, not a whole one, or too long for a JPEG's comment). The picture itself isn't touched: one piece is added.
export function withParameters(b, text) {
  text = String(text || "").replace(/\0/g, "");
  if (!text.trim() || text.length > LONGEST) return null;
  const kind = kindOf(b);
  if (kind === "png") {
    const first = pngChunks(b).next().value;
    if (!first || first.type !== "IHDR" || first.data.length !== 13) return null;
    // (tEXt is Latin-1; anything else goes in iTXt, as UTF-8: A1111 does the same)
    const plain = [...text].every((c) => c.charCodeAt(0) <= 0xff && c.length === 1);
    const type = ascii(plain ? "tEXt" : "iTXt");
    const data = plain ? [...ascii("parameters"), 0, ...ascii(text)] : [...ascii("parameters"), 0, 0, 0, 0, 0, ...new TextEncoder().encode(text)];
    const body = Uint8Array.from([...type, ...data]);
    const after = first.at + 12 + 13;
    return join(b.subarray(0, after), Uint8Array.from(be32(data.length)), body, Uint8Array.from(be32(crc32(body))), b.subarray(after));
  }
  if (kind === "jpeg") {
    // EXIF with one field, UserComment: "UNICODE" and the text as UTF-16, high byte first (what A1111 writes)
    const chars = new Uint8Array(8 + text.length * 2);
    chars.set(ascii("UNICODE\0"));
    for (let i = 0; i < text.length; i++) chars.set(be16(text.charCodeAt(i)), 8 + i * 2);
    const tiff = join(Uint8Array.from([
      ...ascii("MM"), 0, 42, ...be32(8),
      ...be16(1), ...be16(0x8769), ...be16(4), ...be32(1), ...be32(26), ...be32(0),          // IFD0: where the Exif fields are
      ...be16(1), ...be16(0x9286), ...be16(7), ...be32(chars.length), ...be32(44), ...be32(0), // Exif: UserComment
    ]), chars);
    const n = 2 + 6 + tiff.length;
    if (n > 0xffff) return null;
    let at = 2;  // after the picture's own leading pieces (JFIF, EXIF, XMP): a reader that stops at the first EXIF still finds its own
    for (const s of jpegSegments(b)) {
      if (s.marker !== 0xe0 && s.marker !== 0xe1) break;
      // (its own EXIF has a comment, which says nothing of how it was made: ours goes before it, as the first comment is the one read)
      if (s.marker === 0xe1 && starts(s.data, ascii("Exif\0\0")) && exifOf(s.data).comment) break;
      at = s.end;
    }
    return join(b.subarray(0, at), Uint8Array.from([0xff, 0xe1, ...be16(n), ...ascii("Exif\0\0")]), tiff, b.subarray(at));
  }
  return null;
}

// ---------------------------------------------------------------- CivitAI's generation data, as A1111's text
// item: an image as CivitAI's API gives it ({meta: {prompt, negativePrompt, steps, sampler, cfgScale, seed, Size,
// Model, "Model hash", hashes, resources, civitaiResources, …}}). "" when it lists nothing a picture could be made
// again from. The first line of settings starts with "Steps:", which is what readers find the settings by.
export function parametersText(item) {
  const outer = item && item.meta && typeof item.meta === "object" ? item.meta : {};
  const m = outer.meta && typeof outer.meta === "object" ? outer.meta : outer;
  const text = (v) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/\0/g, "").trim() : "");
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null);
  const word = (v) => (typeof v === "number" && Number.isFinite(v) ? String(v) : text(v).replace(/\s+/g, " ").slice(0, 200));
  const quoted = (v) => (/[,:"\n]/.test(v) ? JSON.stringify(v) : v);
  const prompt = text(m.prompt), negative = text(m.negativePrompt);
  const size = /^\d+x\d+$/.test(word(m.Size)) ? word(m.Size) : num(m.width) && num(m.height) ? `${num(m.width)}x${num(m.height)}` : "";
  const resources = (Array.isArray(m.resources) ? m.resources : []).filter((r) => r && typeof r === "object");
  const model = resources.find((r) => /^(model|checkpoint)$/i.test(String(r.type || ""))) || {};
  const set = [
    ["Steps", num(m.steps)], ["Sampler", word(m.sampler)], ["Schedule type", word(m["Schedule type"] || m.scheduler)], ["CFG scale", num(m.cfgScale)],
    ["Seed", num(m.seed)], ["Size", size], ["Model hash", word(m["Model hash"] || model.hash)], ["Model", word(m.Model || model.name)],
    ["Denoising strength", num(m["Denoising strength"] ?? m.denoise)], ["Clip skip", num(m.clipSkip ?? m["Clip skip"])],
  ].filter(([, v]) => v !== null && v !== "");
  const lines = [];
  if (set.length && set[0][0] === "Steps") {
    const parts = set.map(([k, v]) => `${k}: ${quoted(String(v))}`);
    const plain = (o) => o && typeof o === "object" && !Array.isArray(o);
    const hashes = plain(m.hashes) ? Object.fromEntries(Object.entries(m.hashes).filter(([k, v]) => typeof v === "string" && /^[0-9a-f]{6,64}$/i.test(v) && k.length <= 200).slice(0, 100)) : {};
    if (Object.keys(hashes).length) parts.push(`Hashes: ${JSON.stringify(hashes)}`);
    // (CivitAI's own numbers for the models used: what lets a reader find the very versions)
    const civ = (Array.isArray(m.civitaiResources) ? m.civitaiResources : []).filter(plain).slice(0, 100).map((r) => Object.fromEntries(
      [["type", word(r.type)], ["weight", num(r.weight)], ["modelVersionId", num(r.modelVersionId)], ["modelName", word(r.modelName)], ["modelVersionName", word(r.modelVersionName)]]
        .filter(([, v]) => v !== null && v !== ""))).filter((r) => r.modelVersionId);
    if (civ.length) parts.push(`Civitai resources: ${JSON.stringify(civ)}`);
    lines.push(parts.join(", "));
  }
  if (!prompt && !negative && !lines.length) return "";
  // (a text with neither "Steps:" nor "Negative prompt:" reads as a photo's comment, not as a prompt: the second is said, empty)
  return [prompt, negative || !lines.length ? `Negative prompt: ${negative}` : "", ...lines].filter(Boolean).join("\n");
}
