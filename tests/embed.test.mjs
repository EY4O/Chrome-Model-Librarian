// lib/embed.js: does a picture say what made it, and writing CivitAI's generation data into one that doesn't.
import test from "node:test";
import assert from "node:assert/strict";
import { kindOf, hasGenData, withParameters, parametersText, crc32, EXT, MIME } from "../lib/embed.js";

// 2x2 pictures (made with Pillow): plain ones, ones that say what made them (A1111's text in a PNG's "parameters" and
// in a JPEG's or WebP's EXIF comment, ComfyUI's "prompt:{…}" in EXIF), and ones with other data only
const PIC = {
  JPEG: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwB1FFFcB2n/2Q==",
  JPEG_A1111: "/9j/4AAQSkZJRgABAQAAAQABAAD/4QD6RXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAAZKGAAEAAADGAAAALAAAAABVTklDT0RFAABhACAAbABhAG4AdABlAHIAbgAKAE4AZQBnAGEAdABpAHYAZQAgAHAAcgBvAG0AcAB0ADoAIABiAGwAdQByAHIAeQAKAFMAdABlAHAAcwA6ACAAMgAwACwAIABTAGEAbQBwAGwAZQByADoAIABFAHUAbABlAHIAIABhACwAIABDAEYARwAgAHMAYwBhAGwAZQA6ACAANwAsACAAUwBlAGUAZAA6ACAANQAsACAAUwBpAHoAZQA6ACAAMgB4ADL/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwB1FFFcB2n/2Q==",
  JPEG_CAMERA: "/9j/4AAQSkZJRgABAQAAAQABAAD/4QBARXhpZgAATU0AKgAAAAgAAgEPAAIAAAAKAAAAJgEQAAIAAAAIAAAAMAAAAABDYW1lcmEgQ28ATW9kZWwgWAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwB1FFFcB2n/2Q==",
  JPEG_COMFY: "/9j/4AAQSkZJRgABAQAAAQABAAD/4QBMRXhpZgAATU0AKgAAAAgAAQEQAAIAAAApAAAAGgAAAABwcm9tcHQ6eyIxIjogeyJjbGFzc190eXBlIjogIktTYW1wbGVyIn19AAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwB1FFFcB2n/2Q==",
  PNG: "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGM8UaHBwMDAxAAGABGqAWwlOJ85AAAAAElFTkSuQmCC",
  PNG_A1111: "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAanRFWHRwYXJhbWV0ZXJzAGEgbGFudGVybgpOZWdhdGl2ZSBwcm9tcHQ6IGJsdXJyeQpTdGVwczogMjAsIFNhbXBsZXI6IEV1bGVyIGEsIENGRyBzY2FsZTogNywgU2VlZDogNSwgU2l6ZTogMngyN+NnqQAAABJJREFUeJxjPFGhwcDAwMQABgARqgFsJTifOQAAAABJRU5ErkJggg==",
  PNG_OTHER: "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFHRFWHRTb2Z0d2FyZQBTb21lIEVkaXRvcj8wEOUAAAASSURBVHicYzxRocHAwMDEAAYAEaoBbCU4nzkAAAAASUVORK5CYII=",
  WEBP: "UklGRh4AAABXRUJQVlA4TBEAAAAvAUAAAAdQvCIXpf+BiOh/AAA=",
  WEBP_A1111: "UklGRioBAABXRUJQVlA4WAoAAAAIAAAAAQAAAQAAVlA4TBEAAAAvAUAAAAdQvCIXpf+BiOh/AABFWElG8gAAAE1NACoAAAAIAAGHaQAEAAAAAQAAABoAAAAAAAGShgABAAAAxgAAACwAAAAAVU5JQ09ERQAAYQAgAGwAYQBuAHQAZQByAG4ACgBOAGUAZwBhAHQAaQB2AGUAIABwAHIAbwBtAHAAdAA6ACAAYgBsAHUAcgByAHkACgBTAHQAZQBwAHMAOgAgADIAMAAsACAAUwBhAG0AcABsAGUAcgA6ACAARQB1AGwAZQByACAAYQAsACAAQwBGAEcAIABzAGMAYQBsAGUAOgAgADcALAAgAFMAZQBlAGQAOgAgADUALAAgAFMAaQB6AGUAOgAgADIAeAAy",
  GIF: "R0lGODdhAgACAIEAAMh4KAAAAAAAAAAAACwAAAAAAgACAAAIBgABCAQQEAA7",
};
const pic = (k) => Uint8Array.from(Buffer.from(PIC[k], "base64"));
const TEXT = "a lantern\nNegative prompt: blurry\nSteps: 20, Sampler: Euler a, CFG scale: 7, Seed: 5, Size: 2x2";
const latin1 = (b) => Buffer.from(b).toString("latin1");
const find = (hay, needle, from = 0) => Buffer.from(hay).indexOf(Buffer.from(needle), from);
const without = (b, at, n) => Buffer.concat([Buffer.from(b.subarray(0, at)), Buffer.from(b.subarray(at + n))]);

test("what kind of file it is, from its first bytes", () => {
  assert.deepEqual(["JPEG", "PNG", "WEBP", "GIF"].map((k) => kindOf(pic(k))), ["jpeg", "png", "webp", "gif"]);
  const box = (brand) => Uint8Array.from([0, 0, 0, 24, ...Buffer.from(`ftyp${brand}`, "latin1"), 0, 0, 0, 0]);
  assert.deepEqual([kindOf(box("mp42")), kindOf(box("isom")), kindOf(box("avif")), kindOf(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1]))], ["mp4", "mp4", "avif", "webm"]);
  for (const junk of [new Uint8Array(0), Uint8Array.from([1, 2, 3]), Uint8Array.from(Buffer.from("<html>RIFF....WEBP")), Uint8Array.from(Buffer.from("RIFF1234WAVE"))]) assert.equal(kindOf(junk), null);
  assert.deepEqual([EXT.jpeg, EXT.png, MIME.jpeg, MIME.webm], [".jpg", ".png", "image/jpeg", "video/webm"]);
});

test("does the file say what made it", () => {
  const says = Object.fromEntries(Object.keys(PIC).map((k) => [k, hasGenData(pic(k))]));
  assert.deepEqual(says, { JPEG: false, JPEG_A1111: true, JPEG_CAMERA: false, JPEG_COMFY: true, PNG: false, PNG_A1111: true, PNG_OTHER: false, WEBP: false, WEBP_A1111: true, GIF: false });
  // a file cut short, or not a picture: nothing to find, and nothing breaks
  for (const k of Object.keys(PIC)) for (const n of [0, 3, 11, 20, 40]) assert.equal(typeof hasGenData(pic(k).subarray(0, n)), "boolean");
  assert.equal(hasGenData(Uint8Array.from(Buffer.from("not a picture"))), false);
});

test("a comment that says nothing of how the picture was made isn't generation data", () => {
  // a PNG with one text piece, right after its header
  const png = (type, data) => {
    const src = pic("PNG"), body = Buffer.concat([Buffer.from(type), Buffer.from(data)]), n = Buffer.alloc(4), sum = Buffer.alloc(4);
    n.writeUInt32BE(body.length - 4); sum.writeUInt32BE(crc32(body));
    return Uint8Array.from(Buffer.concat([src.subarray(0, 33), n, body, sum, src.subarray(33)]));
  };
  const says = (type, data) => hasGenData(png(type, data));
  assert.equal(says("tEXt", "Comment\0Created with GIMP"), false);
  assert.equal(says("tEXt", "Comment\0[Untitled]"), false);
  assert.equal(says("iTXt", "Comment\0\0\0en\0\0Three steps: 1, 2, 3"), false);
  assert.equal(says("tEXt", 'Comment\0{"prompt": "a lantern", "steps": 28}'), true, "NovelAI's");
  assert.equal(says("iTXt", 'Comment\0\0\0\0\0{"prompt": "提灯"}'), true, "and as UTF-8");
  assert.equal(says("tEXt", "Comment\0a lantern\nSteps: 20, Sampler: Euler"), true);
  assert.equal(says("tEXt", "parameters\0anything"), true);
  // a JPEG with such a comment is given CivitAI's text before it: the first comment is the one a reader takes
  const own = withParameters(pic("JPEG"), "Shot at dusk"), out = withParameters(own, TEXT);
  assert.equal(hasGenData(own), false);
  assert.equal(hasGenData(out), true);
  const wide = (t) => Buffer.from(t, "utf16le").swap16().toString("latin1");
  assert.ok(find(out, wide(TEXT.slice(0, 10))) > 0 && find(out, wide(TEXT.slice(0, 10))) < find(out, wide("Shot at dusk")));
});

test("a PNG is given the text as its parameters, right after its header, and is otherwise the same file", () => {
  const src = pic("PNG"), out = withParameters(src, TEXT);
  assert.equal(kindOf(out), "png");
  assert.equal(hasGenData(out), true);
  const at = 8 + 12 + 13;  // (the signature, then IHDR)
  const chunk = out.subarray(at, at + 12 + 11 + TEXT.length);
  assert.equal(latin1(chunk.subarray(4, 8)), "tEXt");
  assert.equal(latin1(chunk.subarray(8, 8 + 11 + TEXT.length)), `parameters\0${TEXT}`);
  assert.equal(chunk.subarray(0, 4).reduce((n, x) => n * 256 + x, 0), 11 + TEXT.length, "its length");
  assert.equal(chunk.subarray(-4).reduce((n, x) => n * 256 + x, 0), crc32(chunk.subarray(4, -4)), "its checksum");
  assert.deepEqual(without(out, at, chunk.length), Buffer.from(src), "nothing else is changed");
  assert.equal(crc32(Buffer.from("IEND")), 0xae426082, "(the checksum every PNG ends with)");
  // text outside Latin-1 goes in as UTF-8 (iTXt), as A1111 writes it
  const wide = "桜の木, 夜 — “lantern”\nSteps: 4";
  const out2 = withParameters(src, wide);
  const body = Buffer.from(out2.subarray(at + 8));
  assert.equal(latin1(out2.subarray(at + 4, at + 8)), "iTXt");
  assert.equal(body.subarray(0, 15).toString("latin1"), "parameters\0\0\0\0\0");
  assert.equal(body.subarray(15, 15 + Buffer.byteLength(wide)).toString("utf8"), wide);
  assert.equal(hasGenData(out2), true);
  assert.equal(withParameters(src, "x".repeat(200000)).length, src.length + 12 + 11 + 200000, "a long text fits a PNG");
});

test("a JPEG is given the text as its EXIF comment, after its own leading pieces, and is otherwise the same file", () => {
  const src = pic("JPEG"), out = withParameters(src, TEXT);
  assert.equal(kindOf(out), "jpeg");
  assert.equal(hasGenData(out), true);
  const at = find(out, "Exif\0\0") - 4;
  assert.deepEqual([out[at], out[at + 1]], [0xff, 0xe1]);
  const n = out[at + 2] * 256 + out[at + 3];
  const mark = find(out, "UNICODE\0", at);
  assert.equal(Buffer.from(out.subarray(mark + 8, at + 2 + n)).swap16().toString("utf16le"), TEXT, "UTF-16, high byte first, to the piece's end");
  assert.deepEqual(without(out, at, n + 2), Buffer.from(src), "nothing else is changed");
  assert.equal(latin1(src.subarray(6, 10)), "JFIF");
  assert.equal(at, 2 + 2 + src[4] * 256 + src[5], "after the JFIF piece every reader expects first");
  // one with EXIF of its own that says nothing of how it was made: its own EXIF stays the first
  const cam = pic("JPEG_CAMERA"), out2 = withParameters(cam, TEXT);
  assert.equal(hasGenData(cam), false);
  assert.equal(hasGenData(out2), true);
  const own = find(out2, "Exif\0\0"), ours = find(out2, "Exif\0\0", own + 1);
  assert.ok(own > 0 && ours > own && find(out2, "Camera Co") > own && find(out2, "Camera Co") < ours && find(out2, "UNICODE\0") > ours);
  // a comment has room for some 32,000 characters: a longer text isn't cut, it isn't written
  assert.equal(withParameters(src, "x".repeat(40000)), null);
  assert.ok(withParameters(src, "x".repeat(30000)));
});

test("nothing is written into what it can't be written into", () => {
  for (const k of ["WEBP", "GIF"]) assert.equal(withParameters(pic(k), TEXT), null, k);
  for (const text of ["", "   ", null, undefined, "x".repeat((1 << 20) + 1)]) assert.equal(withParameters(pic("PNG"), text), null);
  assert.equal(withParameters(Uint8Array.from(Buffer.from("not a picture")), TEXT), null);
  assert.equal(withParameters(pic("PNG").subarray(0, 20), TEXT), null, "a PNG cut short");
  assert.equal(latin1(withParameters(pic("PNG"), "a\0b")).includes("parameters\0ab"), true, "(no zero byte ends the text early)");
});

test("CivitAI's generation data as the text A1111 writes", () => {
  const meta = { prompt: " a paper lantern,\r\nnight ", negativePrompt: "blurry", steps: 28, sampler: "DPM++ 2M Karras", cfgScale: 6.5, seed: 1234567890, Size: "832x1216",
    "Model hash": "67ab2fd8ec", Model: "aurora_v3", clipSkip: 2, "Created Date": "2026-01-01", hashes: { model: "67ab2fd8ec", "lora:paper, cut": "189804f733", bad: 7, worse: "not a hash" },
    resources: [{ name: "aurora_v3", type: "model", hash: "67ab2fd8ec" }, { name: "papercut", type: "lora", weight: 0.8 }],
    civitaiResources: [{ type: "checkpoint", modelVersionId: 691639, modelVersionName: "Dev" }, { type: "lora", weight: 0.3, modelVersionId: "1527024", modelVersionName: "Cinematic\n1940s", extra: { x: 1 } },
      { type: "lora" }, "junk", null] };
  assert.equal(parametersText({ id: 1, meta }), [
    "a paper lantern,\nnight", "Negative prompt: blurry",
    'Steps: 28, Sampler: DPM++ 2M Karras, CFG scale: 6.5, Seed: 1234567890, Size: 832x1216, Model hash: 67ab2fd8ec, Model: aurora_v3, Clip skip: 2, '
      + 'Hashes: {"model":"67ab2fd8ec","lora:paper, cut":"189804f733"}, '
      + 'Civitai resources: [{"type":"checkpoint","modelVersionId":691639,"modelVersionName":"Dev"},{"type":"lora","weight":0.3,"modelVersionId":1527024,"modelVersionName":"Cinematic 1940s"}]',
  ].join("\n"));
  assert.equal(parametersText({ meta: { id: 5, meta } }), parametersText({ meta }), "(CivitAI nests it one deeper for some images)");
  // the model's name from the resources when it isn't said by itself; the size from width and height; a value with a comma is quoted
  assert.equal(parametersText({ meta: { prompt: "p", steps: "20", sampler: "Euler a, fast", width: 512, height: 768, resources: [{ type: "checkpoint", name: "base one", hash: "ABCDEF12" }] } }),
    'p\nSteps: 20, Sampler: "Euler a, fast", Size: 512x768, Model hash: ABCDEF12, Model: base one');
  // without steps there is no settings line a reader would find: the prompt alone, said to be one
  assert.equal(parametersText({ meta: { prompt: "a cat", sampler: "Euler", seed: 3 } }), "a cat\nNegative prompt: ");
  assert.equal(parametersText({ meta: { negativePrompt: "blurry" } }), "Negative prompt: blurry");
  assert.equal(parametersText({ meta: { steps: 4 } }), "Steps: 4");
  for (const none of [null, undefined, {}, { meta: null }, { meta: "text" }, { meta: {} }, { meta: { prompt: 7, steps: {}, hashes: [], civitaiResources: "x" } }, { meta: { comfy: "{}" } }]) {
    assert.equal(parametersText(none), "", JSON.stringify(none));
  }
});

test("what is written into a file is found in it again", () => {
  const text = parametersText({ meta: { prompt: "a lantern", steps: 20 } });
  for (const k of ["PNG", "JPEG", "PNG_OTHER", "JPEG_CAMERA"]) assert.equal(hasGenData(withParameters(pic(k), text)), true, k);
});
