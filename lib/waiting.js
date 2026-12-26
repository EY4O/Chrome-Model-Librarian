// What waits for ComfyUI besides downloads: characters and recipes saved while it was closed. Each was left in
// Downloads\Model Librarian Gallery for the Gallery, and is sent to Model Librarian too once it answers, by whichever
// is there first: the note's file is the one token between the two. Kept in storage as
// {key, kind: "character" | "recipe", name, at, file: the note's download, claimed, before, mark, tries, next, error}.
// No chrome.* here.

export const WAITING_MOST = 100;  // more than this are left for the Gallery only
const LOOK_WAITING = 2;           // minutes between looks for ComfyUI while only these wait
const LOOK_BUSY = 0.5;            // ... and while a download is on its way or a collection is being queued

// when the service worker has to wake up by itself: {periodInMinutes}, {when} (the first scheduled download's day), or
// null, when nothing here waits for anything (the pages and the popup ask as they're used)
export function nextLook(queue, collect, waiting, now = Date.now()) {
  const collecting = !!collect && ((collect.pending || []).length > 0 || (collect.next || []).length > 0);
  if (collecting || queue.some((x) => x.status === "queued" || x.status === "downloading")) return { periodInMinutes: LOOK_BUSY };
  if (waiting.length) return { periodInMinutes: LOOK_WAITING };
  const days = queue.filter((x) => x.status === "scheduled" && x.notBefore).map((x) => x.notBefore);
  return days.length ? { when: Math.max(now + 1000, Math.min(...days)) } : null;
}

// one that failed is tried again later: after 1, 2, 4 … minutes, at most an hour
export const tryAgain = (w, error, now = Date.now()) => {
  const tries = (w.tries || 0) + 1;
  return { tries, error: String(error || "").slice(0, 300), next: now + Math.min(60, 2 ** (tries - 1)) * 60000 };
};

const count = (n, one) => (n ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);
// "2 characters and 1 recipe: Aurelia, Vale Lumen, CivitAI image 5001"
export function listed(list, names = 6) {
  const of = (kind) => list.filter((w) => w.kind === kind).length;
  const first = list.slice(0, names).map((w) => w.name).join(", ");
  return `${[...count(of("character"), "character"), ...count(of("recipe"), "recipe")].join(" and ")}: ${first}${list.length > names ? ` and ${list.length - names} more` : ""}`;
}
