"""End-to-end check of the extension in headless Edge, on the staged pages of tools/media/make_media.py (sample
CivitAI pages and a recording sample Model Librarian; never real sites or your library):

  - "↑ Get update" on a card queues the newer version (without following the card's link), found through
    Model Librarian's lookup with your key when CivitAI's public API won't show the model
  - the card badges: a page sitting still isn't searched again and again; a card added later, or reused, gets its badge
  - "Get all missing" on a collection runs in the background, with progress, to the end; a second collection asked for
    meanwhile waits its turn, and both are queued in full
  - a collection of more than 200: the button says how many it takes, and then offers the rest
  - two files of a HuggingFace repository with one name for one folder: the second isn't offered, nor taken for the first
  - the popup's buttons: a list that changes between the press and the release doesn't lose the click
  - a CivitAI image's recipe opened in ComfyUI; with no page of ComfyUI open, that is said, with a link to open one
  - a page's script asks only for what its own panel does: CivitAI's can't save pictures or change the settings,
    HuggingFace's can't start a collection, and only a HuggingFace file can be queued by its address
  - the open panel (CivitAI's and HuggingFace's) stays where you scrolled it when a download's progress draws it again
  - the panel's "Get the missing ones when I download the model" box is kept, and the popup's box follows it
  - the panel and the card badges are closed to the page's own scripts: they can't read them or press their buttons
  - the version list (and HuggingFace's folder list) changed from the keyboard: the panel follows at once, the list keeps
    the focus, one click on Download gets what was picked, and an open list isn't closed by a redraw
  - CivArchive turned off in Model Librarian's Settings (a 409): said plainly on a CivArchive page, and not asked again and again
  - a download cancelled while it was being handed to Model Librarian stays cancelled, and is stopped there too
  - the popup's Cancel cancels in Model Librarian; Retry carries on in Model Librarian when it still has the download
  - the right-click "Download with Model Librarian" menu is there

  python tests/e2e_features.py

Needs what make_media.py needs (Edge, aiohttp, websockets, openssl, port 443 free on 127.0.0.1).
"""
import asyncio
import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import time

from aiohttp import web

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "tools", "media"))
import make_media as M  # noqa: E402
from e2e_util import OPEN, SITES_AT, Own, R, copied_ext, key, open_panel, own_world, worker  # noqa: E402

CALLS = []
CIVARCHIVE = {"off": True}
CIVARCHIVE_OFF = "Asking CivArchive is turned off in Model Librarian's Settings"
HELD = {"version": None, "seconds": 0.0}  # a version whose /ext/download answer is held back (time to cancel it meanwhile)
TWIN = {"by_name": False}  # what a Model Librarian that compares files of one name (1.30.12+) says of the second twin
HELLO = {"version": "1.21.0", "status": 200}  # what Model Librarian says it is (an old one, or none: 404)
SHA = "ab" * 32
RAW_3003 ={"id": 3003, "name": "Paper Lantern", "type": "LORA", "creator": {"username": "sample_artist"}, "modelVersions": [
    {"id": 1, "name": "v2", "baseModel": "Krea 2", "files": [M.file(331, "paper_lantern_v2.safetensors", 0.2, ftype="Model")]},
    {"id": 2, "name": "v1", "baseModel": "Krea 2", "files": [M.file(332, "paper_lantern_v1.safetensors", 0.2, ftype="Model")]},
]}


async def ml(request: web.Request):
    p = request.path.replace("/api/sm-fetcher", "/sm-fetcher")
    body = await request.json() if request.can_read_body else {}
    CALLS.append((request.method, p, dict(request.query), body))
    if p == "/sm-fetcher/ext/hello" and HELLO["status"] != 200:
        return web.Response(status=HELLO["status"], text="Not Found")
    if p == "/sm-fetcher/gallery/open":
        return web.json_response({"clients": HELLO.get("pages", 0), "token": "t"})
    if p == "/sm-fetcher/ext/hello":
        return web.json_response({"app": "model-librarian", "version": HELLO["version"], "models_root": "D:\\ComfyUI\\models", "free_bytes": 412 * M.GB,
                                  "civitai_key": True, "active_downloads": 0, "system": M.SYSTEM})
    if p == "/sm-fetcher/ext/model" and request.query.get("raw"):
        return web.json_response(RAW_3003) if request.query.get("id") == "3003" else web.json_response({"error": "not found"}, status=404)
    if p.startswith("/sm-fetcher/jobs/") and p.endswith("/cancel"):
        return web.json_response({"ok": True})
    if p == "/sm-fetcher/ext/download" and HELD["version"] and body.get("version_id") == HELD["version"]:
        await asyncio.sleep(HELD["seconds"])
        return web.json_response({"status": "started", "job": {"id": "job-late", "status": "queued", "done": 0, "total": 0}})
    if p.startswith("/sm-fetcher/jobs/") and p.endswith("/retry"):
        return web.json_response({"job": {"id": "job-resumed", "status": "queued", "done": 0, "total": 0}})
    if p == "/sm-fetcher/ext/lookup":  # (the body is read above: answered here from the sample data)
        models = {str(i): {"status": st, "files": 1, "update": {"version_id": 1, "name": "v2"} if st == "update" else None} for i, _, st in M.CARDS if st}
        hashes = {h: {"status": "have", "folder": "vae", "rel": "sample_vae.safetensors"} if h == HF_SHA["vae"] else {"status": "missing"} for h in body.get("hashes") or []}
        return web.json_response({"versions": {str(v): {"status": "missing"} for v in body.get("version_ids") or []}, "hashes": hashes,
                                  "models": {str(i): models.get(str(i), {"status": "missing"}) for i in body.get("model_ids") or []}})
    if p == "/sm-fetcher/ext/download-url" and "/sample-org/twins/" in str(body.get("url")):
        if "text_encoder_2" in body["url"]:  # (as Model Librarian answers when the folder has a file of that name, whichever it is)
            return web.json_response({"status": "have", "file": "model.safetensors", "sha256": "d1" * 32, "folder": body.get("folder"), "rel": "model.safetensors",
                                      **({"by_name": True} if TWIN["by_name"] else {})})
        return web.json_response({"status": "started", "sha256": "d0" * 32, "job": {"id": "job-twin", "status": "queued", "done": 0, "total": M.GB}})
    if p == "/sm-fetcher/ext/jobs":
        return web.json_response({"jobs": [{"id": i, "status": "downloading", "done": 1, "total": 10, "speed": 1} for i in (request.query.get("ids") or "").split(",") if i]})
    if p == "/sm-fetcher/ext/civarchive":  # (as Model Librarian 1.30.2 answers with CivArchive turned off in its Settings; else: no copy)
        return web.json_response({"error": CIVARCHIVE_OFF}, status=409) if CIVARCHIVE["off"] else web.json_response({"status": "unknown"})
    return await M.ml(request)


SLOW = {"api": 0.0}  # seconds CivitAI's API answers are held back (to watch one collection wait for another)
HF_SHA = {"unet": "c1" * 32, "te": "c2" * 32, "vae": "c3" * 32, "gguf": "c4" * 32}
HF_TREE = [  # HuggingFace's own list of a repository's files, as its API gives it, in two pages
    [{"type": "file", "oid": "1", "size": 1519, "path": ".gitattributes"}, {"type": "file", "oid": "2", "size": 3172, "path": "README.md"},
     {"type": "directory", "oid": "3", "size": 0, "path": "split_files"},
     {"type": "file", "oid": "4", "size": 134, "lfs": {"oid": HF_SHA["unet"], "size": int(6.9 * M.GB), "pointerSize": 134}, "path": "split_files/diffusion_models/aurora_v3_int4.safetensors"},
     {"type": "file", "oid": "5", "size": 134, "lfs": {"oid": HF_SHA["te"], "size": int(4.89 * M.GB), "pointerSize": 134}, "path": "split_files/text_encoders/sample_te_fp8.safetensors"}],
    [{"type": "file", "oid": "6", "size": 134, "lfs": {"oid": HF_SHA["vae"], "size": 242 * M.MB, "pointerSize": 134}, "path": "split_files/vae/sample_vae.safetensors"},
     {"type": "file", "oid": "7", "size": 134, "lfs": {"oid": HF_SHA["gguf"], "size": 3 * M.GB, "pointerSize": 134}, "path": "aurora_v3-Q4_K_M.gguf"}],
]
HF_TWINS = [{"type": "file", "oid": str(i), "size": 134, "lfs": {"oid": f"d{i}" * 32, "size": M.GB, "pointerSize": 134}, "path": p}
            for i, p in enumerate(("text_encoder/model.safetensors", "text_encoder_2/model.safetensors", "transformer/diffusion_pytorch_model.safetensors"))]
HF_ASKED = []  # each time the file list was asked for


async def sites(request: web.Request):
    """The staged sites, plus a collection page (/collections/<id>) with the same sample cards, and a CivArchive file page."""
    if request.path.startswith("/api/v1/models/") and SLOW["api"]:
        await asyncio.sleep(SLOW["api"])
    if (request.host or "").split(":")[0] == "civarchive.com":
        return M.page("Lumen XL - CivArchive", f"<h1>Lumen XL</h1><p>SHA256 {SHA}</p>", site="Sample archive") if request.path == f"/sha256/{SHA}" else web.Response(status=404)
    if (request.host or "").split(":")[0] == "huggingface.co" and request.path == "/api/models/sample-org/aurora-diffusion/tree/main":
        n = int(request.query.get("cursor") or 0)
        HF_ASKED.append(dict(request.query))
        more = {"Link": '<https://huggingface.co/api/models/sample-org/aurora-diffusion/tree/main?recursive=true&cursor=1>; rel="next"'} if n == 0 else {}
        return web.json_response(HF_TREE[n], headers=more)
    if (request.host or "").split(":")[0] == "huggingface.co" and request.path == "/api/models/sample-org/twins/tree/main":
        return web.json_response(HF_TWINS)
    if (request.host or "").split(":")[0] == "huggingface.co" and request.path.startswith("/api/models/"):
        return web.json_response({"error": "Repository not found"}, status=401)
    if (request.host or "").split(":")[0] == "huggingface.co" and request.path in ("/sample-org/aurora-diffusion", "/sample-org/twins", "/sample-org/no-such-repo", "/docs/hub"):
        return M.page(request.path[1:], f"<h1>{request.path[1:]}</h1><p>Sample page of the model hub.</p>", site="Sample model hub")
    if request.path == "/collections/300":  # (a big one: 230 models, none of them yours)
        return M.page("Collection", "<h1>A big collection</h1>" + "".join(f'<a href="/models/{i}/m"><img src="/samples/1.jpg" alt="M{i}" width=20 height=20></a>' for i in range(50001, 50231)))
    if request.path.startswith("/collections/"):
        cards = "".join(f'<a class="card" href="/models/{i}/{n.lower().replace(" ", "-")}"><img src="/samples/{k + 1}.jpg" alt="{n}"><div>{n}</div></a>'
                        for k, (i, n, _) in enumerate(M.CARDS))
        return M.page("Collection", f"<h1>A collection</h1><div class='grid'>{cards}</div>")
    return await M.sites(request)


def called(method, path, **match):
    return [c for c in CALLS if c[0] == method and c[1] == path and all(c[3].get(k) == v for k, v in match.items())]


async def scrolled_then_redrawn(x, pop):
    """Scroll the open panel, then have it drawn again as a download's progress does (the queue changes): how far it
    could scroll, where it was put, whether it was drawn again, and where it is now."""
    panel = f"{R}.querySelector('.panel')"
    room = await x.js(f"{panel}.scrollHeight - {panel}.clientHeight")
    await x.js(f"{panel}.scrollTop = Math.min(60, {room}); {panel}.__before = true; 1")
    top = await x.js(f"{panel}.scrollTop")
    await pop.js(NUDGE)
    redrawn = False
    for _ in range(30):
        redrawn = not await x.js(f"!!{panel}.__before")
        if redrawn:
            break
        await asyncio.sleep(0.1)
    return room, top, redrawn, await x.js(f"{panel}.scrollTop")


NUDGE = """chrome.storage.local.get({ queue: [] }).then(({ queue }) => { if (!queue.length) throw new Error('nothing queued');
    return chrome.storage.local.set({ queue: queue.map((x, i) => (i ? x : { ...x, nudged: Date.now() })) }); })"""


async def drawn_again(x, pop, within=3.0):
    """Mark the open panel, change the queue as a download's progress does, and say whether the panel was drawn again."""
    panel = f"{R}.querySelector('.panel')"
    await x.js(f"{panel}.__before = true; 1")
    await pop.js(NUDGE)
    for _ in range(int(within / 0.1)):
        if not await x.js(f"!!{panel}.__before"):
            return True
        await asyncio.sleep(0.1)
    return False


async def run(check):
    profile = tempfile.mkdtemp(prefix="ml_ext_edge_")
    copied_ext(profile)
    edge = subprocess.Popen([M.EDGE, "--headless=new", f"--remote-debugging-port={M.CDP_PORT}", f"--user-data-dir={profile}",
                             f"--load-extension={M.EXT}", f"--disable-extensions-except={M.EXT}", "--no-first-run",
                             f"--host-resolver-rules=MAP civitai.com {SITES_AT}, MAP huggingface.co {SITES_AT}, MAP civarchive.com {SITES_AT}",
                             "--ignore-certificate-errors", "--window-size=1280,900", "about:blank"])
    try:
        sw = await worker()
        ext_id = sw["url"].split("/")[2]
        pws, pop = await M.tab(f"chrome-extension://{ext_id}/popup.html", 380, 1000)
        await pop.wait("document.readyState === 'complete'", 10)
        await pop.js(f"chrome.runtime.sendMessage({{ type: 'settings', base: '{M.ML}' }})")
        queue = "chrome.storage.local.get({ queue: [] }).then((s) => s.queue)"


        # ---- a collection page: "↑ Get update" on a card
        ws, c = await M.tab("https://civitai.com/models")
        x = Own(c)
        badge = "[...document.querySelectorAll('a[href*=\"/models/3003\"] .ml-badge')][0]"
        await c.wait(f"{badge} && {badge}.dataset.s === 'update'", 30)
        url0 = await c.js("location.href")
        # (a script on the page can't read the badge or press it: its words and its click are out of the page's reach)
        hidden = await c.js(f"{badge}.shadowRoot === null && {badge}.textContent === ''")
        await c.js(f"""(() => {{ const stay = (e) => e.preventDefault(); document.addEventListener('click', stay, true);
            {badge}.click(); document.removeEventListener('click', stay, true); }})()""")
        await asyncio.sleep(1)
        check(hidden and not await pop.js(queue) and await x.js(f"{OPEN}({badge}).textContent") == "↑ Get update",
              "Get update: a script on the page can't press the badge (or read it)")
        await x.js(f"{OPEN}({badge}).firstChild.click()")
        await c.wait(f"{badge} && {badge}.dataset.s === 'queued'", 20)
        q = await pop.js(queue)
        item = next((x for x in q if x.get("versionId") == 1), None)
        check(item is not None and await c.js("location.href") == url0, f"Get update: the newer version is queued, the card's link isn't followed ({item and item['title']})")
        check(any(x[1] == "/sm-fetcher/ext/model" and x[2].get("id") == "3003" for x in CALLS),
              "  found through Model Librarian (with your key) when CivitAI's public API doesn't show the model")
        for _ in range(40):
            if called("POST", "/sm-fetcher/ext/download", version_id=1):
                break
            await asyncio.sleep(0.25)
        check(bool(called("POST", "/sm-fetcher/ext/download", version_id=1)), "  and sent to Model Librarian")

        # ---- "Get all missing": a background job with progress, to the end
        await ws.close()
        ws, c = await M.tab("https://civitai.com/collections/77")
        x = Own(c)
        await c.wait("document.querySelectorAll('.ml-badge').length >= 5", 30)

        # ---- the card badges: the page isn't searched while it sits still; a card that comes later, or changes, is seen
        world = await own_world(c)

        async def own(expr):  # (in the extension's own world in the page: what its script sees)
            return (await c.call("Runtime.evaluate", contextId=world, expression=expr, returnByValue=True))["result"].get("value")
        await own("""(() => { const q = Document.prototype.querySelectorAll; self.__searches = 0;
            Document.prototype.querySelectorAll = function (s) { if (String(s).includes('/models/')) self.__searches++; return q.apply(this, arguments); }; })()""")
        await asyncio.sleep(2)  # (one that was already on its way)
        before = await own("self.__searches")
        await asyncio.sleep(6)
        idle = await own("self.__searches") - before
        check(world is not None and idle <= 1, f"card badges: a page sitting still isn't searched over and over ({idle} in 6 s; it was one every 1.5 s)")
        await c.js("""(() => { const a = document.createElement('a'); a.id = 'late'; a.className = 'card'; a.href = '/models/3012/late';
            a.innerHTML = '<img src="/samples/1.jpg" alt="Late"><div>Late</div>'; document.querySelector('.grid').append(a); })()""")
        late = True
        try:
            await c.wait("document.querySelector('#late .ml-badge')", 6)
        except RuntimeError:
            late = False
        check(late, "  a card that comes later (as you scroll) gets its badge")
        # (a card the page reuses for another model: 3002 isn't yours, 3005 is; 3001 is, 3004 isn't)
        await c.js("""document.querySelector('a[href*="/models/3002"]').setAttribute('href', '/models/3005/reused'); document.querySelector('a[href*="/models/3001"]').id = 'was-mine';
            document.getElementById('was-mine').setAttribute('href', '/models/3004/reused'); 1""")
        reused = True
        try:
            await c.wait("document.querySelector('a[href=\"/models/3005/reused\"] .ml-badge') && !document.querySelector('#was-mine .ml-badge')", 6)
        except RuntimeError:
            reused = False
        check(reused, "  a card pointed at another model gets that model's badge (or loses its own)")

        await open_panel(x, f"[...{R}.querySelectorAll('button')].some((b) => b.textContent.startsWith('Get all'))")
        n_missing = await x.js(f"Number(([...{R}.querySelectorAll('button')].find((b) => /Get all \\d+ missing/.test(b.textContent)) || {{}}).textContent.match(/\\d+/)[0])")
        await x.js(f"[...{R}.querySelectorAll('button')].find((b) => /Get all \\d+ missing/.test(b.textContent)).click()")
        saw_progress = False
        for _ in range(240):
            st = await pop.js("chrome.storage.local.get({ collect: null }).then((s) => s.collect)")
            text = await x.js(f"{R}.querySelector('.body')?.innerText || ''")
            saw_progress = saw_progress or "Queueing models" in text
            if st and not st["pending"]:
                break
            await asyncio.sleep(0.25)
        check(st and st["total"] == n_missing and len(st["results"]) == n_missing and not st["pending"],
              f"collection: every missing model handled in the background ({len(st['results']) if st else 0} of {n_missing})")
        await asyncio.sleep(0.6)
        text = await x.js(f"{R}.querySelector('.body')?.innerText || ''")
        summary = next((l for l in text.splitlines() if re.match(r"^\d+ queued", l)), "")
        check(bool(summary), f"  the panel shows the outcome ({summary!r})")

        # ---- one collection at a time: this page's, asked for while another is still being queued, waits its turn
        # (it used to take the other's place, whose remaining models were then never queued)
        ids = [str(i) for i, _, _ in M.CARDS][:3]
        SLOW["api"] = 0.5
        ask = "chrome.runtime.sendMessage({ type: 'getModels', host: 'civitai.com', page: '%s', what: 'models', items: %s })"
        both = await pop.js(f"(async () => [await {ask % ('/collections/78', json.dumps([{'id': i} for i in ids]))}, await {ask % ('/collections/77', json.dumps([{'id': ids[0]}]))}])()")
        check(bool(both) and both[0].get("started") is True and both[1].get("waiting") is True, f"collections are queued one at a time: a second one waits ({both})")
        saw_waiting = ""
        for _ in range(200):
            st = await pop.js("chrome.storage.local.get({ collect: null }).then((s) => s.collect)")
            text = await x.js(f"{R}.querySelector('.body')?.innerText || ''")
            saw_waiting = saw_waiting or next((l for l in text.splitlines() if "Another collection is still being queued" in l), "")
            if st and st["page"] == "/collections/77" and not st["pending"]:
                break
            await asyncio.sleep(0.1)
        SLOW["api"] = 0.0
        before = (st or {}).get("done") or [{}]
        check(bool(st) and st["page"] == "/collections/77" and len(st["results"]) == 1 and before[0].get("page") == "/collections/78"
              and len(before[0].get("results", [])) == 3 and not before[0].get("pending"),
              f"  both are queued in full, the first to its end ({len(before[0].get('results', []))} of 3), then this page's ({len(st['results']) if st else 0} of 1)")
        check(bool(saw_waiting), f"  the panel says its own is waiting ({saw_waiting!r})")
        await asyncio.sleep(0.6)
        text = await x.js(f"{R}.querySelector('.body')?.innerText || ''")
        check("Another collection" not in text and any(re.match(r"^\d+ (queued|already)", l) or "already" in l for l in text.splitlines()),
              f"  and then how its own went ({next((l for l in text.splitlines() if 'queued' in l or 'already' in l), '')!r})")

        # ---- a collection of more than 200: how many are taken is said, and the next click offers the others
        ws3, c3 = await M.tab("https://civitai.com/collections/300")
        x3 = Own(c3)
        get = f"([...{R}.querySelectorAll('button.dl')].map((b) => b.textContent).find((t) => /missing/.test(t)) || '')"
        await open_panel(x3, f"/of 230 missing/.test({get})")
        first = await x3.js(get)
        await pop.js("""chrome.storage.local.set({ collect: { started: 1, host: 'civitai.com', page: '/collections/300', what: 'models', total: 200, pending: [],
            results: Array.from({ length: 200 }, (_, i) => ({ id: String(50001 + i), skip: 'nothing to download' })) } }).then(() => 1)""")
        await x3.wait(f"!/of 230/.test({get})", 5)
        check(first.startswith("Get the first 200 of 230 missing") and (await x3.js(get)).startswith("Get all 30 missing"),
              f"a collection of 230: the button says it takes the first 200, then offers the other 30 ({first!r}, {await x3.js(get)!r})")
        await ws3.close()

        # ---- a page's script asks only for what its own panel does (a page that got hold of it can't do more)
        refused = [await x.js("chrome.runtime.sendMessage(%s).then((r) => (r && r.error) || 'answered')" % m) for m in (
            "{ type: 'gallerySave', items: [{ src: 'https://civitai.com/samples/1.jpg' }] }", "{ type: 'settings', base: 'http://127.0.0.1:1' }",
            "{ type: 'charSave', post: {}, drafts: [] }", "{ type: 'clear' }")]
        check(refused == ["not from this page"] * 4, f"CivitAI's script can't save pictures or characters, or change the settings or the list ({refused})")
        check(await pop.js("chrome.storage.local.get({ settings: {} }).then((s) => s.settings.base)") == M.ML, "  the settings are as they were")

        # ---- the open panel stays where you scrolled it when it's drawn again (every step of a download does that)
        await c.call("Emulation.setDeviceMetricsOverride", width=1280, height=380, deviceScaleFactor=2, mobile=False)  # (short: the panel scrolls)
        await asyncio.sleep(0.4)
        room, top, redrawn, now = await scrolled_then_redrawn(x, pop)
        check(room > 20 and top > 0 and redrawn and now == top, f"the CivitAI panel stays where you scrolled it when a download moves on ({top} -> {now}; drawn again: {redrawn})")
        await ws.close()
        ws, c = await M.tab("https://huggingface.co/sample-org/aurora-diffusion/blob/main/split_files/text_encoders/sample_te_fp8.safetensors", 1280, 180)
        x = Own(c)
        await open_panel(x, f"{R}.querySelector('.item button.dl, .item .state')")
        room, top, redrawn, now = await scrolled_then_redrawn(x, pop)
        check(top > 20 and redrawn and now == top, f"  and so does the HuggingFace one ({top} -> {now}; drawn again: {redrawn})")
        refused = [await x.js("chrome.runtime.sendMessage(%s).then((r) => (r && r.error) || 'answered')" % m) for m in (
            "{ type: 'getModels', host: 'civitai.com', page: '/collections/1', items: [{ id: '1' }] }", "{ type: 'gallerySave', items: [{ src: 'https://huggingface.co/x.png' }] }",
            "{ type: 'enqueue', item: { kind: 'url', url: 'https://example.com/x.safetensors', folder: 'loras' } }",
            "{ type: 'enqueue', item: { kind: 'plan', download: { url: 'http://example.com/x.safetensors', folder: 'loras', rel: 'x.safetensors' } } }")]
        check(refused == ["not from this page", "not from this page", "Only a file on huggingface.co", "Only https:// downloads"],
              f"HuggingFace's script can't start a collection or save pictures, and queues only a HuggingFace file by its address ({refused})")
        # ---- its folder list, changed from the keyboard (the list keeps the focus): the next click downloads into that folder
        lst = f"{R}.querySelector('select[data-list=folder]')"
        was = await x.js(f"{lst}.focus(); {lst}.value")
        await key(c, "ArrowDown", 40)
        await asyncio.sleep(0.3)
        now = await x.js(f"{lst}.value")
        for _ in range(40):  # (what Model Librarian knows of the file in that folder is asked, and drawn: however long that takes here)
            if called("POST", "/sm-fetcher/ext/download-url", folder=now, dry_run=True):
                break
            await asyncio.sleep(0.25)
        await asyncio.sleep(0.9)
        kept = await x.js(f"{R}.activeElement === {lst}")
        await x.press(f"{R}.querySelector('.item button.dl')")
        for _ in range(20):
            got = [i for i in await pop.js(queue) if i.get("kind") == "url"]
            if got:
                break
            await asyncio.sleep(0.25)
        shows = "" if got else await x.js(f"{R}.querySelector('.body').innerText")  # (nothing queued: what the panel says, to tell why)
        check(now != was and kept and len(got) == 1 and got[0].get("folder") == now,
              f"the HuggingFace folder list, changed from the keyboard: one click on Download gets it into that folder ({was} -> {now}; queued into {[i.get('folder') for i in got]}"
              f"{'' if got else f'; the list kept the focus: {kept}; the panel: {shows!r}'})")
        await ws.close()

        # ---- a HuggingFace repository's front page: its model files, each with its folder. Nothing is asked of HuggingFace before the panel is opened
        ws, c = await M.tab("https://huggingface.co/sample-org/aurora-diffusion", 1280, 700)
        x = Own(c)
        await x.wait(f"{R}?.querySelector('.pill')", 30)
        await asyncio.sleep(1.2)
        before = len(HF_ASKED)
        await open_panel(x, f"{R}.querySelectorAll('.item.col').length === 4 && {R}.querySelector('.item.col .state.ok')")
        # (each file: its name, the folder offered for it or, for one that is yours, where yours is, and what its button says)
        rows = await x.js(f"[...{R}.querySelectorAll('.item.col')].map((r) => [r.querySelector('.fn').textContent, "
                          f"r.querySelector('select') ? r.querySelector('select').value : r.querySelector('.where').textContent, (r.querySelector('.state, button.dl') || {{}}).textContent])")
        want = [["aurora_v3-Q4_K_M.gguf", "diffusion_models", "Download"], ["aurora_v3_int4.safetensors", "diffusion_models", "Download"],
                ["sample_te_fp8.safetensors", "text_encoders", "Download"], ["sample_vae.safetensors", "242 MB · yours is vae/sample_vae.safetensors", "✓ In your library"]]
        asked = [k for k in CALLS if k[1] == "/sm-fetcher/ext/lookup" and sorted(k[3].get("hashes") or []) == sorted(HF_SHA.values())]
        check(before == 0 and len(HF_ASKED) == 2 and rows == want and len(asked) >= 1,
              f"a HuggingFace repository: its model files from both pages of the list, each with its folder, the one in the library marked; asked only once opened ({before}, {len(HF_ASKED)}; {rows})")
        # one file's folder changed from the keyboard, then its Download: that file's own page is queued, into that folder
        lst = f"{R}.querySelector('select[data-list=folder-0]')"
        await x.js(f"{lst}.focus(); true")
        await key(c, "ArrowDown", 40)
        await asyncio.sleep(0.6)
        now, kept = await x.js(f"{lst}.value"), await x.js(f"{R}.activeElement === {lst}")
        await x.press(f"{R}.querySelector('.item.col button.dl')")
        gguf = "https://huggingface.co/sample-org/aurora-diffusion/blob/main/aurora_v3-Q4_K_M.gguf"
        for _ in range(20):
            got = [i for i in await pop.js(queue) if i.get("kind") == "url" and i.get("url") == gguf]
            if got and called("POST", "/sm-fetcher/ext/download-url", url=gguf):
                break
            await asyncio.sleep(0.25)
        sent = called("POST", "/sm-fetcher/ext/download-url", url=gguf)
        check(now == "loras" and kept and len(got) == 1 and got[0].get("folder") == "loras" and bool(sent) and sent[-1][3].get("folder") == "loras",
              f"  and a file of it, its folder changed from the keyboard, is queued by its own page into that folder ({now}; {[(i.get('url'), i.get('folder')) for i in got]})")
        await ws.close()
        # two of a repository's files with one name, for one folder: only one of them can go there
        ws, c = await M.tab("https://huggingface.co/sample-org/twins", 1280, 700)
        x = Own(c)
        await open_panel(x, f"{R}.querySelectorAll('.item.col button.dl').length === 3")
        rows = await x.js(f"[...{R}.querySelectorAll('.item.col')].map((r) => r.querySelector('select').value)")
        one, two = (f"https://huggingface.co/sample-org/twins/blob/main/{n}/model.safetensors" for n in ("text_encoder", "text_encoder_2"))
        await x.press(f"{R}.querySelector('button.dl[aria-label=\"Download text_encoder/model.safetensors\"]')")
        await x.wait(f"[...{R}.querySelectorAll('.item.col')].some((r) => /Name taken/.test(r.textContent))", 10)
        said = await x.js(f"[...{R}.querySelectorAll('.item.col')].find((r) => /Name taken/.test(r.textContent)).textContent")
        r = await x.js(f"chrome.runtime.sendMessage({{ type: 'enqueue', item: {{ kind: 'url', url: '{two}', folder: 'text_encoders' }} }})")
        check(rows == ["text_encoders", "text_encoders", "diffusion_models"] and "Another model.safetensors is on its way into text_encoders" in said and "Another file named" in (r or {}).get("error", ""),
              f"two files with one name, both for text_encoders: the second isn't offered while the first is on its way ({rows}; {r})")
        # (the first is there: Model Librarian says "have" to the second for its name alone, which isn't passed off as having it)
        await pop.js(f"chrome.storage.local.get({{ queue: [] }}).then(({{ queue }}) => chrome.runtime.sendMessage({{ type: 'remove', key: (queue.find((q) => q.url === '{one}') || {{}}).key || '' }}))")
        await x.js(f"chrome.runtime.sendMessage({{ type: 'enqueue', item: {{ kind: 'url', url: '{two}', folder: 'text_encoders', title: 'Twin' }} }})")
        for _ in range(40):
            it = next((i for i in await pop.js(queue) if i.get("url") == two), {})
            if it.get("status") not in (None, "queued"):
                break
            await asyncio.sleep(0.25)
        check(it.get("status") == "error" and "already has a file named model.safetensors" in it.get("error", ""), f"  and a file whose name alone is there isn't said to be yours ({it.get('status')}: {it.get('error')})")
        # (from 1.30.12 on Model Librarian compares the two itself: its "have" counts, also for a folder its lookup doesn't cover, unless it says by_name)
        old, HELLO["version"] = HELLO["version"], "1.30.12"
        ends, plans = [], []
        try:
            await pop.js("chrome.storage.session.set({ looked: 0 }).then(() => chrome.runtime.sendMessage({ type: 'look' }))")
            for by_name in (False, True):
                TWIN["by_name"] = by_name
                plans.append(await x.js(f"chrome.runtime.sendMessage({{ type: 'urlPlan', url: '{two}', folder: 'text_encoders' }}).then((r) => r.status)"))
                await pop.js(f"chrome.storage.local.get({{ queue: [] }}).then(({{ queue }}) => chrome.runtime.sendMessage({{ type: 'remove', key: (queue.find((q) => q.url === '{two}') || {{}}).key || '' }}))")
                await x.js(f"chrome.runtime.sendMessage({{ type: 'enqueue', item: {{ kind: 'url', url: '{two}', folder: 'text_encoders', title: 'Twin' }} }})")
                for _ in range(40):
                    it = next((i for i in await pop.js(queue) if i.get("url") == two), {})
                    if it.get("status") not in (None, "queued"):
                        break
                    await asyncio.sleep(0.25)
                ends.append(it.get("status"))
        finally:
            HELLO["version"], TWIN["by_name"] = old, False
            await pop.js("chrome.storage.session.set({ looked: 0 }).then(() => chrome.runtime.sendMessage({ type: 'look' }))")
        check(plans == ["have", "taken"] and ends == ["have", "error"], f"  and a Model Librarian that compares them is believed, unless it says it's only the name ({plans}; {ends})")
        await ws.close()
        # a page that isn't a repository: no button on HuggingFace's own sections; a name with no repository behind it says so when opened
        ws, c = await M.tab("https://huggingface.co/docs/hub", 1280, 400)
        await c.wait("document.readyState === 'complete'", 10)
        await asyncio.sleep(1.5)
        none = await c.js("!document.getElementById('model-librarian-ext')")
        await ws.close()
        ws, c = await M.tab("https://huggingface.co/sample-org/no-such-repo", 1280, 400)
        x = Own(c)
        await open_panel(x, f"{R}.querySelector('.body .dim')")
        said = await x.js(f"{R}.querySelector('.body').textContent")
        check(none and "No model repository to read here" in said and not await x.js(f"!!{R}.querySelector('.body .err')"),
              f"HuggingFace: no button on the site's own sections, and a page with no model repository behind it says so plainly ({none}; {said[:80]!r})")
        await ws.close()

        # ---- the panel's own "Get the missing ones when I download the model" box: the choice is kept, and the popup's box follows
        ws, c = await M.tab("https://civitai.com/models/3001/aurora-diffusion?modelVersionId=30011")
        x = Own(c)
        box = f"{R}.querySelector('.needs input[type=checkbox]')"
        await open_panel(x, box)
        with_needs = "chrome.storage.local.get({ settings: {} }).then((s) => (s.settings.withNeeds === undefined ? null : s.settings.withNeeds))"

        async def kept_as(want):
            for _ in range(30):
                if await pop.js(with_needs) is want:
                    await asyncio.sleep(0.3)  # (the popup and the panel draw it)
                    return True
                await asyncio.sleep(0.1)
            return False
        was = await x.js(f"{box}.checked")
        await x.js(f"{box}.click()")
        kept = await kept_as(False)
        check(was is True and kept and await x.js(f"{box}.checked") is False and await pop.js("document.getElementById('withNeeds').checked") is False,
              f"the panel's 'Get the missing ones' box, unticked: the choice is kept, and the popup's box follows (kept: {kept})")
        await x.js(f"{box}.click()")
        kept = await kept_as(True)
        check(kept and await x.js(f"{box}.checked") is True and await pop.js("document.getElementById('withNeeds').checked") is True, "  and ticked again")

        # ---- the panel is out of the page's reach: a script on the site can't read it or press its buttons
        check(await c.js("(() => { const h = document.getElementById('model-librarian-ext'); return !!h && h.shadowRoot === null && h.textContent === ''; })()"),
              "the panel is closed to the page's own scripts (they can't read it, or press Download)")

        # ---- the version list, changed from the keyboard (the list keeps the focus): the files follow, and the next click counts
        lst = f"{R}.querySelector('select[data-list=version]')"
        rows = f"[...{R}.querySelectorAll('.file .fn')].map((e) => e.textContent).join(' ')"
        await x.js(f"{lst}.focus(); {lst}.__mine = true; 1")
        await key(c, "ArrowDown", 40)
        await asyncio.sleep(0.5)
        picked, shown = await x.js(f"{lst}.selectedOptions[0].textContent"), await x.js(rows)
        check("NVFP4" in picked and "nvfp4" in shown and "int4" not in shown, f"the version list, changed from the keyboard: the files follow at once ({picked!r}: {shown})")
        check(await x.js(f"{R}.activeElement === {lst} && {lst}.__mine === true"), "  the list keeps the focus (it is still the same list: the arrow keys go on working)")
        before = {i["key"] for i in await pop.js(queue)}
        # (the panel is drawn again between the press and the release: the click still counts)
        at = f"{R}.querySelector('.file button.dl')"
        px, py = await x.js(f"(() => {{ const e = {at}; e.scrollIntoView({{ block: 'nearest' }}); e.__mine = true; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }})()")
        await c.call("Input.dispatchMouseEvent", type="mousePressed", x=px, y=py, button="left", clickCount=1)
        await pop.js("chrome.storage.local.get('conn').then(({ conn }) => chrome.storage.local.set({ conn: { ...conn, asked: Date.now() } })).then(() => 1)")
        await asyncio.sleep(0.5)
        check(await x.js(f"{at}.__mine === true"), "  a redraw waits while a button is being pressed")
        await c.call("Input.dispatchMouseEvent", type="mouseReleased", x=px, y=py, button="left", clickCount=1)
        for _ in range(20):
            new = [i for i in await pop.js(queue) if i["key"] not in before and i.get("kind") != "companion"]
            if new:
                break
            await asyncio.sleep(0.25)
        check(len(new) == 1 and new[0].get("versionId") == 30012, f"  and one click on Download gets that version ({[i.get('file') for i in new]})")
        await x.js(f"{lst}.focus(); 1")
        check(await drawn_again(x, pop) and await x.js(f"{R}.activeElement === {lst}"), "  a download's progress is drawn while the list has the focus (it used to wait until the focus left)")
        # (an open list isn't closed under the mouse: the panel waits until it has closed)
        await x.press(lst)
        await asyncio.sleep(0.5)
        if await x.js(f"(() => {{ try {{ return {lst}.matches(':open'); }} catch {{ return false; }} }})()"):
            waited = not await drawn_again(x, pop, 1.2) and await x.js(f"{lst}.matches(':open')")
            await key(c, "Escape", 27)
            for _ in range(30):
                after = not await x.js(f"!!{R}.querySelector('.panel').__before")
                if after:
                    break
                await asyncio.sleep(0.1)
            check(waited and after, f"  an open list isn't closed by a redraw: the panel is drawn again once the list has closed (waited: {waited}, drawn after: {after})")
        else:
            print("NOTE   the list didn't open in this browser without a window: an open list and a redraw weren't checked")
        await ws.close()

        # ---- CivArchive turned off in Model Librarian's Settings (it answers 409): said plainly, not as an error, and not asked over and over
        ws, c = await M.tab(f"https://civarchive.com/sha256/{SHA}")
        x = Own(c)
        said = f"[...{R}.querySelectorAll('.body div')].find((d) => d.textContent === {json.dumps(CIVARCHIVE_OFF)})"
        await open_panel(x, said)
        check(await x.js(f"{said}.className") == "dim", "CivArchive turned off in Model Librarian: the panel says so, not as an error")
        await asyncio.sleep(17)  # (an error is asked about again after 15 s)
        asked = len(called("POST", "/sm-fetcher/ext/civarchive"))
        check(asked == 1, f"  and it isn't asked again and again (asked {asked} time{'' if asked == 1 else 's'} in 17 s)")
        CIVARCHIVE["off"] = False  # (turned on again in Settings: the panel, opened again, asks)
        await x.js(f"{R}.querySelector('.head .x').click()")
        await open_panel(x, f"[...{R}.querySelectorAll('.body div')].some((d) => d.textContent === 'No live copy to download.')")
        check(len(called("POST", "/sm-fetcher/ext/civarchive")) == 2, "  the panel opened again asks again (the setting may have changed)")
        await ws.close()

        # ---- cancelled while it was being handed to Model Librarian (its answer still on the way): it stays cancelled,
        # and the download Model Librarian started meanwhile is stopped there too (it used to turn back into "downloading")
        HELD.update(version=2, seconds=2.5)
        await pop.js("chrome.runtime.sendMessage({ type: 'enqueue', item: { versionId: 2, fileId: 332, title: 'Paper Lantern — v1', file: 'paper_lantern_v1.safetensors' } })")
        for _ in range(60):
            if called("POST", "/sm-fetcher/ext/download", version_id=2):
                break
            await asyncio.sleep(0.1)
        r = await pop.js("chrome.runtime.sendMessage({ type: 'cancel', key: '2:332' })")
        for _ in range(80):
            if called("POST", "/sm-fetcher/jobs/job-late/cancel"):
                break
            await asyncio.sleep(0.1)
        await asyncio.sleep(0.3)
        it = next((x for x in await pop.js(queue) if x["key"] == "2:332"), {})
        HELD.update(version=None)
        check(bool(r) and r.get("ok") and it.get("status") == "cancelled" and not it.get("jobId") and bool(called("POST", "/sm-fetcher/jobs/job-late/cancel")),
              f"cancelled while it was being handed over: it stays cancelled, and Model Librarian is told to stop it ({it.get('status')}, {it.get('jobId')})")

        # ---- popup: Cancel in Model Librarian; Retry carries on there
        for _ in range(40):
            q = await pop.js(queue)
            item = next((x for x in q if x.get("versionId") == 1), None)
            if item and item["status"] == "downloading":
                break
            await asyncio.sleep(0.25)
        r = await pop.js(f"chrome.runtime.sendMessage({{ type: 'cancel', key: '{item['key']}' }})")
        q = await pop.js(queue)
        check(r.get("ok") and called("POST", f"/sm-fetcher/jobs/{item['jobId']}/cancel") and next(x for x in q if x["key"] == item["key"])["status"] == "cancelled",
              "popup Cancel: cancelled in Model Librarian, and here")
        swws = await M.websockets.connect(sw["webSocketDebuggerUrl"], max_size=None)
        swc = M.CDP(swws)
        # (the worker writes the list every two seconds while it follows the other downloads, and this write isn't under
        # its lock: one of ours that it wrote over is made again, until it has stayed)
        for _ in range(10):
            await swc.js(f"""chrome.storage.local.get({{ queue: [] }}).then(({{ queue }}) => chrome.storage.local.set({{ queue: queue.map((x) => x.key === '{item['key']}'
                ? {{ ...x, status: 'error', jobId: 'job-broken', error: 'Interrupted (ComfyUI restarted)' }} : x) }}))""")
            await asyncio.sleep(0.4)
            it = next(x for x in await pop.js(queue) if x["key"] == item["key"])
            if it["status"] == "error" and it["jobId"] == "job-broken":
                break
        r = await pop.js(f"chrome.runtime.sendMessage({{ type: 'retry', key: '{item['key']}' }})")
        q = await pop.js(queue)
        it = next(x for x in q if x["key"] == item["key"])
        check(r.get("resumed") and called("POST", "/sm-fetcher/jobs/job-broken/retry") and it["status"] == "downloading" and it["jobId"] == "job-resumed",
              f"popup Retry: carried on in Model Librarian ({it['status']}, {it['jobId']}; answered {r})")
        # ---- the popup's list drawn again between a button's press and its release: the click still counts
        gone = await pop.js("(() => { const b = document.querySelector('#queue .item button.link'); b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, b.getAttribute('aria-label')]; })()")
        n = len(await pop.js(queue))
        await pop.call("Input.dispatchMouseEvent", type="mousePressed", x=gone[0], y=gone[1], button="left", clickCount=1)
        await pop.js("document.querySelector('#queue .item button.link').__mine = true; 1")
        await pop.js(NUDGE)
        await asyncio.sleep(0.6)
        same = await pop.js("!!document.querySelector('#queue .item button.link').__mine")
        await pop.call("Input.dispatchMouseEvent", type="mouseReleased", x=gone[0], y=gone[1], button="left", clickCount=1)
        for _ in range(20):
            now = len(await pop.js(queue))
            if now < n:
                break
            await asyncio.sleep(0.1)
        check(same and now == n - 1 and gone[2].startswith("Remove "), f"popup: a list that changes while a button is pressed doesn't lose the click ({n} -> {now}; {gone[2]!r})")
        # ---- a CivitAI image's recipe, opened in ComfyUI. Not offered by a Model Librarian too old to take it
        ws, c = await M.tab("https://civitai.com/images/5001")
        x = Own(c)
        act = f"{R}.querySelector('button[data-act=open]')"
        await open_panel(x, f"/Save as recipe/.test({R}.querySelector('.body').textContent)")
        old = await x.js(f"!!{act}")
        HELLO.update(version="1.29.0")
        await pop.js("chrome.runtime.sendMessage({ type: 'pump' })")
        await x.wait(act, 10)
        await x.press(act)
        await x.wait(f"{R}.querySelector('[data-said=open]')", 10)
        said, link = await x.js(f"{R}.querySelector('[data-said=open]').textContent"), await x.js(f"{R}.querySelector('[data-said=open] a').href")
        HELLO.update(pages=1)
        await x.press(act)
        await x.wait(f"{act}.disabled && {act}.textContent === '✓ Opened in ComfyUI'", 10)
        sent = called("POST", "/sm-fetcher/gallery/open")
        check(not old and "no page of it is open" in said and link.rstrip("/") == M.ML and not await x.js(f"!!{R}.querySelector('[data-said=open]')") and len(sent) == 2
              and sorted(sent[0][3]) == ["from", "name", "recipe"] and sent[0][3]["name"] == "CivitAI image 5001" and sent[0][3]["from"] == "civitai" and sent[0][3]["recipe"].get("schema") == "recipe/1",
              f"Open in ComfyUI: the image's recipe is sent to it; with none of its pages open that is said, with a link ({said[:60]!r}, {[s[3].get('name') for s in sent]})")
        no = await x.js("chrome.runtime.sendMessage({ type: 'openRecipe', url: 'https://example.com/images/1', recipe: {} }).then((r) => r.error)")
        check("Only a CivitAI image" in no, f"  and only a CivitAI image's ({no!r})")
        HELLO.update(version="1.21.0")
        await pop.js("chrome.runtime.sendMessage({ type: 'pump' })")
        await ws.close()
        # ---- the right-click menu is registered
        menu = await swc.js("new Promise((r) => chrome.contextMenus.update('ml-download', {}, () => r(!chrome.runtime.lastError)))")
        check(menu, "right-click: the Download with Model Librarian menu is there")
        # ---- the popup says where Model Librarian comes from when ComfyUI answers with one too old, or without it
        said, link = "document.querySelector('#conn').innerText", "(document.querySelector('#conn .how a') || {}).href"
        HELLO.update(version="1.9.0")
        await pop.js("chrome.runtime.sendMessage({ type: 'pump' })")
        await pop.wait(f"{said}.includes('too old')", 15)
        old = await pop.js(f"({{ text: {said}, link: {link} || '' }})")
        HELLO.update(version="1.21.0", status=404)
        await pop.js("chrome.runtime.sendMessage({ type: 'pump' })")
        await pop.wait(f"{said}.includes('without Model Librarian')", 15)
        none = await pop.js(f"({{ text: {said}, link: {link} || '' }})")
        HELLO.update(status=200)
        await pop.js("chrome.runtime.sendMessage({ type: 'pump' })")
        await pop.wait(f"{said}.includes('Connected')", 15)
        check("To update it: in ComfyUI, open Manager" in old["text"] and old["link"].endswith("/ComfyUI-Model-Librarian")
              and "To get it: in ComfyUI, open Manager" in none["text"] and none["link"].endswith("/ComfyUI-Model-Librarian")
              and not await pop.js("!!document.querySelector('#conn .how')"),
              "popup: where to get or update Model Librarian is said when ComfyUI answers without it or with one too old, and not otherwise")
        await swws.close()
        await pws.close()
    finally:
        edge.terminate()
        subprocess.run(["powershell", "-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -like '*" + os.path.basename(profile) + "*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"], capture_output=True)
        time.sleep(1)
        shutil.rmtree(profile, ignore_errors=True)


async def main():
    fails = 0

    def check(ok, msg):
        nonlocal fails
        print(("PASS " if ok else "FAIL ") + msg)
        fails += 0 if ok else 1
    certs = tempfile.mkdtemp(prefix="ml_media_cert_")
    cert, key = os.path.join(certs, "cert.pem"), os.path.join(certs, "key.pem")
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1",
                    "-subj", "/CN=civitai.com", "-addext", "subjectAltName=DNS:civitai.com,DNS:huggingface.co,DNS:civarchive.com"], check=True, capture_output=True)
    ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    ctx.load_cert_chain(cert, key)
    site_app = web.Application()
    site_app.router.add_route("GET", "/{tail:.*}", sites)
    ml_app = web.Application()
    ml_app.router.add_route("*", "/{tail:.*}", ml)
    runners = []
    try:
        for app, at, port, sslctx in ((site_app, SITES_AT, 443, ctx), (ml_app, "127.0.0.1", M.ML_PORT, None)):
            r = web.AppRunner(app)
            await r.setup()
            await web.TCPSite(r, at, port, ssl_context=sslctx).start()
            runners.append(r)
        await run(check)
    finally:
        for r in runners:
            await r.cleanup()
        shutil.rmtree(certs, ignore_errors=True)
    print("\nFAILED: %d" % fails if fails else "\nALL PASSED")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
