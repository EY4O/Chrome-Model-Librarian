"""End-to-end check of "+ Character" on booru posts, in headless Edge with the extension, on staged copies of Danbooru and
Gelbooru served from 127.0.0.1 (never the real sites), with a made-up character and a fake Model Librarian:

  - a "+ Character" button beside the post's character tag opens the panel, sorted from the post and Danbooru's related tags
  - a tag clicked moves from skip to appearance; Save files it into Model Librarian with a small picture (a general post)
  - a character you have already: the panel offers to add the post as an outfit
  - ComfyUI not running: the character is left in Downloads\\Model Librarian Gallery as <tag> <time>.mlchar.json, and
    the Gallery (beside this repo) files it into a made-up Model Librarian data folder
  - a picture saved from a post: the characters in it you don't have are offered on the page, one of yours by the same
    name in the other order picked to link to, and filed into it (mode "link"); the saved note lists the characters
  - what waited: what the Gallery has filed isn't sent; a character and a CivitAI image's recipe saved while ComfyUI is
    closed are sent once each when it's back, after the browser was closed and opened again, their notes removed and what
    was sent said; one whose answer never came isn't sent twice; and with nothing waiting, no alarm is left
  - Gelbooru: the page's own tag groups and rating
  - CivitAI: a LoRA you have gets "Link to a character", which links it in Model Librarian

  python tests/e2e_characters.py

Needs what make_media.py needs (Edge, aiohttp, websockets, openssl, port 443 free on 127.0.0.1).
"""
import asyncio
import io
import json
import os
import shutil
import ssl
import subprocess
import sys
import tempfile
import time

from aiohttp import web
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "tools", "media"))
import make_media as M  # noqa: E402
from e2e_util import R, ROOTS, SITES_AT, open_panel, own, staged_ext, turn_on_all, worker  # noqa: E402

HOSTS = ["danbooru.donmai.us", "cdn.donmai.us", "gelbooru.com", "img3.gelbooru.com", "civitai.com"]
LORA_MODEL = {"id": 5001, "name": "Aurelia (Lighthouse Tales)", "type": "LORA", "creator": {"username": "sample_artist"}, "modelVersions": [
    {"id": 50011, "name": "v2", "baseModel": "Illustrious", "files": [M.file(501, "aurelia_v2.safetensors", 0.2, ftype="Model")]}]}
LINKED = []    # bodies posted to the fake Model Librarian's /characters/{id}/lora
SEEN = []      # (host, path, query) of every request to the staged sites
POSTED = []    # bodies posted to the fake Model Librarian's /ext/characters
RECIPES = []   # recipes saved into the fake Model Librarian
USED = {}      # what the fake Model Librarian adds to a model you have
DROP = []      # not empty: the next character is saved, and the answer is an error
HAVE = []      # what the fake Model Librarian has
TAG = "aurelia_(lighthouse_tales)"
VALE = {"id": 5151, "rating": "g", "md5": "5151abcd", "file_ext": "jpg", "file_url": "https://cdn.donmai.us/original/b.jpg", "tag_string_artist": "sample_artist",
        "tag_string_character": "vale_lumen", "tag_string_copyright": "nightglass", "tag_string_general": "1girl solo blue_hair scarf",
        "preview_file_url": "https://cdn.donmai.us/preview/b.jpg"}  # (a made-up character, saved; you have her as "Lumen Vale")


def jpeg(color, size=(300, 420)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, "JPEG")
    return out.getvalue()


def html(title, body):
    return web.Response(text=f"<!doctype html><html><head><meta charset='utf-8'><title>{title}</title></head><body style='margin:0;background:#111;color:#ddd'>{body}</body></html>",
                        content_type="text/html")


async def sites(request: web.Request):
    host, path = request.host.split(":")[0], request.path
    SEEN.append((host, path, request.query_string))
    if host == "danbooru.donmai.us":
        if path == "/posts/4242":
            return html("Post", f"""<aside><ul class='character-tag-list'><li class='tag-type-4' data-tag-name='{TAG}'>
                <a class='search-tag' href='/posts?tags={TAG}'>aurelia (lighthouse tales)</a></li></ul></aside>
                <img id='image' src='https://cdn.donmai.us/sample/a.jpg' width=600 height=800>""")
        if path == "/posts/4242.json":
            return web.json_response({"id": 4242, "rating": "g", "tag_string_character": TAG, "tag_string_copyright": "lighthouse_tales",
                                      "tag_string_general": "1girl solo silver_hair white_dress smile lighthouse", "preview_file_url": "https://cdn.donmai.us/preview/a.jpg"})
        if path == "/posts/5151":
            return html("Post", """<aside><ul class='character-tag-list'><li class='tag-type-4' data-tag-name='vale_lumen'>
                <a class='search-tag' href='/posts?tags=vale_lumen'>vale lumen</a></li></ul></aside>
                <img id='image' src='https://cdn.donmai.us/sample/b.jpg' width=600 height=800>""")
        if path == "/posts/5151.json":
            return web.json_response(VALE)
        if path == "/related_tag.json":
            return web.json_response({"post_count": 310, "related_tags": [{"tag": {"name": n}, "frequency": f} for n, f in
                                      (("1girl", 0.95), ("long_hair", 0.8), ("blue_eyes", 0.6), ("straw_hat", 0.45), ("freckles", 0.3), ("smile", 0.7))]})
    if host == "cdn.donmai.us":
        return web.Response(body=jpeg((70, 120, 200)), content_type="image/jpeg")
    if host == "gelbooru.com" and request.query.get("id") == "55":
        return html("Post", """<ul id='tag-list'><li class='tag-type-character'><a href='index.php?page=wiki&s=list&search=lumen'>?</a>
            <a href='index.php?page=post&s=list&tags=lumen_(nightglass)'>lumen (nightglass)</a></li>
            <li class='tag-type-copyright'><a href='index.php?page=post&s=list&tags=nightglass'>nightglass</a></li>
            <li class='tag-type-general'><a href='index.php?page=post&s=list&tags=blue_hair'>blue hair</a></li>
            <li class='tag-type-general'><a href='index.php?page=post&s=list&tags=scarf'>scarf</a></li>
            <li>Rating: General</li></ul>
            <img id='image' src='https://img3.gelbooru.com/samples/ab/cd/sample_x.jpg' width=600 height=800>""")
    if host == "img3.gelbooru.com":
        return web.Response(body=jpeg((40, 40, 120)), content_type="image/jpeg")
    if host == "civitai.com":
        if path.startswith("/api/v1/models/5001"):
            return web.json_response(LORA_MODEL)
        if path == "/images/7001":
            return html("Image", "<h1>An image</h1>")
        if path.startswith("/models/5001"):
            return html("Aurelia", "<h1>Aurelia (Lighthouse Tales)</h1><p>A sample LoRA page.</p>")
    return web.Response(status=404, text="not staged")


async def ml(request: web.Request):
    p = request.path.replace("/api/sm-fetcher", "/sm-fetcher")
    if p == "/sm-fetcher/ext/hello":
        return web.json_response({"app": "model-librarian", "version": "1.24.0", "models_root": "D:\\ComfyUI\\models", "free_bytes": 1 << 40,
                                  "civitai_key": True, "active_downloads": 0, "system": M.SYSTEM})
    if p == "/sm-fetcher/ext/lookup":
        b = await request.json()
        return web.json_response({"versions": {str(v): ({"status": "have", "folder": "loras", "rel": "chars/aurelia_v2.safetensors", **USED} if v == 50011 else {"status": "missing"})
                                               for v in b.get("version_ids") or []}, "hashes": {}, "models": {}})
    if p.startswith("/sm-fetcher/characters/") and p.endswith("/lora") and request.method == "POST":
        b = await request.json()
        LINKED.append((p.split("/")[3], b))
        return web.json_response({"character": {"id": p.split("/")[3], "name": "Aurelia", "lora": {"name": b["name"], "trigger": ["aurelia_lt"]}}})
    if p == "/sm-fetcher/ext/characters" and request.method == "GET":
        return web.json_response({"characters": HAVE})
    if p == "/sm-fetcher/ext/characters" and request.method == "POST":
        b = await request.json()
        POSTED.append(b)
        c = b["character"]
        if DROP and DROP[0] == "refuse":  # (as with a character list from a newer version)
            DROP.clear()
            return web.json_response({"error": "went wrong: a newer list"}, status=400)
        if DROP:
            DROP.clear()
            HAVE.append({"id": "chr_00000077", "tag": c["tag"], "name": c["name"], "outfits": [c["outfit"]["name"]], "has_image": False})
            return web.json_response({"error": "went wrong after saving"}, status=500)
        if c.get("mode") == "link":
            return web.json_response({"character": {"id": c["target"], "name": "Lumen Vale"}, "created": False})
        if c.get("mode") == "outfit" and any(h["tag"] == c["tag"] for h in HAVE):  # (the same outfit again: once)
            return web.json_response({"character": {"id": next(h["id"] for h in HAVE if h["tag"] == c["tag"]), "name": c["name"]}, "created": False})
        HAVE.append({"id": "chr_00000001", "tag": c["tag"], "name": c["name"], "outfits": [c["outfit"]["name"]], "has_image": bool(b.get("picture"))})
        return web.json_response({"character": {"id": "chr_00000001", "name": c["name"]}, "created": True})
    if p == "/sm-fetcher/recipe/analyze":
        b = await request.json()
        return web.json_response({"recipe": {"schema": "recipe/1", "title": "A lighthouse", "created": None, "prompt": {"positive": "a lighthouse"}, "source": {"url": b["url"], "site": "civitai"}},
                                  "thumb": None, "items": []})
    if p == "/sm-fetcher/recipes" and request.method == "GET":
        return web.json_response({"recipes": [{"id": "0" * 12, "source_url": r["source"]["url"], "created": r["created"]} for r in RECIPES]})
    if p == "/sm-fetcher/recipes" and request.method == "POST":
        RECIPES.append((await request.json())["recipe"])
        return web.json_response({"recipe": RECIPES[-1]})
    return web.json_response({"error": "not here"}, status=404)


# (the panel is out of the page's reach, so a script on the site can't press Save in it: the checks look at it as the extension's own script does)
PANEL = f"{ROOTS}.find((r) => r.querySelector('.panel'))"


async def run(check, downloads):
    profile = tempfile.mkdtemp(prefix="ml_ext_edge_")
    os.makedirs(os.path.join(profile, "Default"))
    with open(os.path.join(profile, "Default", "Preferences"), "w") as f:
        json.dump({"download": {"default_directory": downloads, "prompt_for_download": False}, "savefile": {"default_directory": downloads}}, f)
    staged_ext(profile)
    rules = ", ".join(f"MAP {h} {SITES_AT}" for h in HOSTS)

    def opened():
        return subprocess.Popen([M.EDGE, "--headless=new", f"--remote-debugging-port={M.CDP_PORT}", f"--user-data-dir={profile}",
                                 f"--load-extension={M.EXT}", f"--disable-extensions-except={M.EXT}", "--no-first-run",
                                 f"--host-resolver-rules={rules}", "--ignore-certificate-errors", "--window-size=1280,900", "about:blank"])

    async def popup(ext_id):  # (once the browser is up)
        for _ in range(80):
            try:
                M.cdp_json("/json/list")
                break
            except OSError:
                await asyncio.sleep(0.25)
        ws, c = await M.tab(f"chrome-extension://{ext_id}/popup.html", 380, 1000)
        await c.wait("document.readyState === 'complete' && globalThis.chrome && chrome.storage", 10)
        return await worker(), ws, c
    edge = opened()
    folder = os.path.join(downloads, "Model Librarian Gallery")

    async def panel_text(c, want, timeout=20):
        t = time.time()
        while time.time() - t < timeout:
            txt = await own(c).js(f"(() => {{ const r = {PANEL}; return r ? r.querySelector('.panel').innerText : ''; }})()")
            if want.lower() in (txt or "").lower():  # (the group names are shown in capitals)
                return txt
            await asyncio.sleep(0.25)
        print("   (the panel says:", (txt or "")[:400].replace("\n", " | "), ")")
        return txt or ""

    async def click(c, selector):
        await own(c).js(f"{PANEL}.querySelector({json.dumps(selector)}).click()")

    try:
        sw = await turn_on_all()
        ext_id = sw["url"].split("/")[2]
        pws, pop = await M.tab(f"chrome-extension://{ext_id}/popup.html", 380, 1000)
        await pop.wait("document.readyState === 'complete'", 10)
        await pop.js(f"chrome.runtime.sendMessage({{ type: 'settings', base: '{M.ML}' }})")  # (the fake Model Librarian, never yours)

        # ---- Danbooru: the button, the panel, a tag moved, Save -> Model Librarian
        ws, c = await M.tab("https://danbooru.donmai.us/posts/4242", scale=1)
        await c.wait("document.querySelector('.ml-char-add')", 20)
        check(await c.js("document.querySelector('.character-tag-list li .ml-char-add').textContent") == "+ Character",
              "Danbooru: a + Character button beside the character tag")
        await c.js("document.querySelector('.ml-char-add').click()")
        txt = await panel_text(c, "Appearance")
        check("Aurelia" in txt and "long hair" in txt and "80%" in txt and "310 solo posts" in txt,
              "  the panel: the character, its look from Danbooru's related tags with how often each tag is on its posts")
        check(any(h == "danbooru.donmai.us" and p == "/related_tag.json" and "solo rating:g" in q for h, p, q in SEEN),
              "  Danbooru asked for the character's solo, general posts")
        order = await own(c).js(f"[...{PANEL}.querySelectorAll('.chip')].map((b) => b.className.split(' ')[1] + ':' + b.firstChild.textContent).join('|')")
        check("appearance:long hair" in order and "outfit:straw hat" in order and "outfit:white dress" in order and "skip:freckles" in order and "skip:smile" in order,
              f"  sorted: hair and eyes in appearance, the hat and dress in outfit, the smile skipped ({order[:160]}…)")
        keys = await own(c).js(f"""(() => {{ window.__keys = 0; document.addEventListener('keydown', () => window.__keys++);
            const i = {PANEL}.querySelector('input[data-field]'); i.dispatchEvent(new KeyboardEvent('keydown', {{ key: 'a', bubbles: true, composed: true }}));
            return window.__keys; }})()""")
        check(keys == 0, "  keys typed in the panel don't reach the page (its own shortcuts)")
        check(await c.js("[...document.querySelectorAll('*')].every((e) => !e.shadowRoot)"), "  the panel is closed to the page's own scripts (they can't press Save in it)")
        if os.environ.get("ML_E2E_SHOTS"):  # a look at the panel (a folder to save it in)
            await M.shot(c, os.path.join(os.environ["ML_E2E_SHOTS"], "characters-panel.png"))
        await own(c).js(f"[...{PANEL}.querySelectorAll('.chip')].find((b) => b.firstChild.textContent === 'freckles').click()")
        moved = await own(c).js(f"[...{PANEL}.querySelectorAll('.chip')].find((b) => b.firstChild.textContent === 'freckles').className")
        check("appearance" in moved, "  a skipped tag clicked moves to appearance")
        await click(c, '[data-act="save"]')
        txt = await panel_text(c, "Model Librarian.")
        check("Added to your characters in Model Librarian" in txt, "  Save: added to your characters in Model Librarian")
        b = POSTED[-1] if POSTED else {}
        ch = b.get("character") or {}
        check(ch.get("tag") == TAG and ch.get("name") == "Aurelia" and ch.get("series") == "Lighthouse Tales" and "freckles" in ch.get("appearance", [])
              and ch.get("outfit") == {"name": "default", "tags": ["straw hat", "white dress"]} and ch.get("mode") == "outfit"
              and ch.get("source", {}).get("url") == "https://danbooru.donmai.us/posts/4242",
              f"  what Model Librarian got: the tag, name, series, appearance, the outfit, the post ({ch.get('appearance')})")
        pic = b.get("picture") or ""
        check(pic.startswith("data:image/webp;base64,") and len(pic) < 60000, f"  with a small WebP picture of the post ({len(pic)} characters)")
        check(await c.js("document.querySelector('.ml-char-add').textContent") == "✓ Character", "  the tag's button says it's done")

        # ---- the same character again: the post as an outfit
        await click(c, '[data-act="close"]')
        await c.js("document.querySelector('.ml-char-add').click()")
        txt = await panel_text(c, "Add as outfit")
        check("Add as outfit to Aurelia" in txt and await own(c).js(f"{PANEL}.querySelector('[data-field=outfitName]').value") == "post 4242",
              "  a character you have: Add as outfit to it, named after the post")
        await click(c, '[data-act="close"]')
        await ws.close()

        # ---- a picture saved from a post: its characters you don't have offered there, one of yours by name linked
        HAVE.append({"id": "chr_00000009", "tag": "", "name": "Lumen Vale", "aliases": [], "series": "", "outfits": [], "has_image": False})
        ws, c = await M.tab("https://danbooru.donmai.us/posts/5151", scale=1)
        await c.wait("document.querySelector('.ml-char-add')", 20)
        r = await pop.js("""(async () => { const [t] = await chrome.tabs.query({ url: "https://danbooru.donmai.us/posts/5151" });
            const g = await chrome.runtime.sendMessage({ type: "galleryPage", tabId: t.id });
            return chrome.runtime.sendMessage({ type: "gallerySave", items: g.items, tabId: t.id }); })()""")
        check(bool(r and r.get("saved") == 1), f"saved from a post ({r})")
        offer = ""
        for _ in range(60):
            offer = await own(c).js(f"(() => {{ const o = ({PANEL})?.querySelector('.offer'); return o && !o.hidden ? o.innerText : ''; }})()") or ""
            if offer:
                break
            await asyncio.sleep(0.25)
        check("Vale Lumen isn't one of your characters yet" in offer, f"  the page offers the character you don't have ({offer[:80]!r})")
        notes = [x for x in os.listdir(folder) if x.endswith(".mlg.json")] if os.path.isdir(folder) else []
        note = {}
        if notes:
            with open(os.path.join(folder, notes[0]), encoding="utf-8") as f:
                note = json.load(f)
        nc = (note.get("characters") or [{}])[0]
        check(nc.get("tag") == "vale_lumen" and nc.get("name") == "Vale Lumen" and nc.get("series") == "Nightglass" and "blue hair" in nc.get("appearance", []),
              f"  the saved note lists the post's characters, each as + Character would file it ({nc})")
        if os.environ.get("ML_E2E_SHOTS"):
            await M.shot(c, os.path.join(os.environ["ML_E2E_SHOTS"], "characters-offer.png"))
        await own(c).js(f"{PANEL}.querySelector('[data-act=\"offer-open\"]').click()")
        txt = await panel_text(c, "Link to one of yours")
        if os.environ.get("ML_E2E_SHOTS"):
            await M.shot(c, os.path.join(os.environ["ML_E2E_SHOTS"], "characters-link.png"))
        pressed = await own(c).js(f"[...{PANEL}.querySelectorAll('.pick[aria-pressed=true]')].map((b) => b.innerText).join('|')")
        check("Lumen Vale" in (pressed or "") and "the name stays yours" in txt, f"  Add or link: yours by the same name in the other order, picked ({pressed!r})")
        n = len(POSTED)
        await click(c, '[data-act="save"]')
        txt = await panel_text(c, "Model Librarian.")
        ch = (POSTED[-1] if len(POSTED) > n else {}).get("character") or {}
        check(ch.get("mode") == "link" and ch.get("target") == "chr_00000009" and ch.get("tag") == "vale_lumen" and "Added to your character in Model Librarian" in txt,
              f"  filed into yours: mode link, its id ({ch.get('mode')}, {ch.get('target')})")
        await ws.close()
        for x in os.listdir(folder):  # (the saved picture is the Gallery's business, not this test's)
            os.remove(os.path.join(folder, x))

        # ---- ComfyUI not running: left for the Gallery
        await pop.js("chrome.runtime.sendMessage({ type: 'settings', base: 'http://127.0.0.1:8219' })")  # (nothing there)
        HAVE.clear()
        ws, c = await M.tab("https://danbooru.donmai.us/posts/4242", scale=1)
        await c.wait("document.querySelector('.ml-char-add')", 20)
        await c.js("document.querySelector('.ml-char-add').click()")
        await panel_text(c, "Appearance", 40)
        n = len(POSTED)
        await click(c, '[data-act="save"]')
        txt = await panel_text(c, "Kept until ComfyUI is running", 40)
        check("Kept until ComfyUI is running" in txt and len(POSTED) == n, "ComfyUI not running: kept, and left for the Gallery; nothing sent")
        left = [x for x in (os.listdir(folder) if os.path.isdir(folder) else []) if x.endswith(".mlchar.json")]
        check(len(left) == 1 and left[0].startswith(TAG + " "), f"  in Downloads\\Model Librarian Gallery as <tag> <time>.mlchar.json ({left})")
        if left:
            with open(os.path.join(folder, left[0]), encoding="utf-8") as f:
                note = json.load(f)
            check(note.get("v") == 1 and note["character"]["tag"] == TAG and str(note.get("picture", "")).startswith("data:image/webp;base64,"),
                  "  the file: the character and its picture")
            gallery = os.path.join(os.path.dirname(os.path.dirname(HERE)), "Model-Librarian-Gallery")
            try:
                sys.path.insert(0, gallery)
                from mlgallery import charfiles  # the Gallery's own code
            except Exception as e:
                print(f"skip: the Gallery's pickup ({e})")
                charfiles = None
            if charfiles:
                mld = tempfile.mkdtemp(prefix="ml_data_")  # a made-up Model Librarian data folder
                with open(os.path.join(mld, "registry.json"), "w") as f:
                    f.write("{}")
                filed = charfiles.pickup(mld, folder)
                with open(os.path.join(mld, "characters.json"), encoding="utf-8") as f:
                    got = json.load(f)["characters"]
                check(filed == 1 and got[0]["name"] == "Aurelia" and got[0]["image"] and not [x for x in os.listdir(folder) if x.endswith(".mlchar.json")],
                      "  the Gallery files it into Model Librarian's characters.json, with its picture, and removes the file")
                shutil.rmtree(mld, ignore_errors=True)
        await ws.close()

        # ---- Gelbooru: the page's tag groups and rating
        await pop.js(f"chrome.runtime.sendMessage({{ type: 'settings', base: '{M.ML}' }})")
        ws, c = await M.tab("about:blank", scale=1)
        await c.call("Page.navigate", url="https://gelbooru.com/index.php?page=post&s=view&id=55")
        await c.wait("document.querySelector('.ml-char-add')", 20)
        await c.js("document.querySelector('.ml-char-add').click()")
        txt = await panel_text(c, "Appearance", 30)
        check("Lumen" in txt and "blue hair" in txt, "Gelbooru: the character from the page's tags")
        await click(c, '[data-act="save"]')
        txt = await panel_text(c, "Model Librarian.", 30)
        ch = (POSTED[-1] if POSTED else {}).get("character") or {}
        check(ch.get("tag") == "lumen_(nightglass)" and ch.get("series") == "Nightglass" and ch.get("source", {}).get("site") == "gelbooru"
              and "blue hair" in ch.get("appearance", []) and "scarf" in ch.get("outfit", {}).get("tags", [])
              and str(POSTED[-1].get("picture", "")).startswith("data:image/webp"),
              f"  filed with the series, the site, its tags, and a picture (Rating: General) ({ch.get('appearance')}, {ch.get('outfit')})")
        await ws.close()

        # ---- what waited for ComfyUI is sent when it's back
        async def kept(c, key):
            return await c.js(f"chrome.storage.local.get({{ {key}: null }}).then((s) => s.{key})")
        off, on = (f"chrome.runtime.sendMessage({{ type: 'settings', base: '{b}' }})" for b in ("http://127.0.0.1:8219", M.ML))
        for _ in range(120):
            if not await kept(pop, "waiting"):
                break
            await asyncio.sleep(0.25)
        check(await kept(pop, "waiting") in (None, []) and not await kept(pop, "delivered") and [b["character"]["tag"] for b in POSTED].count(TAG) == 1,
              f"what the Gallery filed meanwhile isn't sent as well ({[b['character']['tag'] for b in POSTED]})")
        await pop.js(off)
        HAVE.clear()
        POSTED.clear()
        ws, c = await M.tab("https://danbooru.donmai.us/posts/4242", scale=1)
        await c.wait("document.querySelector('.ml-char-add')", 20)
        await c.js("document.querySelector('.ml-char-add').click()")
        await panel_text(c, "Appearance", 40)
        await click(c, '[data-act="save"]')
        await panel_text(c, "Kept until ComfyUI is running", 40)
        await ws.close()
        ws, c = await M.tab("https://civitai.com/images/7001", scale=1)
        later = f"{R}.querySelector('button[data-act=recipe]')"
        await open_panel(own(c), f"!!{later}")
        await own(c).press(later)
        await own(c).wait(f"{later}.textContent === '✓ Recipe saved for later'", 15)
        await ws.close()
        await pop.wait("!document.getElementById('waits').hidden", 10)
        said, alarm = await pop.js("document.getElementById('waits').textContent"), await pop.js("chrome.alarms.get('pump').then((a) => a && a.periodInMinutes)")
        notes = sorted(x.split(" ")[0] for x in os.listdir(folder))
        check(said == "Waiting for ComfyUI: 1 character and 1 recipe: Aurelia, CivitAI image 7001" and alarm == 2 and len(notes) == 2 and not POSTED,
              f"ComfyUI closed: a character and a recipe wait, and the popup says so ({said!r}, looked for every {alarm} min, {notes})")
        await pop.js(f"chrome.storage.local.get('settings').then((s) => chrome.storage.local.set({{ settings: {{ ...s.settings, base: '{M.ML}' }} }}))")  # (it's back once the browser is)
        ews, e = await M.tab("edge://extensions/")  # (without developer mode, an extension from a folder is turned off when the browser starts again)
        await e.wait("globalThis.chrome && chrome.developerPrivate", 10)
        await e.js("chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })")
        await ews.close()
        bws = await M.websockets.connect(M.cdp_json("/json/version")["webSocketDebuggerUrl"], max_size=None)
        await M.CDP(bws).call("Browser.close")
        edge.wait(20)
        for _ in range(20):  # (all of it: a new one started while the old one still closes would only be handed to that)
            n = subprocess.run(["powershell", "-NoProfile", "-Command", "@(Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -like '*" + os.path.basename(profile) + "*' }).Count"],
                               capture_output=True, text=True).stdout.strip()
            if n == "0":
                break
            await asyncio.sleep(0.5)
        edge = opened()
        sw, pws, pop = await popup(ext_id)
        for _ in range(160):
            if POSTED and RECIPES and not await kept(pop, "waiting"):
                break
            await asyncio.sleep(0.25)
        for _ in range(2):
            await pop.js("chrome.runtime.sendMessage({ type: 'pump' })")
        await asyncio.sleep(1.5)
        told = await kept(pop, "delivered") or {}
        said, alarm = await pop.js("document.getElementById('waits').textContent"), await pop.js("chrome.alarms.get('pump').then((a) => !!a)")
        left = await pop.js("chrome.storage.local.get(null).then((s) => Object.keys(s).filter((k) => k.startsWith('waits-')))")
        check(len(POSTED) == 1 and POSTED[0]["character"]["tag"] == TAG and str(POSTED[0]["picture"]).startswith("data:image/webp") and len(RECIPES) == 1
              and RECIPES[0]["source"]["url"] == "https://civitai.com/images/7001" and isinstance(RECIPES[0]["created"], int),
              f"  the browser closed and opened again, ComfyUI back: each is sent, once ({len(POSTED)} characters, {len(RECIPES)} recipes)")
        check(told.get("text") == "1 character and 1 recipe: Aurelia, CivitAI image 7001." and "Sent to Model Librarian (" in said and os.listdir(folder) == [] and not left and not alarm,
              f"  what was sent is said, the Gallery's notes are gone, and with nothing waiting no alarm is left ({said!r}, {os.listdir(folder)}, {left}, {alarm})")
        # saved, but the answer was an error: known again, not sent twice
        await pop.js(off)
        HAVE[:] = [{"id": "chr_00000001", "tag": "someone_else", "name": "Someone", "outfits": [], "has_image": False}]
        POSTED.clear()
        ws, c = await M.tab("https://danbooru.donmai.us/posts/4242", scale=1)
        await c.wait("document.querySelector('.ml-char-add')", 20)
        await c.js("document.querySelector('.ml-char-add').click()")
        await panel_text(c, "Appearance", 40)
        await click(c, '[data-act="save"]')
        await panel_text(c, "Kept until ComfyUI is running", 40)
        await ws.close()
        DROP.append(1)
        await pop.js(on)
        await pop.wait("/Aurelia is tried again soon: went wrong/.test(document.getElementById('waits').textContent)", 40)
        await pop.js("chrome.storage.local.get('waiting').then((s) => chrome.storage.local.set({ waiting: s.waiting.map((w) => ({ ...w, next: 0 })) }))")
        await pop.js("chrome.runtime.sendMessage({ type: 'pump' })")
        for _ in range(100):
            if not await kept(pop, "waiting"):
                break
            await asyncio.sleep(0.25)
        check([h["tag"] for h in HAVE].count(TAG) == 1 and not await kept(pop, "waiting"), f"  saved, though the answer said otherwise: there once ({len(POSTED)} sent, {[h['tag'] for h in HAVE]})")
        # refused once its note was gone: it's the only copy, so it's kept and tried again. And a download that now has the
        # note's number, but isn't the note, is nobody's to delete
        await pop.js(off)
        HAVE.clear()
        POSTED.clear()
        ws, c = await M.tab("https://danbooru.donmai.us/posts/4242", scale=1)
        await c.wait("document.querySelector('.ml-char-add')", 20)
        await c.js("document.querySelector('.ml-char-add').click()")
        await panel_text(c, "Appearance", 40)
        await click(c, '[data-act="save"]')
        await panel_text(c, "Kept until ComfyUI is running", 40)
        await ws.close()
        yours = await pop.js("chrome.downloads.download({ url: 'data:text/plain,yours', filename: 'yours.txt' })")
        await pop.js(f"chrome.storage.local.get('waiting').then((s) => chrome.storage.local.set({{ waiting: s.waiting.map((w) => ({{ ...w, file: {yours} }})) }}))")
        DROP.append("refuse")
        await pop.js(on)
        await pop.wait("/Aurelia is tried again soon: went wrong/.test(document.getElementById('waits').textContent)", 40)
        body = await pop.js("chrome.storage.local.get(null).then((s) => Object.keys(s).filter((k) => k.startsWith('waits-')).length)")
        await pop.js("chrome.storage.local.get('waiting').then((s) => chrome.storage.local.set({ waiting: s.waiting.map((w) => ({ ...w, next: 0 })) }))")
        await pop.js("chrome.runtime.sendMessage({ type: 'pump' })")
        for _ in range(100):
            if not await kept(pop, "waiting"):
                break
            await asyncio.sleep(0.25)
        listed = await pop.js(f"chrome.downloads.search({{ id: {yours} }}).then((d) => d.length)")
        check(body == 1 and [h["tag"] for h in HAVE] == [TAG] and not await kept(pop, "waiting"), f"  refused: kept, and sent when it's tried again ({[h['tag'] for h in HAVE]})")
        check(os.path.exists(os.path.join(downloads, "yours.txt")) and listed == 1, "  a file of yours that got the note's number in Chrome's list isn't touched")
        for x in os.listdir(folder):
            os.remove(os.path.join(folder, x))

        # ---- CivitAI: a LoRA you have, linked to a character
        HAVE[:] = [{"id": "chr_00000001", "tag": TAG, "name": "Aurelia", "outfits": ["default"], "has_image": True}]
        ws, c = await M.tab("https://civitai.com/models/5001/aurelia", scale=1)
        link = f"[...{R}.querySelectorAll('button')].find((b) => b.textContent === 'Link to a character')"
        await open_panel(own(c), f"!!({link})")
        check(await own(c).js(f"!!({link})"), "CivitAI: a LoRA you have offers Link to a character")
        used = f"({R}.querySelector('.used') || {{}}).textContent || ''"
        none = await own(c).js(used)
        await own(c).js(f"{link}.click()")
        await own(c).wait(f"{R}.querySelector('select.pick')", 15)
        await own(c).js(f"(() => {{ const s = {R}.querySelector('select.pick'); s.value = 'chr_00000001'; s.dispatchEvent(new Event('change')); }})()")
        await own(c).wait(f"{R}.querySelector('.link .ok')", 15)
        said = await own(c).js(f"{R}.querySelector('.link').textContent")
        check(LINKED == [("chr_00000001", {"name": "chars/aurelia_v2.safetensors"})] and "Aurelia's LoRA" in said,
              f"  linked in Model Librarian by its file in your library ({LINKED}, {said})")
        await ws.close()
        USED["pictures"] = {"n": 340, "last": 1766600000, "s": 0.7}
        ws, c = await M.tab("https://civitai.com/models/5001/aurelia", scale=1)
        await open_panel(own(c), f"!!({link})")
        said = await own(c).js(used)
        check(none == "" and said == "In 340 of your pictures, usually at 0.7", f"  a model you have: how many of your pictures used it, only when Model Librarian says so ({none!r}, {said!r})")
        if os.environ.get("ML_E2E_SHOTS"):
            await M.shot(c, os.path.join(os.environ["ML_E2E_SHOTS"], "used-in.png"))
        await ws.close()

        # ---- the right-click menu is registered
        swws = await M.websockets.connect(sw["webSocketDebuggerUrl"], max_size=None)
        swc = M.CDP(swws)
        menu = await swc.js("new Promise((r) => chrome.contextMenus.update('ml-characters', {}, () => r(!chrome.runtime.lastError)))")
        check(menu, "right-click: Add characters from this post is there")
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
    downloads = tempfile.mkdtemp(prefix="ml_chars_dl_")
    cert, key = os.path.join(certs, "cert.pem"), os.path.join(certs, "key.pem")
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1",
                    "-subj", "/CN=danbooru.donmai.us", "-addext", "subjectAltName=" + ",".join(f"DNS:{h}" for h in HOSTS)], check=True, capture_output=True)
    ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    ctx.load_cert_chain(cert, key)
    site_app, ml_app = web.Application(), web.Application()
    site_app.router.add_route("GET", "/{tail:.*}", sites)
    ml_app.router.add_route("*", "/{tail:.*}", ml)
    runners = []
    try:
        for app, at, port, sslctx in ((site_app, SITES_AT, 443, ctx), (ml_app, "127.0.0.1", M.ML_PORT, None)):
            r = web.AppRunner(app)
            await r.setup()
            runners.append(r)
            await web.TCPSite(r, at, port, ssl_context=sslctx).start()
        await run(check, downloads)
    finally:
        for r in runners:
            await r.cleanup()
        shutil.rmtree(certs, ignore_errors=True)
        shutil.rmtree(downloads, ignore_errors=True)
    print("\nFAILED: %d" % fails if fails else "\nALL PASSED")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
