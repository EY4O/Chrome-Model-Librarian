"""Shared by the end-to-end checks (each has put tools/media on the path for make_media before importing this)."""
import asyncio
import json
import os
import shutil
import time
import urllib.request

import make_media as M

# The suites run side by side (tools/check.py), each in a lane of its own: the staged sites on an address of this PC's
# own (127.0.0.1, .2, .3: all of them loopback, so each has a port 443), a DevTools port, and a port for Model
# Librarian. Run by itself, a suite is in lane 0.
LANE = int(os.environ.get("ML_LANE") or 0)
SITES_AT = f"127.0.0.{1 + LANE}"
M.CDP_PORT += LANE
M.ML_PORT += LANE
M.ML = f"http://127.0.0.1:{M.ML_PORT}"


# The picture sites are turned on one by one, and only a person can say yes to Chrome's question. What a check can do is
# what an update from the published version does: that one had them all as host permissions, and Chrome leaves those on.
# So a suite that needs them starts the browser with staged_ext(), and then updates it with turn_on_all().
HOSTS_0_10 = ["https://www.pixiv.net/*", "https://x.com/*", "https://twitter.com/*", "https://mobile.twitter.com/*", "https://www.deviantart.com/*", "https://danbooru.donmai.us/*",
              "https://gelbooru.com/*", "https://safebooru.org/*", "https://yande.re/*", "https://konachan.com/*", "https://konachan.net/*", "https://e621.net/*", "https://*.donmai.us/*",
              "https://*.gelbooru.com/*", "https://e926.net/*", "https://static1.e621.net/*", "https://static1.e926.net/*", "https://pawchive.pw/*", "https://i.pximg.net/*"]


def copied_ext(folder):
    """A copy of the extension in this folder, which looks for ComfyUI on a port nothing listens on until it's told which
    one: a ComfyUI of yours that is running is never asked anything. M.EXT is it from here on."""
    src, M.EXT = M.EXT, os.path.join(folder, "ext")
    os.makedirs(M.EXT)
    for f in ("background.js", "popup.html", "popup.css", "popup.js", "offscreen.html", "offscreen.js", "manifest.json"):
        shutil.copy(os.path.join(src, f), M.EXT)
    for d in ("content", "lib", "icons"):
        shutil.copytree(os.path.join(src, d), os.path.join(M.EXT, d))
    path = os.path.join(M.EXT, "lib", "comfy.js")
    with open(path, encoding="utf-8") as f:
        script = f.read()
    ports = "DEFAULT_PORTS = [8188, 8000, 8189]"
    assert ports in script
    with open(path, "w", encoding="utf-8") as f:
        f.write(script.replace(ports, "DEFAULT_PORTS = [9]"))
    return M.EXT


def staged_ext(folder):
    """copied_ext, its manifest with 0.10.0's version and host permissions."""
    copied_ext(folder)
    path = os.path.join(M.EXT, "manifest.json")
    with open(path, encoding="utf-8") as f:
        now = f.read()
    was = json.loads(now)
    was["version"], was["host_permissions"] = "0.10.0", was["host_permissions"] + HOSTS_0_10
    with open(path, "w", encoding="utf-8") as f:
        json.dump(was, f)
    staged_ext.now = now
    return M.EXT


async def turn_on_all():
    """The staged extension updated to the one being checked, with every picture site on. Its worker."""
    old = await worker()
    with open(os.path.join(M.EXT, "manifest.json"), "w", encoding="utf-8") as f:
        f.write(staged_ext.now)
    ws = await M.websockets.connect(old["webSocketDebuggerUrl"], max_size=None)
    try:
        await asyncio.wait_for(M.CDP(ws).js("chrome.runtime.reload()"), 3)
    except Exception:  # noqa: BLE001 (the worker is gone before it answers)
        pass
    finally:
        await ws.close()
    want = json.loads(staged_ext.now)["version"]
    for _ in range(40):
        await asyncio.sleep(0.25)
        sw = await worker()
        ws = await M.websockets.connect(sw["webSocketDebuggerUrl"], max_size=None)
        try:
            if await asyncio.wait_for(M.CDP(ws).js("chrome.scripting.getRegisteredContentScripts().then((s) => chrome.runtime.getManifest().version + ' ' + s.length)"), 5) == f"{want} 14":
                return sw
        except Exception:  # noqa: BLE001 (the old one, going, or the new one, coming)
            pass
        finally:
            await ws.close()
    raise RuntimeError("the extension wasn't updated, or its sites aren't on")


async def worker(tries=80):
    """The extension's own service worker, once it's up. Found by its name: a browser's built-in extensions may have a
    background.js of their own (Edge 159 has one), and theirs isn't the one to talk to."""
    with open(os.path.join(M.EXT, "manifest.json"), encoding="utf-8") as f:
        name = json.load(f)["name"]
    for _ in range(tries):
        try:
            found = [t for t in M.cdp_json("/json/list") if t["type"] == "service_worker" and t["url"].endswith("/background.js")]
        except OSError:
            found = []
        for t in found:
            try:
                ws = await M.websockets.connect(t["webSocketDebuggerUrl"], max_size=None)
                try:
                    if await asyncio.wait_for(M.CDP(ws).js("chrome.runtime.getManifest().name"), 5) == name:  # (one still starting may never answer)
                        return t
                finally:
                    await ws.close()
            except Exception:  # (not ready yet, or gone: asked again)
                pass
        await asyncio.sleep(0.25)
    raise RuntimeError("the extension's service worker didn't start")


def close_pages(prefix):
    """Close every open page whose address starts with this (the popup's, as clicking elsewhere closes the real one)."""
    n = 0
    for t in M.cdp_json("/json/list"):
        if t["type"] == "page" and t["url"].startswith(prefix):
            with urllib.request.urlopen(f"http://127.0.0.1:{M.CDP_PORT}/json/close/{t['id']}", timeout=10) as r:
                r.read()
            n += 1
    return n


async def own_world(c):
    """The id of the extension's own world in a page (where its content scripts run), to look at what they see:
    c.call("Runtime.evaluate", contextId=..., expression=...)."""
    with open(os.path.join(M.EXT, "manifest.json"), encoding="utf-8") as f:
        name = json.load(f)["name"]
    await c.call("Runtime.disable")  # (asked before: it only says which worlds there are when it's turned on)
    c.n += 1
    my, found = c.n, None
    await c.ws.send(json.dumps({"id": my, "method": "Runtime.enable", "params": {}}))  # (it says which worlds there are, then answers)
    while True:
        m = json.loads(await c.ws.recv())
        ctx = m.get("params", {}).get("context", {}) if m.get("method") == "Runtime.executionContextCreated" else {}
        if ctx.get("auxData", {}).get("type") == "isolated" and ctx.get("name") == name:
            found = max(found or 0, ctx["id"])  # (after an update the old version's is still there: the newest is the one that runs)
        if m.get("id") == my:
            return found


# The extension's panels and buttons sit in closed shadow roots: the page's own scripts can't reach into them, so a
# script on a site can't read a panel or press its buttons. The checks look at them as the extension's own script in
# the page does, Own(c), where chrome.dom.openOrClosedShadowRoot opens them.
OPEN = "chrome.dom.openOrClosedShadowRoot"
# the panel on CivitAI, HuggingFace and CivArchive
R = f"(() => {{ const h = document.getElementById('model-librarian-ext'); return h ? {OPEN}(h) : null; }})()"
# everything the extension has put on the page: that panel, the Save button on a picture, the characters panel
ROOTS = f"[...document.querySelectorAll('div')].map((d) => {OPEN}(d)).filter(Boolean)"


class Own:
    """A page as the extension's own script in it sees it: js and wait as make_media's CDP has them, run in that world."""

    def __init__(self, c):
        self.c, self.world = c, None

    async def js(self, expr):
        for _ in range(60):
            if self.world is None:
                self.world = await own_world(self.c)
            if self.world is None:  # (the script isn't in the page yet)
                await asyncio.sleep(0.25)
                continue
            try:
                r = await self.c.call("Runtime.evaluate", contextId=self.world, expression=expr, awaitPromise=True, returnByValue=True)
            except RuntimeError:  # (the page was loaded again: its worlds are new ones)
                self.world = None
                continue
            if r.get("exceptionDetails"):
                raise RuntimeError(str(r["exceptionDetails"])[:300])
            return r["result"].get("value")
        raise RuntimeError("the extension's script isn't in this page")

    async def wait(self, expr, timeout=30):
        t = time.time()
        while time.time() - t < timeout:
            try:
                if await self.js(f"!!({expr})"):
                    return
            except RuntimeError:
                pass
            await asyncio.sleep(0.25)
        raise RuntimeError(f"timed out: {expr}")

    async def press(self, expr):
        """Click it as a person does: the mouse is moved onto its middle, pressed and let go (not a script's click)."""
        x, y = await self.js(f"""(() => {{ const e = {expr}; e.scrollIntoView({{ block: 'nearest' }}); const r = e.getBoundingClientRect();
            return [r.x + r.width / 2, r.y + r.height / 2]; }})()""")
        await self.c.call("Input.dispatchMouseEvent", type="mouseMoved", x=x, y=y)
        for kind in ("mousePressed", "mouseReleased"):
            await self.c.call("Input.dispatchMouseEvent", type=kind, x=x, y=y, button="left", clickCount=1)


def own(c):
    """This tab's Own (made once, and kept with the tab)."""
    if not hasattr(c, "own"):
        c.own = Own(c)
    return c.own


async def open_panel(x, ready):
    """Open the panel on a CivitAI, HuggingFace or CivArchive page (x: Own), and wait for what it should show."""
    await x.wait(f"{R}?.querySelector('.pill')", 30)
    await x.js(f"{R}.querySelector('.pill').click()")
    await x.wait(ready, 30)
    await asyncio.sleep(0.6)


async def key(c, name, code):
    """A key pressed and let go in the page, as from the keyboard (name: ArrowDown, Escape...; code: its Windows key code)."""
    for kind in ("keyDown", "keyUp"):
        await c.call("Input.dispatchKeyEvent", type=kind, key=name, code=name, windowsVirtualKeyCode=code, nativeVirtualKeyCode=code)
