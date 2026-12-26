// What waits for ComfyUI, and when the service worker wakes up by itself (lib/waiting.js). Run: node --test
import test from "node:test";
import assert from "node:assert/strict";
import { listed, nextLook, tryAgain } from "../lib/waiting.js";

test("the service worker wakes up by itself only while something waits", () => {
  const now = 1_000_000, day = now + 864e5;
  assert.equal(nextLook([], null, []), null);
  assert.equal(nextLook([{ status: "done" }, { status: "error" }, { status: "have" }, { status: "cancelled" }], { pending: [], next: [] }, []), null);
  for (const status of ["queued", "downloading"]) assert.deepEqual(nextLook([{ status }], null, [{}]), { periodInMinutes: 0.5 });
  assert.deepEqual(nextLook([], { pending: [{ id: 1 }] }, []), { periodInMinutes: 0.5 });
  assert.deepEqual(nextLook([], { pending: [], next: [{ pending: [{ id: 1 }] }] }, []), { periodInMinutes: 0.5 });
  assert.deepEqual(nextLook([{ status: "scheduled", notBefore: day }], null, [{}]), { periodInMinutes: 2 });
  assert.deepEqual(nextLook([{ status: "scheduled", notBefore: day + 5 }, { status: "scheduled", notBefore: day }], null, [], now), { when: day });
  assert.deepEqual(nextLook([{ status: "scheduled", notBefore: now - 5 }], null, [], now), { when: now + 1000 });  // (its day has come: at once)
});

test("one that failed is tried again later and later, an hour apart at most", () => {
  assert.deepEqual(tryAgain({}, "no", 0), { tries: 1, error: "no", next: 60000 });
  assert.equal(tryAgain({ tries: 2 }, "no", 0).next, 4 * 60000);
  assert.equal(tryAgain({ tries: 30 }, "no", 0).next, 60 * 60000);
});

test("what waits, or was sent, in words", () => {
  const c = (name) => ({ kind: "character", name }), r = { kind: "recipe", name: "CivitAI image 7" };
  assert.equal(listed([c("Aurelia")]), "1 character: Aurelia");
  assert.equal(listed([c("Aurelia"), c("Vale"), r]), "2 characters and 1 recipe: Aurelia, Vale, CivitAI image 7");
  assert.equal(listed([r, r, r], 2), "3 recipes: CivitAI image 7, CivitAI image 7 and 1 more");
});
