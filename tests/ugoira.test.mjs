// lib/ugoira.js: a Pixiv animation (a zip of its frames) put together as one animated WebP.
import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { animatedWebp, frameDelays, webpFrame, zipEntries } from "../lib/ugoira.js";
import { kindOf } from "../lib/embed.js";

// 4x2 WebPs, and three JPEG frames in a zip, as they are and deflated (made with Pillow and Python's zipfile)
const FILE = {
  LOSSY_A: "UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoEAAIAAoBCJaACdLoAA5gA/u7/n9CjZRMU//qDP/LQ/9Wh+twAAA==",
  LOSSY_B: "UklGRjYAAABXRUJQVlA4ICoAAADQAQCdASoEAAIAAoBCJaACdLoB+AADsACb/8pV4LG7mf/n5nduL+cwAAA=",
  LOSSLESS: "UklGRh4AAABXRUJQVlA4TBEAAAAvA0AAAAdQj3oUuf+BiOh/AAA=",
  ALPHA: "UklGRloAAABXRUJQVlA4WAoAAAAQAAAAAwAAAQAAQUxQSAkAAAAAgICAgICAgIAAVlA4ICoAAABwAQCdASoEAAIAAoBCJaACdAF1AAD+82mX/q0P/+Wh//y0P2FL3LRQCAA=",
  ALPHA_LOSSLESS: "UklGRh4AAABXRUJQVlA4TBEAAAAvA0AAEAdQj3oUuYCBiOh/AAA=",
  ZIP_STORED: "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",
  ZIP_DEFLATED: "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",
};
const file = (k) => Uint8Array.from(Buffer.from(FILE[k], "base64"));
const u32 = (b, p) => Buffer.from(b).readUInt32LE(p);
const u24 = (b, p) => b[p] | (b[p + 1] << 8) | (b[p + 2] << 16);
const tag = (b, p) => Buffer.from(b.subarray(p, p + 4)).toString("latin1");
function chunks(b, from = 12, to = b.length) {  // a RIFF's pieces, each checked to end where the next begins
  const out = [];
  let p = from;
  for (; p < to;) { const n = u32(b, p + 4); out.push({ type: tag(b, p), data: b.subarray(p + 8, p + 8 + n) }); p += 8 + n + (n & 1); }
  assert.equal(p, to, "the pieces fill the file exactly");
  return out;
}

test("the frames of a zip, as they are and deflated", () => {
  const stored = zipEntries(file("ZIP_STORED")), packed = zipEntries(file("ZIP_DEFLATED"));
  for (const list of [stored, packed]) assert.deepEqual(list.map((e) => e.name), ["000000.jpg", "000001.jpg", "000002.jpg"]);
  assert.deepEqual([...new Set(stored.map((e) => e.method)), ...new Set(packed.map((e) => e.method))], [0, 8]);
  stored.forEach((e, i) => {
    assert.equal(kindOf(e.data), "jpeg");
    assert.equal(e.data.length, e.size);
    assert.deepEqual(inflateRawSync(packed[i].data), Buffer.from(e.data), "the same frame either way");
  });
});

test("what isn't a zip that can be read says so, and nothing is read past its end", () => {
  const zip = file("ZIP_STORED");
  for (const [b, why] of [[new Uint8Array(0), /Not a zip/], [file("LOSSY_A"), /Not a zip/], [zip.subarray(0, zip.length - 30), /Not a zip/], [zip.subarray(700), /cut short/]]) assert.throws(() => zipEntries(b), why);
  const at = (sig) => Buffer.from(zip).indexOf(Buffer.from(sig));
  const dir = at([0x50, 0x4b, 1, 2]), end = at([0x50, 0x4b, 5, 6]);
  const changed = (p, ...bytes) => { const b = zip.slice(); b.set(bytes, p); return b; };
  assert.throws(() => zipEntries(changed(dir + 8, 1)), /encrypted/);
  assert.throws(() => zipEntries(changed(dir + 10, 12)), /can't read/);
  assert.throws(() => zipEntries(changed(dir + 20, 0xff, 0xff, 0xff, 0x7f)), /cut short/, "a frame said to be longer than the file");
  assert.throws(() => zipEntries(changed(dir + 42, 0xff, 0xff, 0xff, 0x7f)), /cut short/, "a frame said to be past its end");
  assert.throws(() => zipEntries(changed(end + 10, 0xff, 0xff)), /Too many/);
});

test("how long each frame is shown: by its name, else by its place, else a tenth of a second", () => {
  const files = [{ name: "000000.jpg" }, { name: "000001.jpg" }, { name: "000002.jpg" }];
  assert.deepEqual(frameDelays(files, [{ file: "000001.jpg", delay: 90 }, { file: "000000.jpg", delay: 60 }, { file: "000002.jpg", delay: 1000 }]), [60, 90, 1000]);
  assert.deepEqual(frameDelays(files, [{ delay: 40 }, { delay: 50 }]), [40, 50, 100]);
  assert.deepEqual(frameDelays(files, [{ file: "000000.jpg", delay: -1 }, { file: "000001.jpg", delay: "x" }, { file: "000002.jpg", delay: 1e9 }]), [100, 100, 60000]);
  for (const none of [null, undefined, "x", [null, 7]]) assert.deepEqual(frameDelays(files, none), [100, 100, 100]);
});

const whole = (pieces) => new Uint8Array(Buffer.concat(pieces));  // (as a Blob puts them together)
test("one animated WebP: every frame's own picture, unchanged, for its own time, playing for ever", () => {
  const frames = [{ webp: file("LOSSY_A"), delay: 80 }, { webp: file("LOSSY_B"), delay: 120 }, { webp: file("LOSSLESS"), delay: 1000 }];
  const out = whole(animatedWebp(frames, 4, 2));
  assert.equal(kindOf(out), "webp");
  assert.equal(u32(out, 4), out.length - 8, "its length");
  const [head, anim, ...pieces] = chunks(out);
  assert.deepEqual([head.type, head.data.length, head.data[0], u24(head.data, 4), u24(head.data, 7)], ["VP8X", 10, 0x02, 3, 1], "an animation, 4x2, without alpha");
  assert.deepEqual([anim.type, ...anim.data], ["ANIM", 0, 0, 0, 0, 0, 0], "plays for ever");
  assert.deepEqual(pieces.map((c) => [c.type, u24(c.data, 0), u24(c.data, 3), u24(c.data, 6), u24(c.data, 9), u24(c.data, 12), c.data[15]]),
    [80, 120, 1000].map((ms) => ["ANMF", 0, 0, 3, 1, ms, 2]));
  pieces.forEach((c, i) => assert.deepEqual(Buffer.from(c.data.subarray(16)), Buffer.from(frames[i].webp.subarray(12)), "the frame's own picture, as it was"));
  // frames with alpha: the file says so, and the alpha goes along
  const seen = whole(animatedWebp([{ webp: file("ALPHA"), delay: 50 }], 4, 2));
  assert.equal(chunks(seen)[0].data[0], 0x12);
  assert.deepEqual(chunks(chunks(seen)[2].data, 16).map((c) => c.type), ["ALPH", "VP8 "]);
  assert.equal(webpFrame(file("ALPHA_LOSSLESS")).alpha, true);
});

test("what can't be put together says so", () => {
  const ok = { webp: file("LOSSY_A"), delay: 80 };
  assert.throws(() => animatedWebp([], 4, 2), /No frames/);
  assert.throws(() => animatedWebp([ok], 0, 2), /size/);
  assert.throws(() => animatedWebp([ok], 4, 20000), /size/);
  assert.throws(() => animatedWebp([ok, { webp: zipEntries(file("ZIP_STORED"))[0].data }], 4, 2), /isn't a WebP/);
  assert.equal(webpFrame(whole(animatedWebp([ok], 4, 2))), null, "an animation isn't a frame");
  assert.equal(webpFrame(file("LOSSY_A").subarray(0, 30)), null, "a WebP cut short");
});
