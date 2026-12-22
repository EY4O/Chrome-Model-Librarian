// CivitAI model pages and their versions and files, read through CivitAI's public API
// (not the page markup, so site redesigns don't break it). Host-aware like Prompto:
// civitai.com, civitai.green and civitai.red pages ask their own host, with civitai.com
// as the fallback. No DOM and no chrome.* here.

const HOST = /(^|\.)civitai\.(com|green|red)$/;

// Model types Model Librarian downloads (others, like workflows or wildcards, aren't model files).
export const MODEL_TYPES = ["Checkpoint", "LORA", "LoCon", "DoRA", "TextualInversion", "VAE", "Controlnet", "Upscaler", "MotionModule", "Hypernetwork"];
const SKIP_FILES = ["Training Data", "Archive"];

export async function fetchModel(host, modelId, fetchFn = fetch) {
  // (only a CivitAI host and a model's number go into the address asked)
  if (!HOST.test(String(host || "")) || !/^\d+$/.test(String(modelId ?? ""))) throw new Error("Not a CivitAI model");
  const get = async (h) => {
    const res = await fetchFn(`https://${h}/api/v1/models/${modelId}`, { credentials: "omit" });
    if (res.status === 404) throw Object.assign(new Error("CivitAI doesn't have this model (removed, or it needs a login)"), { status: 404 });
    if (!res.ok) throw new Error(`CivitAI answered ${res.status}`);
    return res.json();
  };
  try { return normalizeModel(await get(host)); } catch (e) {
    if (host === "civitai.com" || e.status === 404) throw e;
    return normalizeModel(await get("civitai.com")); // the API lives on civitai.com too
  }
}

// An image as CivitAI's public API gives it ({id, url, type, username, meta: its generation data, …}), or null when
// the API doesn't show it. Asked without cookies, with the image's number.
export async function fetchImage(host, imageId, fetchFn = fetch) {
  if (!HOST.test(String(host || "")) || !/^\d+$/.test(String(imageId ?? ""))) throw new Error("Not a CivitAI image");
  const get = async (h, more) => {
    const res = await fetchFn(`https://${h}/api/v1/images?imageId=${imageId}&withMeta=true${more}`, { credentials: "omit" });
    if (!res.ok) throw new Error(`CivitAI answered ${res.status}`);
    const d = await res.json();
    return ((d && Array.isArray(d.items) && d.items) || []).find((x) => x && String(x.id) === String(imageId)) || null;
  };
  const ask = async (h) => (await get(h, "")) || get(h, "&nsfw=X");  // (higher content levels only come back when asked for)
  if (host === "civitai.com") return ask(host);
  const own = await ask(host).catch(() => null);
  return own || ask("civitai.com"); // the API lives on civitai.com too
}

export function normalizeModel(m) {
  return {
    id: m.id, name: m.name || `Model ${m.id}`, type: m.type || "", creator: m.creator?.username || "",
    downloadable: MODEL_TYPES.includes(m.type),
    versions: (m.modelVersions || []).map((v) => ({
      id: v.id, name: v.name || String(v.id), baseModel: v.baseModel || "",
      earlyAccess: !!(v.earlyAccessEndsAt && Date.parse(v.earlyAccessEndsAt) > Date.now()) || v.availability === "EarlyAccess",
      access: accessNote(v),
      accessUntil: accessUntil(v),
      files: (v.files || []).filter((f) => !SKIP_FILES.includes(f.type)).map((f) => ({
        id: f.id, name: f.name || "", size: f.sizeKB ? Math.round(f.sizeKB * 1024) : null, primary: !!f.primary,
        type: f.type || "Model", label: fileLabel(f), metadata: { format: f.metadata?.format || null, fp: f.metadata?.fp || null },
      })).sort((a, b) => b.primary - a.primary),
    })),
  };
}

// When CivitAI wants more than an API key: paid (for a while, or for good) or early access. Same wording as Model Librarian.
export function accessNote(v, now = Date.now()) {
  const pa = v.paidAccess || null;
  const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  if (pa && pa.permanent) return "A paid model on CivitAI: the download needs a purchase there";
  if (pa && pa.endsAt && Date.parse(pa.endsAt) > now) return `Paid early access on CivitAI until ${day(pa.endsAt)}: until then the download needs a purchase there`;
  if (v.earlyAccessEndsAt && Date.parse(v.earlyAccessEndsAt) > now) return `Early access on CivitAI until ${day(v.earlyAccessEndsAt)}: until then the download may need a purchase there`;
  return null;
}

// When a paid-for-now or early-access version becomes free (ISO), or null.
export function accessUntil(v, now = Date.now()) {
  const pa = v.paidAccess || null;
  for (const iso of [pa && !pa.permanent ? pa.endsAt : null, v.earlyAccessEndsAt]) if (iso && Date.parse(iso) > now) return iso;
  return null;
}

// "SafeTensor · fp16 · pruned", plus "VAE" for a version's bundled VAE file.
export function fileLabel(f) {
  const md = f.metadata || {};
  const bits = [md.format === "SafeTensor" ? "safetensors" : md.format, md.fp, md.size];
  if (f.type && !["Model", "Pruned Model"].includes(f.type)) bits.unshift(f.type);
  else if (f.type === "Pruned Model" && md.size !== "pruned") bits.push("pruned");
  return bits.filter(Boolean).map(String).join(" · ") || "file";
}

export function fmtSize(b) {
  if (!b && b !== 0) return "";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b >= 100 || i === 0 ? Math.round(b) : b.toFixed(1)} ${u[i]}`;
}
