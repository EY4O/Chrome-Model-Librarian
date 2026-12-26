"""End-to-end check of the picture sites being turned on one by one, in headless Edge with the extension, on the staged
sites of tests/e2e_gallery.py (never the real ones).

  - an update from the published version (0.10.0, which had every site from the start) leaves them all on
  - a site turned off in the popup: Chrome's permission goes, its buttons go from the page that is open, its page's
    script is refused, and a page opened after has no script; the other sites stay on
  - turned on again: the buttons are back, on the page already open too
  - with every site off (as after installing): no script on any of them, and the popup lists them all
  - on a site that is off, Save from this page still reads the post (its artist, its tags, full size), from the click on
    the toolbar button alone, and shows no Save button; on Pixiv it says to turn Pixiv on
  - the popup offers to turn on the site you're looking at, and asks Chrome for that site only

Not checked: Chrome's own question when a site is turned on. Only a person can answer it, so the popup's call to it is
looked at, and the answer stood in for.

  python tests/e2e_sites.py

Needs what make_media.py needs (Edge, aiohttp, websockets, openssl, port 443 free on 127.0.0.1).
"""
import asyncio
import json
import os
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
import e2e_gallery as G  # noqa: E402  (its staged sites)
from e2e_util import ROOTS, SITES_AT, own, own_world, staged_ext, turn_on_all  # noqa: E402

X = "https://x.com/inkling_jp/status/1712345678901234567"
POST = "https://danbooru.donmai.us/posts/777"
SAVE = f"{ROOTS}.filter((r) => !r.querySelector('.panel')).map((r) => r.querySelector('button')).find(Boolean)"
ALL = ["pixiv", "x", "deviantart", "danbooru", "gelbooru", "safebooru", "e621", "yandere", "konachan", "pawchive"]


async def sites(request: web.Request):
    if (request.host or "").split(":")[0] == "danbooru.donmai.us" and request.path == "/posts/777":  # (with its list of characters, for + Character)
        return G.html("Post", """<ul class='character-tag-list'><li data-tag-name='lumen_(lantern)'><a href='/posts?tags=lumen_%28lantern%29'>lumen (lantern)</a></li></ul>
            <img id='image' src='https://danbooru.donmai.us/data/sample-0123456789abcdef0123456789abcdef.jpg' width=600 height=800>""")
    return await G.sites(request)


async def run(check):
    profile = tempfile.mkdtemp(prefix="ml_ext_edge_")
    staged_ext(profile)
    rules = ", ".join(f"MAP {h} {SITES_AT}" for h in G.HOSTS)
    edge = subprocess.Popen([M.EDGE, "--headless=new", f"--remote-debugging-port={M.CDP_PORT}", f"--user-data-dir={os.path.join(profile, 'user')}",
                             f"--load-extension={M.EXT}", f"--disable-extensions-except={M.EXT}", "--no-first-run",
                             f"--host-resolver-rules={rules}", "--ignore-certificate-errors", "--window-size=1280,900", "about:blank"])
    try:
        sw = await turn_on_all()
        ext = sw["url"].split("/")[2]
        swws = await M.websockets.connect(sw["webSocketDebuggerUrl"], max_size=None)
        swc = M.CDP(swws)
        ids = "chrome.scripting.getRegisteredContentScripts().then((s) => s.map((x) => x.id).sort())"

        async def popup():
            ws, p = await M.tab(f"chrome-extension://{ext}/popup.html", 380, 1000)
            await p.wait("document.querySelectorAll('#siteList input').length", 10)
            await p.js(f"chrome.runtime.sendMessage({{ type: 'settings', base: '{M.ML}' }}).then(() => 1)")  # (nothing listens there: never a ComfyUI of yours)
            await p.js("document.getElementById('sites').open = true")
            return ws, p

        async def click(p, selector):
            x, y = await p.js(f"(() => {{ const e = document.querySelector({json.dumps(selector)}); e.scrollIntoView({{ block: 'center' }}); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }})()")
            for kind in ("mousePressed", "mouseReleased"):
                await p.call("Input.dispatchMouseEvent", type=kind, x=x, y=y, button="left", clickCount=1)

        async def ticked(p):
            return await p.js("[...document.querySelectorAll('#siteList input:checked')].map((i) => i.dataset.site)")

        async def until(what, want, tries=40):
            got = None
            for _ in range(tries):
                got = await what()
                if want(got):
                    break
                await asyncio.sleep(0.2)
            return got

        async def hover(c):
            await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))")
            await asyncio.sleep(0.3)
            return await own(c).js(f"!!{SAVE} && !{SAVE}.hidden")

        async def page(url):
            ws, c = await M.tab(url, scale=1)
            await c.wait("document.images[0] && document.images[0].complete && document.readyState === 'complete'", 20)
            await asyncio.sleep(0.5)
            return ws, c

        # ---- after the update: everything on
        pws, p = await popup()
        on = await ticked(p)
        check(on == ALL and "all on" in await p.js("document.getElementById('sitesOn').textContent") and await p.js("document.getElementById('sitesAll').hidden"),
              f"an update from the published version leaves every site on, and the popup says so ({len(on)} of 10)")
        dws, d = await page(POST)
        await own(d).wait(SAVE, 15)
        xws, x = await page(X)
        await own(x).wait(SAVE, 15)
        check(await hover(d) and await d.js("!!document.querySelector('.ml-char-add')") and await hover(x), "  the Save button on X and Danbooru, and + Character on Danbooru")

        # ---- one turned off in the popup, with its page open
        await click(p, "[data-site='danbooru']")
        left = await until(lambda: ticked(p), lambda t: "danbooru" not in t)
        gone = await until(lambda: swc.js("chrome.permissions.getAll().then((g) => g.origins.filter((o) => o.includes('donmai')))"), lambda g: not g)
        have = await until(lambda: swc.js(ids), lambda s: "save-danbooru" not in s)
        check(left == [k for k in ALL if k != "danbooru"] and gone == [] and "characters-danbooru" not in have and "save-x" in have and len(have) == 12,
              f"Danbooru turned off in the popup: Chrome's permission for it is given back, all of it, and the others stay on ({gone}, {len(have)} scripts)")
        check(not await d.js("!!document.querySelector('.ml-char-add')") and not await hover(d) and await hover(x), "  its buttons are gone from the page that was open; X's is still there")
        r = await own(d).js("chrome.runtime.sendMessage({ type: 'gallerySave', items: [{ src: 'https://danbooru.donmai.us/data/x.png' }] })")
        check("turned off" in (r or {}).get("error", ""), f"  that page's script is refused from then on ({r})")
        await d.js("window.__old = 1")
        await d.call("Page.reload")
        await d.wait("!window.__old && document.images[0] && document.images[0].complete && document.readyState === 'complete'", 20)
        await asyncio.sleep(0.7)
        # (a tab loaded again may keep the extension's world there, empty: what counts is that none of its scripts ran in it)
        ran = await own_world(d) is not None and await own(d).js(f"!!(window.__mlGallery || window.__mlCharacters || {ROOTS}.length)")
        heard = await swc.js(f"chrome.tabs.query({{}}).then((ts) => Promise.all(ts.map((t) => chrome.tabs.sendMessage(t.id, {{ type: 'galleryItemsFor', src: 'https://danbooru.donmai.us/none' }}).then((r) => r[0].page, () => '')))).then((p) => p.join(' ').trim())")
        check(not ran and "donmai" not in heard, f"  loaded again, none of the extension's scripts run on the page ({ran}, {heard!r})")

        # ---- turned on with its page open (what the popup does once Chrome's question is answered)
        await swc.js("chrome.scripting.unregisterContentScripts({ ids: ['save-x'] }).then(() => 1)")
        x2ws, x2 = await page(X)
        before = await own_world(x2)
        r = await p.js("chrome.runtime.sendMessage({ type: 'siteOn', sites: ['x'] })")
        await own(x2).wait(SAVE, 10)
        check(before is None and "x" in r["on"] and "save-x" in await swc.js(ids) and await hover(x2), "a site turned on with its page open: the Save button is there without loading the page again")
        await x2ws.close()

        # ---- all off, as after installing it
        for key in [k for k in ALL if k != "danbooru"]:
            await p.js(f"chrome.runtime.sendMessage({{ type: 'siteOff', site: '{key}' }})")
        have, granted = await swc.js(ids), await swc.js("chrome.permissions.getAll().then((g) => g.origins.sort())")
        want = sorted(["http://127.0.0.1/*", "http://localhost/*", "https://civitai.com/*", "https://civitai.green/*", "https://civitai.red/*", "https://huggingface.co/*", "https://civarchive.com/*", "https://www.civarchive.com/*"])
        check(have == [] and granted == want and await until(lambda: ticked(p), lambda t: not t) == [] and "none on yet" in await p.js("document.getElementById('sitesOn').textContent"),
              f"all off, as after installing: no script on any of them, and only the model sites and this PC are left ({granted})")
        await xws.close()

        # ---- the popup asks Chrome for the site ticked, and only that (the question itself is a person's to answer)
        await p.js("window.__asked = []; chrome.permissions.request = (q) => { window.__asked.push([navigator.userActivation.isActive, ...q.origins]); return Promise.resolve(false); }; 1")
        await click(p, "[data-site='pixiv']")
        await until(lambda: p.js("document.getElementById('siteMsg').textContent"), bool)
        asked, said = await p.js("window.__asked"), await p.js("document.getElementById('siteMsg').textContent")
        await p.js("document.getElementById('sites').open = false")
        seen = await p.js("document.getElementById('siteMsg').getBoundingClientRect().height > 0")  # (asked from the offer above the closed list, it is said there too)
        await p.js("document.getElementById('sites').open = true")
        check(seen and asked == [[True, "https://www.pixiv.net/*", "https://i.pximg.net/*"]] and "nothing was turned on" in said and await ticked(p) == [],
              f"ticking Pixiv asks Chrome for Pixiv alone, in the click; told no, it stays off and says so ({asked}, {said!r})")
        await click(p, "#sitesAll")
        asked = await until(lambda: p.js("window.__asked"), lambda a: len(a) > 1)
        check(len(asked) == 2 and len(asked[1]) == 1 + 17 and len(set(asked[1])) == 18, f"  Turn all on asks once for all of them ({len(asked[1]) - 1} addresses)")

        # ---- the toolbar button clicked on a site that is off: that click lets the extension into this one page
        bws = await M.websockets.connect(M.cdp_json("/json/version")["webSocketDebuggerUrl"], max_size=None)
        b = M.CDP(bws)

        async def toolbar(url):
            """The page, with the toolbar button clicked on it: its tab's id, and the popup that opened (None: it didn't stay)."""
            ws, c = await page(url)
            here = await c.call("Target.getTargetInfo")
            tabs = (await b.call("Target.getTargets", filter=[{"type": "tab"}]))["targetInfos"]
            tab = next(t for t in tabs if t["url"] == here["targetInfo"]["url"])
            await b.call("Target.activateTarget", targetId=here["targetInfo"]["targetId"])
            await b.call("Extensions.triggerAction", id=ext, targetId=tab["targetId"])
            await asyncio.sleep(1)
            tid = await swc.js("chrome.tabs.query({}).then((ts) => (ts.find((t) => t.url === " + json.dumps(url) + ") || {}).id)")
            pops = [t for t in M.cdp_json("/json/list") if t["url"].endswith("/popup.html") and t["id"] != ptarget]
            return ws, c, tid, pops
        ptarget = (await p.call("Target.getTargetInfo"))["targetInfo"]["targetId"]
        ws, c, tid, pops = await toolbar(X)
        r = await swc.js(f"chrome.tabs.sendMessage({tid or 0}, {{ type: 'galleryPage' }}).then(() => 'a script is there', () => 'no script')")
        got = await p.js(f"chrome.runtime.sendMessage({{ type: 'galleryPage', tabId: {tid or 0} }})")
        it = (got.get("items") or [{}])[0]
        check(r == "no script" and got.get("known") and len(got["items"]) == 1 and "name=orig" in it.get("src", "") and it.get("artist") == "inkling_jp" and it.get("tags") == ["ink", "harbour"],
              f"X is off: Save from this page still reads the post, full size, its artist and tags ({it.get('src')}, {it.get('artist')})")
        await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))")
        await asyncio.sleep(0.3)
        check(await own(c).js(f"!{SAVE}"), "  and puts no Save button on the page")
        if pops:
            pws2 = await M.websockets.connect(pops[0]["webSocketDebuggerUrl"], max_size=None)
            p2 = M.CDP(pws2)
            row = await until(lambda: p2.js("document.getElementById('siteHere').hidden ? '' : document.getElementById('siteHere').innerText.replace(/\\s+/g, ' ')"), bool)
            check("The Save button is off on X" in row and "Turn it on" in row, f"  the popup offers to turn on the site you're looking at ({row!r})")
            await pws2.close()
        else:
            check(False, "  the popup that the toolbar button opens could be looked at")
        await ws.close()
        ws, c, tid, pops = await toolbar("https://www.pixiv.net/en/artworks/555")
        got = await p.js(f"chrome.runtime.sendMessage({{ type: 'galleryPage', tabId: {tid or 0} }})")
        check(got.get("items") == [] and "turn Pixiv on" in got.get("error", ""), f"Pixiv is off: Save from this page says to turn it on, as Pixiv's files need it ({got})")
        for w in (ws, bws, dws, swws, pws):
            await w.close()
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
                    "-subj", "/CN=x.com", "-addext", "subjectAltName=" + ",".join(f"DNS:{h}" for h in G.HOSTS)], check=True, capture_output=True)
    ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    ctx.load_cert_chain(cert, key)
    app = web.Application()
    app.router.add_route("GET", "/{tail:.*}", sites)
    r = web.AppRunner(app)
    await r.setup()
    try:
        await web.TCPSite(r, SITES_AT, 443, ssl_context=ctx).start()
        await run(check)
    finally:
        await r.cleanup()
        shutil.rmtree(certs, ignore_errors=True)
    print("\nFAILED: %d" % fails if fails else "\nALL PASSED")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
