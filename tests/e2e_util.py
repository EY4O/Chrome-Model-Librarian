"""Shared by the end-to-end checks (each has put tools/media on the path for make_media before importing this)."""
import asyncio
import json
import os
import urllib.request

import make_media as M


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
                    if await M.CDP(ws).js("chrome.runtime.getManifest().name") == name:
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
    c.n += 1
    my, found = c.n, None
    await c.ws.send(json.dumps({"id": my, "method": "Runtime.enable", "params": {}}))  # (it says which worlds there are, then answers)
    while True:
        m = json.loads(await c.ws.recv())
        ctx = m.get("params", {}).get("context", {}) if m.get("method") == "Runtime.executionContextCreated" else {}
        if ctx.get("auxData", {}).get("type") == "isolated" and ctx.get("name") == name:
            found = ctx["id"]
        if m.get("id") == my:
            return found
