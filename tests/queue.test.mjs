import test from "node:test";
import assert from "node:assert/strict";
import * as Q from "../lib/queue.js";

const item = (v, f, extra = {}) => ({ versionId: v, fileId: f, title: "Paper Cut — v1", file: "paper_cut.safetensors", size: 1000, ...extra });

test("clicks are queued once; a failed one can be queued again", () => {
  let { queue, added } = Q.enqueue([], item(11, 101), 1);
  assert.equal(added, true);
  assert.equal(queue[0].status, "queued");
  assert.equal(queue[0].key, "11:101");
  ({ queue, added } = Q.enqueue(queue, item(11, 101), 2));
  assert.equal(added, false, "a second click on the same file doesn't add it twice");
  queue = Q.applySend(queue, "11:101", { error: "Needs a login" }, 3);
  assert.equal(queue[0].status, "error");
  ({ queue, added } = Q.enqueue(queue, item(11, 101), 4));
  assert.equal(added, true);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].status, "queued");
});

test("Model Librarian's answers: started, already here, and errors", () => {
  let { queue } = Q.enqueue([], item(11, 101));
  ({ queue } = Q.enqueue(queue, item(21, 202)));
  ({ queue } = Q.enqueue(queue, item(31, null)));
  queue = Q.applySend(queue, "11:101", { status: "started", dest: "D:/models/loras/Illustrious/paper_cut.safetensors", job: { id: "j1", done: 0, total: 1000 } });
  queue = Q.applySend(queue, "21:202", { status: "have", rel: "SDXL/aurora.safetensors" });
  queue = Q.applySend(queue, "31:primary", { error: "CivitAI lookup failed: timeout", transient: true });
  const by = Object.fromEntries(queue.map((x) => [x.key, x]));
  assert.equal(by["11:101"].status, "downloading");
  assert.equal(by["11:101"].jobId, "j1");
  assert.equal(by["21:202"].status, "have");
  assert.equal(by["21:202"].dest, "SDXL/aurora.safetensors");
  assert.equal(by["31:primary"].status, "queued", "a passing CivitAI hiccup is tried again");
  assert.equal(by["31:primary"].attempts, 1);
  assert.deepEqual(Q.pending(queue).map((x) => x.key), ["31:primary"]);
  assert.deepEqual(Q.active(queue).map((x) => x.key), ["11:101"]);
});

test("an answer for an item cancelled, set for later or removed meanwhile changes nothing", () => {
  let { queue } = Q.enqueue([], item(11, 101));
  const started = { status: "started", dest: "D:/models/loras/x.safetensors", job: { id: "j1", done: 0, total: 1000 } };
  const cancelled = Q.cancel(queue, "11:101");
  assert.deepEqual(Q.applySend(cancelled, "11:101", started), cancelled, "cancelled while the request was on its way: it stays cancelled");
  assert.deepEqual(Q.applySend(cancelled, "11:101", { error: "CivitAI said no" }), cancelled);
  assert.deepEqual(Q.applySend([], "11:101", started), [], "removed meanwhile");
  queue = Q.applySend(queue, "11:101", started);
  assert.equal(queue[0].status, "downloading");
  assert.deepEqual(Q.applySend(queue, "11:101", { error: "late" }), queue, "one already followed isn't turned into an error by a late answer");
});

test("collections are queued one at a time: a second one waits, and each page can say how its own went", () => {
  const job = (n, page, ids, what = "models") => ({ started: n, host: "civitai.com", page, what, total: ids.length, pending: ids.map((id) => ({ id, versionId: null })), results: [] });
  assert.equal(Q.collectBusy(null), false);
  let c = Q.collectAdd(null, job(1, "/collections/1", ["a", "b"]));
  assert.equal(c.started, 1);
  assert.equal(Q.collectBusy(c), true);
  assert.deepEqual([c.next, c.done], [[], []]);
  // a second one while the first is being queued: it waits, and the first carries on (it used to be dropped)
  c = Q.collectAdd(c, job(2, "/collections/2", ["x"]));
  assert.equal(c.started, 1);
  assert.deepEqual(c.pending.map((p) => p.id), ["a", "b"]);
  assert.deepEqual(c.next.map((j) => j.started), [2]);
  c = Q.collectAdd(c, job(3, "/collections/2", ["x", "y"]));  // (asked again from the same page: once in the line, the newer)
  assert.deepEqual(c.next.map((j) => j.started), [3]);
  assert.equal(Q.collectNext(c), c, "nothing moves up while one is being queued");
  // model by model; a step of a collection that isn't the one being queued changes nothing
  c = Q.collectStep(c, 1, { id: "a", name: "A", queued: true });
  assert.equal(Q.collectStep(c, 99, { id: "zz" }), c);
  c = Q.collectStep(c, 1, { id: "b", error: "CivitAI answered 500" });
  assert.equal(Q.collectBusy(c), false);
  assert.deepEqual(c.results.map((r) => r.id), ["a", "b"]);
  assert.equal(Q.collectStep(c, 1, { id: "c" }), c, "nothing left to step");
  // through: the waiting one takes its place, and the finished one is kept (bare) for its page to show
  c = Q.collectNext(c);
  assert.equal(c.started, 3);
  assert.deepEqual(c.next, []);
  assert.deepEqual(c.done.map((j) => [j.started, j.results.length, "next" in j, "done" in j]), [[1, 2, false, false]]);
  c = Q.collectStep(Q.collectStep(c, 3, { id: "x", queued: true }), 3, { id: "y", queued: false });
  assert.equal(Q.collectNext(c), c, "nothing waiting: the finished one stays where its page reads it");
  // a new one after that starts at once; the page's own earlier one is replaced, not kept twice
  c = Q.collectAdd(c, job(4, "/collections/1", ["a"], "updates"));
  assert.equal(c.started, 4);
  assert.deepEqual(c.done.map((j) => j.started), [3], "the one just finished is kept; this page's own older one gives way to the new");
  // one asked for just as the one before got through, with another already waiting: the waiting one goes first, none is lost
  let gap = Q.collectAdd(Q.collectAdd(null, job(1, "/collections/1", ["a"])), job(2, "/collections/2", ["x"]));
  gap = Q.collectStep(gap, 1, { id: "a", queued: true });  // (1 is through, 2 not moved up yet)
  assert.equal(Q.collectBusy(gap), false);
  gap = Q.collectAdd(gap, job(3, "/collections/3", ["y"]));
  assert.deepEqual([gap.started, gap.next.map((j) => j.started), gap.done.map((j) => j.started)], [2, [3], [1]]);
  assert.equal(Q.collectHas(gap, 2) && Q.collectHas(gap, 3) && !Q.collectHas(gap, 1) && !Q.collectHas(null, 1), true);
  // no more than a few are remembered, and no more than ten wait: the eleventh isn't taken, and that can be told
  let many = Q.collectAdd(null, job(1, "/collections/0", ["a"]));
  for (let i = 1; i <= 14; i++) many = Q.collectAdd(many, job(i + 1, `/collections/${i}`, ["a"]));
  assert.equal(many.next.length, Q.COLLECT_WAITING);
  assert.deepEqual(many.next.map((j) => j.started), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], "the first ten keep their places");
  assert.equal(Q.collectHas(many, 11), true);
  assert.equal(Q.collectHas(many, 12), false, "the one that wasn't taken isn't said to be waiting");
  assert.equal(Q.collectAdd(many, job(99, "/collections/99", ["a"])), many, "nothing changes when the line is full");
  for (let i = 0; i < 8; i++) many = Q.collectNext(Q.collectStep(many, many.started, { id: "a", queued: true }));
  assert.equal(many.done.length, Q.COLLECT_DONE);
});

test("a hiccup that keeps failing is reported after a few tries", () => {
  let { queue } = Q.enqueue([], item(31, null));
  for (let i = 0; i < Q.MAX_ATTEMPTS; i++) queue = Q.applySend(queue, "31:primary", { error: "timeout", transient: true });
  assert.equal(queue[0].status, "error");
  assert.equal(queue[0].error, "timeout");
});

test("progress, completion and failures from Model Librarian's jobs", () => {
  let { queue } = Q.enqueue([], item(11, 101));
  ({ queue } = Q.enqueue(queue, item(12, 102)));
  ({ queue } = Q.enqueue(queue, item(13, 103)));
  queue = Q.applySend(queue, "11:101", { status: "started", job: { id: "a" } });
  queue = Q.applySend(queue, "12:102", { status: "started", job: { id: "b" } });
  queue = Q.applySend(queue, "13:103", { status: "downloading", job: { id: "c" } });
  queue = Q.applyJobs(queue, [
    { id: "a", status: "downloading", done: 400, total: 1000, speed: 50 },
    { id: "b", status: "done", done: 1000, total: 1000, dest: "D:/x.safetensors" },
    { id: "c", status: "error", error: "SHA256 mismatch" },
  ]);
  const by = Object.fromEntries(queue.map((x) => [x.key, x]));
  assert.equal(by["11:101"].done, 400);
  assert.equal(by["11:101"].status, "downloading");
  assert.equal(by["12:102"].status, "done");
  assert.equal(by["12:102"].dest, "D:/x.safetensors");
  assert.equal(by["13:103"].status, "error");
  assert.equal(by["13:103"].error, "SHA256 mismatch");
  // jobs Model Librarian no longer lists (ComfyUI restarted) leave the item as it was
  assert.deepEqual(Q.applyJobs(queue, []), queue);
});

test("retry, remove, clear finished, counts and the badge", () => {
  let { queue } = Q.enqueue([], item(1, 1));
  ({ queue } = Q.enqueue(queue, item(2, 2)));
  ({ queue } = Q.enqueue(queue, item(3, 3)));
  queue = Q.applySend(queue, "1:1", { status: "have" });
  queue = Q.applySend(queue, "2:2", { error: "nope" });
  assert.deepEqual(Q.counts(queue), { queued: 1, downloading: 0, finished: 1, error: 1, scheduled: 0 });
  assert.deepEqual(Q.badge(queue), { text: "1", color: "#b7791f" });
  queue = Q.retry(queue, "2:2");
  assert.equal(queue.find((x) => x.key === "2:2").status, "queued");
  queue = Q.clearFinished(queue);
  assert.deepEqual(queue.map((x) => x.key), ["2:2", "3:3"]);
  queue = Q.remove(queue, "3:3");
  queue = Q.applySend(queue, "2:2", { error: "nope" });
  assert.deepEqual(Q.badge(queue), { text: "!", color: "#d9534f" });
  assert.deepEqual(Q.badge([]), { text: "", color: "#2f7cf6" });
});

test("companions (a text encoder or VAE a model needs) queue under their own key", () => {
  const c = { kind: "companion", name: "qwen_image_vae.safetensors", folder: "vae", baseModel: "Krea 2 Turbo", forFile: "muse_v40INT4.safetensors", title: "VAE for Krea 2" };
  let { queue, item } = Q.enqueue([], c);
  assert.equal(item.key, "c:qwen_image_vae.safetensors");
  assert.equal(item.versionId, null);
  assert.equal(item.kind, "companion");
  assert.equal(item.folder, "vae");
  assert.equal(Q.enqueue(queue, { ...c, name: "QWEN_IMAGE_VAE.safetensors" }).added, false, "same file, any case: once");
  queue = Q.applySend(queue, item.key, { status: "started", job: { id: "j9" } });
  assert.equal(queue[0].status, "downloading");
});

test("paid / early access: scheduled for when it's free, then sent by itself", () => {
  const Q2 = Q;
  let { queue } = Q2.enqueue([], { versionId: 5, fileId: 50, title: "Ed Benes — v1", notBefore: Date.parse("2026-10-25T15:20:00Z"), why: "Paid early access until 25 Oct" });
  assert.equal(queue[0].status, "scheduled");
  assert.deepEqual(Q2.pending(queue), [], "not sent before its time");
  assert.equal(Q2.wake(queue, Date.parse("2026-10-24T00:00:00Z"))[0].status, "scheduled");
  assert.equal(Q2.wake(queue, Date.parse("2026-10-25T16:00:00Z"))[0].status, "queued", "woken once the time has come");
  assert.equal(Q2.counts(queue).scheduled, 1);
  assert.deepEqual(Q2.badge(queue), { text: "", color: "#2f7cf6" }, "waiting ones don't count as to-do");
  assert.equal(Q2.retry(queue, "5:50")[0].status, "queued", "Try now");

  // a refusal Model Librarian dates (job error + available_at) becomes a wait, not a failure
  ({ queue } = Q2.enqueue([], { versionId: 6, fileId: 60 }));
  queue = Q2.applySend(queue, "6:60", { status: "started", job: { id: "j6" } });
  queue = Q2.applyJobs(queue, [{ id: "j6", status: "error", error: "Paid early access until 25 Oct", available_at: "2999-10-25T15:05:35Z" }]);
  assert.equal(queue[0].status, "scheduled");
  assert.equal(queue[0].notBefore, Date.parse("2999-10-25T15:05:35Z") + Q2.AFTER_FREE);
  assert.equal(queue[0].why, "Paid early access until 25 Oct");
  // an old failure, scheduled by hand
  ({ queue } = Q2.enqueue([], { versionId: 7, fileId: 70 }));
  queue = Q2.applySend(queue, "7:70", { error: "CivitAI requires an API key" });
  queue = Q2.schedule(queue, "7:70", "2999-01-01T00:00:00Z");
  assert.equal(queue[0].status, "scheduled");
});

test("never stuck downloading: interrupted, lost, and followed on the ComfyUI it went to", () => {
  let { queue } = Q.enqueue([], item(1, 1));
  queue = Q.applySend(queue, "1:1", { status: "started", job: { id: "a" } }, 1, "http://127.0.0.1:8188");
  assert.equal(queue[0].base, "http://127.0.0.1:8188", "remembers which ComfyUI has the job");
  // ComfyUI restarted mid-download: Model Librarian marks it interrupted
  let q2 = Q.applyJobs(queue, [{ id: "a", status: "interrupted", done: 10, total: 100 }]);
  assert.equal(q2[0].status, "error");
  assert.match(q2[0].error, /Interrupted/);
  assert.equal(Q.retry(q2, "1:1")[0].status, "queued", "and Retry works on it");
  // retried or cleared in Model Librarian itself: no longer listed by the server it was asked
  q2 = queue;
  for (let i = 0; i < Q.LOST_AFTER - 1; i++) q2 = Q.applyJobs(q2, [], 1, ["a"]);
  assert.equal(q2[0].status, "downloading", "a missed poll or two is tolerated");
  q2 = Q.applyJobs(q2, [], 1, ["a"]);
  assert.equal(q2[0].status, "error", "then it stops being followed");
  assert.deepEqual(Q.active(q2), []);
  // a server that wasn't asked (unreachable) changes nothing
  assert.deepEqual(Q.applyJobs(queue, [], 1, ["other"]), queue);
  // listed again: the miss count resets
  q2 = Q.applyJobs(queue, [], 1, ["a"]);
  q2 = Q.applyJobs(q2, [{ id: "a", status: "downloading", done: 5, total: 100 }], 1, ["a"]);
  assert.equal(q2[0].misses, 0);
});

test("a ComfyUI that stops answering: its downloads are reported after a while, not followed for ever", () => {
  const t0 = 1_000_000;
  let q = [{ key: "a", status: "downloading", jobId: "j1", base: "http://pc:8188" }, { key: "b", status: "downloading", jobId: "j2", base: "http://other:8188" }];
  q = Q.markUnreachable(q, "http://pc:8188", t0);
  assert.equal(q[0].status, "downloading");
  assert.equal(q[0].unreachableSince, t0);
  assert.equal(q[1].unreachableSince, undefined);
  const same = Q.markUnreachable(q, "http://pc:8188", t0 + 1000);
  assert.equal(same[0], q[0]); // nothing to rewrite while it's waited for
  q = Q.markUnreachable(q, "http://pc:8188", t0 + Q.UNREACHABLE_AFTER);
  assert.equal(q[0].status, "error");
  assert.match(q[0].error, /stopped answering/);
  // answering again before then clears it
  const back = Q.applyJobs([{ key: "c", status: "downloading", jobId: "j3", unreachableSince: t0 }], [{ id: "j3", status: "downloading", done: 5, total: 10 }], t0 + 5);
  assert.equal(back[0].unreachableSince, null);
});

test("progress that didn't change leaves the queue as it was; a file that appeared meanwhile counts as had", () => {
  const item = { key: "a", status: "downloading", jobId: "j1", done: 5, total: 10, speed: 2, dest: "/m/x", updated: 1 };
  const out = Q.applyJobs([item], [{ id: "j1", status: "downloading", done: 5, total: 10, speed: 2, dest: "/m/x" }], 999);
  assert.equal(out[0], item);
  const had = Q.applyJobs([item], [{ id: "j1", status: "error", error: "A file with this name already exists at the destination" }], 999);
  assert.equal(had[0].status, "have");
});

test("already in the library: the file you have, and old finished items are cleared", () => {
  const q = Q.applySend([{ key: "a", status: "queued", attempts: 0 }], "a", { status: "have", dest: "/planned/new.safetensors", folder: "loras", rel: "Pony/old.safetensors" });
  assert.equal(q[0].dest, "loras/Pony/old.safetensors");
  const now = 100 * 24 * 3600 * 1000;
  const kept = Q.prune([{ key: "old", status: "done", updated: now - Q.KEEP_FINISHED - 1 }, { key: "new", status: "done", updated: now - 1000 }, { key: "err", status: "error", updated: 0 }], now);
  assert.deepEqual(kept.map((x) => x.key), ["new", "err"]);
});

test("cancel stops it here; a retry in Model Librarian is followed as that download", () => {
  let q = [{ key: "a", status: "downloading", jobId: "j1", speed: 5 }, { key: "b", status: "done" }];
  q = Q.cancel(q, "a", 10);
  assert.equal(q[0].status, "cancelled");
  assert.equal(Q.cancel(q, "b", 10)[1].status, "done"); // a finished one stays finished
  const r = Q.resumed([{ key: "c", status: "error", jobId: "j1", error: "Interrupted", total: 100, misses: 2 }], "c", { id: "j2", done: 40, total: 100 }, 20);
  assert.deepEqual([r[0].status, r[0].jobId, r[0].done, r[0].error, r[0].misses], ["downloading", "j2", 40, null, 0]);
});
