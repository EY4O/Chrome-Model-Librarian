import test from "node:test";
import assert from "node:assert/strict";
import { normalizeBase, isLoopback, originPattern, candidates, newer, api, detect, howToGet, said, ML_PAGE, MIN_ML } from "../lib/comfy.js";

const res = (status, body) => ({ status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });

test("addresses", () => {
  assert.equal(normalizeBase("127.0.0.1:8188/"), "http://127.0.0.1:8188");
  assert.equal(normalizeBase(" https://box.tailnet.ts.net:8188/some/page "), "https://box.tailnet.ts.net:8188");
  assert.equal(normalizeBase(""), "");
  assert.equal(isLoopback("http://localhost:8000"), true);
  assert.equal(isLoopback("http://100.64.0.2:8188"), false);
  assert.equal(originPattern("http://100.64.0.2:8188"), "http://100.64.0.2/*");
  assert.deepEqual(candidates(""), ["http://127.0.0.1:8188", "http://127.0.0.1:8000", "http://127.0.0.1:8189"]);
  assert.deepEqual(candidates("localhost:9000"), ["http://localhost:9000"]);
});

test("versions", () => {
  assert.equal(newer("1.11.0", "1.11.0"), true);
  assert.equal(newer("1.12.1", "1.11.0"), true);
  assert.equal(newer("1.10.9", "1.11.0"), false);
  assert.equal(newer("2.0", "1.11.0"), true);
});

test("api: JSON back, errors carry Model Librarian's message and the status", async () => {
  const ok = await api("http://127.0.0.1:8188", "/ext/hello", {}, async (url) => {
    assert.equal(url, "http://127.0.0.1:8188/sm-fetcher/ext/hello");
    return res(200, { app: "model-librarian" });
  });
  assert.equal(ok.app, "model-librarian");
  await assert.rejects(api("http://x", "/ext/download", { method: "POST", body: {} }, async () => res(404, { error: "CivitAI doesn't have that version" })),
    (e) => e.status === 404 && /doesn't have that version/.test(e.message));
  await assert.rejects(api("http://x", "/ext/hello", {}, async () => { throw new TypeError("Failed to fetch"); }), (e) => e.status === 0);
  // 403 with no ComfyUI tab to run it in (no chrome.* in Node): says what to do
  await assert.rejects(api("http://127.0.0.1:8188", "/ext/hello", {}, async () => res(403, "")), (e) => e.status === 403 && /--enable-cors-header/.test(e.message));
});

test("api: a 403 that says why (Model Librarian's own refusal) is shown in its words; one that doesn't is ComfyUI's", async () => {
  // (Model Librarian 1.30.7's own words for an address it doesn't know: all of it is shown, the remedy is at its end)
  const why = "Model Librarian doesn't know the address comfy.example.com:8211 for this ComfyUI, so it didn't answer. Open ComfyUI by its IP address (for example http://127.0.0.1:8188) "
    + "and add this name in Model Librarian's Settings, under Other addresses for this ComfyUI, or open ComfyUI over https. ComfyUI's log says how to add the name without the panel.";
  await assert.rejects(api("http://comfy.example.com:8211", "/ext/hello", {}, async () => res(403, { error: why })), (e) => e.status === 403 && e.message === why);
  const found = await detect("http://comfy.example.com:8211", async () => res(403, { error: why }));
  assert.deepEqual([found.ok, found.error], [false, why], "and the popup is told it");
  // no reason given, or not one to show: the line about ComfyUI's own check, as before
  for (const body of ["", "403: Forbidden", "<html><body>Forbidden</body></html>", "null", "[]", '"text"', { error: { deep: 1 } }, { error: "" }, { error: 7 }, { message: "no" }]) {
    await assert.rejects(api("http://127.0.0.1:8188", "/ext/hello", {}, async () => res(403, body)), (e) => e.status === 403 && /--enable-cors-header/.test(e.message), JSON.stringify(body));
  }
  // it comes from another program: one line of plain text, not a page of it
  assert.equal(said(JSON.stringify({ error: "  two\r\n\tlines\u0000 and\u2028 a \u009b[31mcode  " })), "two lines and a [31mcode");
  assert.equal(said(JSON.stringify({ error: "x".repeat(5000) })).length, 500);
  assert.equal(said("not JSON"), "");
  await assert.rejects(api("http://x", "/ext/download", { method: "POST", body: {} }, async () => res(409, { error: `no${"\n".repeat(3)}thanks` })), (e) => e.status === 409 && e.message === "no thanks");
  await assert.rejects(api("http://x", "/ext/download", { method: "POST", body: {} }, async () => res(500, { error: ["a"] })), (e) => e.status === 500 && e.message === "ComfyUI answered 500");
});

test("api: every POST carries JSON, also one with nothing to say (Cancel, Retry)", async () => {
  const sent = [];
  const keep = async (url, o) => { sent.push([o.method, o.headers["Content-Type"] || null, o.body ?? null]); return res(200, { ok: true }); };
  await api("http://x", "/jobs/j1/cancel", { method: "POST" }, keep);
  await api("http://x", "/ext/download", { method: "POST", body: { version_id: 1 } }, keep);
  await api("http://x", "/ext/hello", {}, keep);
  assert.deepEqual(sent, [["POST", "application/json", "{}"], ["POST", "application/json", '{"version_id":1}'], ["GET", null, null]]);
});

test("detect: the first port with Model Librarian, or why not", async () => {
  const up = { "http://127.0.0.1:8000": res(200, { app: "model-librarian", version: "1.20.0", civitai_key: true, free_bytes: 5 }) };
  let r = await detect("", async (url) => up[new URL(url).origin] || Promise.reject(new TypeError("refused")));
  assert.deepEqual(r, { ok: true, base: "http://127.0.0.1:8000", version: "1.20.0", civitaiKey: true, freeBytes: 5, system: null });
  r = await detect("", async (url) => (url.startsWith("http://127.0.0.1:8188") ? res(404, "Not Found") : Promise.reject(new TypeError("refused"))));
  assert.equal(r.ok, false);
  assert.match(r.error, /without Model Librarian/);
  assert.equal(r.need, "get");  // (not installed, or too old to say its version: where to get it is said)
  r = await detect("", async () => res(200, { app: "model-librarian", version: "1.9.0" }));
  assert.equal(r.ok, false);
  assert.match(r.error, new RegExp(`update it to ${MIN_ML.replace(/\./g, "\\.")}`));
  assert.equal(r.need, "update");
  r = await detect("http://127.0.0.1:9999", async () => { throw new TypeError("refused"); });
  assert.equal(r.error, "ComfyUI isn't running at http://127.0.0.1:9999");
  assert.equal(r.need, undefined);  // (nothing to get: ComfyUI itself isn't there)
  // an old Model Librarian on one port doesn't hide a newer one on another (two ComfyUIs, one kept up to date)
  const two = { "http://127.0.0.1:8188": res(200, { app: "model-librarian", version: "1.9.0" }), "http://127.0.0.1:8000": res(200, { app: "model-librarian", version: "1.20.0" }) };
  r = await detect("", async (url) => two[new URL(url).origin] || Promise.reject(new TypeError("refused")));
  assert.equal(r.ok, true);
  assert.equal(r.base, "http://127.0.0.1:8000");
  // and with only the old one and a ComfyUI without it: the old one is what's said (it is the one to update)
  r = await detect("", async (url) => (url.startsWith("http://127.0.0.1:8188") ? res(404, "Not Found") : url.startsWith("http://127.0.0.1:8000") ? res(200, { app: "model-librarian", version: "1.9.0" }) : Promise.reject(new TypeError("refused"))));
  assert.match(r.error, /Model Librarian 1\.9\.0 is too old/);
  assert.equal(r.base, "http://127.0.0.1:8000");
});

test("howToGet: where Model Librarian comes from, only when that is what's missing", () => {
  assert.match(howToGet("get"), /open Manager.*install it.*restart ComfyUI/);
  assert.match(howToGet("update"), /open Manager.*update it.*restart ComfyUI/);
  assert.equal(howToGet(undefined), "");
  assert.equal(howToGet("something else"), "");
  assert.match(ML_PAGE, /^https:\/\/github\.com\/[^/]+\/ComfyUI-Model-Librarian$/);
});
