"""End-to-end check of saving pictures for Model Librarian Gallery, in headless Edge with the extension, on staged
copies of the sites it knows (never the real sites): Pixiv, X, Danbooru and Pawchive pages served from 127.0.0.1.

  - the save button on a picture saves the full-size original into Downloads\\Model Librarian Gallery, with its note
    (the page, the artist and their page, the title, the tags) beside it, under a name the Gallery reads
  - Pixiv's original only comes with Pixiv as the referrer: the extension's rule gives it
  - X's picture at its original size, the account as the artist, the hashtags as tags
  - "Save from this page" lists the post's pictures (every page of a Pixiv set); saving them saves each with its note
  - Danbooru's and e621's safe-mode mirrors (safebooru.donmai.us, e926.net) have the button and are read too
  - a post that can't be read is saved as the page shows it, and the button says so
  - a "Save from this page" carries on when the popup is closed, and a notification says how it went
  - the right-click "Save to Model Librarian Gallery" menu is there
  - the save button is closed to the page's own scripts, and on a page that was open while the extension was updated
    it says to reload the page
  - a post's description is read as text: markup in it does nothing on the page (no script runs, nothing is fetched)
  - a picture site's script can only ask to save pictures: it can't queue a model download or change the settings
  - videos: a Pixiv animation made one animated WebP, a GIF on X, a booru's video, a CivitAI video; an X video, which
    has no file to save, says so

The extension is pointed at a port nothing listens on first, so a ComfyUI of yours that happens to be running is
never asked anything.

  python tests/e2e_gallery.py

Needs what make_media.py needs (Edge, aiohttp, websockets, openssl, port 443 free on 127.0.0.1).
"""
import asyncio
import io
import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import time
import zipfile

from aiohttp import web
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "tools", "media"))
import make_media as M  # noqa: E402
from e2e_util import ROOTS, SITES_AT, Own, R, close_pages, open_panel, own, staged_ext, turn_on_all, worker  # noqa: E402

HOSTS = ["www.pixiv.net", "i.pximg.net", "x.com", "pbs.twimg.com", "danbooru.donmai.us", "pawchive.pw", "n2.pawchive.pw", "img.pawchive.pw",
         "www.deviantart.com", "images-wixmp-abc.wixmp.com", "gelbooru.com", "img3.gelbooru.com", "safebooru.donmai.us", "e926.net",
         "civitai.com", "image.civitai.com", "blobs-b2.civitai.com", "video.twimg.com"]
SEEN = []  # (host, path, referer) of every request


def base36(n: int) -> str:
    out = ""
    while n:
        n, d = divmod(n, 36)
        out = "0123456789abcdefghijklmnopqrstuvwxyz"[d] + out
    return out or "0"


def png(color, size=(640, 900)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, "PNG")
    return out.getvalue()


# ---- videos. (Files that begin as an MP4 or a WebM does and go on with anything: they are saved, never played)
MP4 = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom" + bytes(range(256)) * 40
WEBM = b"\x1a\x45\xdf\xa3" + bytes(range(256)) * 30
FRAMES = [((200, 40, 40), 80), ((40, 200, 40), 120), ((40, 40, 200), 1000)]  # a Pixiv animation: each frame, and how long it's shown


def ugoira() -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as z:
        for i, (color, _) in enumerate(FRAMES):
            f = io.BytesIO()
            Image.new("RGB", (640, 400), color).save(f, "JPEG", quality=92)
            z.writestr(f"{i:06d}.jpg", f.getvalue())
    return out.getvalue()


def film(body, kind):
    return web.Response(body=body, content_type=kind)


# ---- CivitAI: image pages, its API's answer for each, and its picture server (which sends a picture's original on to a
# file store, and lets any site read both: as the real ones do)
def picture(kind, color, **how) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (640, 900), color).save(out, kind, **how)
    return out.getvalue()


CIV_OWN = "a harbour at dusk\nNegative prompt: blurry\nSteps: 30, Sampler: Euler a, CFG scale: 7, Seed: 77, Size: 640x900, Model: harbour_xl"
_own = Image.Exif()
_own.get_ifd(0x8769)[0x9286] = b"UNICODE\0" + CIV_OWN.encode("utf-16-be")
CIV_KEY = "xKeyOfCivitai"
CIV_META = {"prompt": "a paper lantern, 夜", "negativePrompt": "blurry", "steps": 28, "sampler": "DPM++ 2M Karras", "cfgScale": 6.5, "seed": 1234567890, "Size": "640x900",
            "Model": "aurora_v3", "Model hash": "67ab2fd8ec", "civitaiResources": [{"type": "checkpoint", "modelVersionId": 691639, "modelVersionName": "Dev"}]}
CIV_TEXT = ("a paper lantern, 夜\nNegative prompt: blurry\nSteps: 28, Sampler: DPM++ 2M Karras, CFG scale: 6.5, Seed: 1234567890, Size: 640x900, Model hash: 67ab2fd8ec, Model: aurora_v3, "
            'Civitai resources: [{"type":"checkpoint","modelVersionId":691639,"modelVersionName":"Dev"}]')
CIV = {  # an image's number -> the picture's name on the picture server, the file as it was uploaded, and whether the API shows the image
    "2001": ("c0000000-0000-4000-8000-000000002001", picture("PNG", (200, 120, 60)), "image/png", True),                  # no generation data of its own: CivitAI lists some
    "2002": ("c0000000-0000-4000-8000-000000002002", picture("JPEG", (60, 120, 200), exif=_own), "image/jpeg", True),     # came with its own
    "2003": ("c0000000-0000-4000-8000-000000002003", picture("JPEG", (90, 160, 90)), "image/jpeg", False),                # the API doesn't show it
    "2004": ("c0000000-0000-4000-8000-000000002004", picture("WEBP", (160, 90, 160), lossless=True), "image/webp", True), # a kind of file nothing is written into
    "2006": ("c0000000-0000-4000-8000-000000002006", MP4, "video/mp4", True),                                             # a video
    "2007": ("c0000000-0000-4000-8000-000000002007", picture("PNG", (20, 90, 120)), "image/png", True),                   # one the server lets no site read
    "2005": ("c0000000-0000-4000-8000-000000002005", picture("JPEG", (220, 200, 80)), "image/jpeg", True),                # saved from the page, not from the panel
}
CIV_OTHER = ("c0000000-0000-4000-8000-000000009999", picture("PNG", (30, 30, 30)), "image/png")  # another picture shown on an image's page
CIV_ASKED = []  # (the query, the cookies sent) of each question to CivitAI's API; (path, cookies) of each picture asked for
OPEN_TO_ALL = {"Access-Control-Allow-Origin": "*"}


def civitai(host, request):
    path = request.path
    if host == "civitai.com" and path.startswith("/images/") and path[8:] in CIV:
        name = CIV[path[8:]][0]
        return web.Response(text=f"<!doctype html><html><head><meta charset='utf-8'><title>Image posted by lantern_maker</title></head><body style='margin:0;background:#111'>"
                            f"<img src='https://image.civitai.com/{CIV_KEY}/{name}/width=450/{name}.jpeg' width=450 height=633>"
                            f"<img src='https://image.civitai.com/{CIV_KEY}/{CIV_OTHER[0]}/width=320/{CIV_OTHER[0]}.jpeg' width=320 height=450></body></html>",
                            content_type="text/html", headers={"Set-Cookie": "civitai-session=1; Path=/; Secure; SameSite=None"})
    if host == "civitai.com" and path == "/api/v1/images":
        n = request.query.get("imageId", "")
        CIV_ASKED.append((dict(request.query), request.headers.get("Cookie", "")))
        shown = n in CIV and CIV[n][3]
        return web.json_response({"items": [{"id": int(n), "url": f"https://image.civitai.com/{CIV_KEY}/{CIV[n][0]}/original=true/{CIV[n][0]}.jpeg", "type": "video" if n == "2006" else "image", "username": "lantern_maker",
                                             "postId": 9, "meta": None if n == "2002" else CIV_META}] if shown else [], "metadata": {}})
    if host == "image.civitai.com":
        parts = path.strip("/").split("/")  # key / picture / how it's cut down / name
        files = {v[0]: v for v in list(CIV.values()) + [CIV_OTHER]}
        if len(parts) == 4 and parts[0] == CIV_KEY and parts[1] in files:
            CIV_ASKED.append((path, request.headers.get("Cookie", "")))
            if parts[2] == "original=true":  # (the file as it was uploaded is kept elsewhere)
                return web.Response(status=301, headers={**OPEN_TO_ALL, "Location": f"https://blobs-b2.civitai.com/file/blobs/{parts[1]}"})
            return web.Response(body=png((70, 70, 70), (450, 633)), content_type="image/png", headers=OPEN_TO_ALL)
    if host == "blobs-b2.civitai.com" and path.startswith("/file/blobs/"):
        f = {v[0]: v for v in list(CIV.values()) + [CIV_OTHER]}.get(path[12:])
        if f:
            return web.Response(body=f[1], content_type=f[2], headers={} if path.endswith("2007") else OPEN_TO_ALL)
    return web.Response(status=404, text="not staged")


def html(title, body):
    return web.Response(text=f"<!doctype html><html><head><meta charset='utf-8'><title>{title}</title></head><body style='margin:0;background:#111'>{body}</body></html>",
                        content_type="text/html")


async def sites(request: web.Request):
    host, path = request.host.split(":")[0], request.path
    SEEN.append((host, path, request.headers.get("Referer", "")))
    img = lambda c: web.Response(body=png(c), content_type="image/png")  # noqa: E731
    if host.endswith("civitai.com"):
        return civitai(host, request)
    if host == "www.pixiv.net":
        if path == "/en/artworks/555":
            return html("Harbour", "<img src='https://i.pximg.net/c/600x1200_90/img-master/img/2024/01/01/00/00/00/555_p0_master1200.jpg' width=600 height=800>"
                        "<a href='/en/artworks/556'><img src='https://i.pximg.net/c/250x250_80_a2/img-master/img/2024/01/02/00/00/00/556_p0_square1200.jpg' width=250 height=250></a>")
        if path == "/ajax/illust/556":
            return web.json_response({"error": False, "body": {"illustTitle": "Related", "userName": "Ren", "userId": "7", "tags": {"tags": []}}})
        if path == "/ajax/illust/556/pages":
            return web.json_response({"error": False, "body": [{"urls": {"original": "https://i.pximg.net/img-original/img/2024/01/02/00/00/00/556_p0.jpg"}}]})
        if path == "/ajax/illust/555":
            return web.json_response({"error": False, "body": {"illustTitle": "Harbour at dusk", "illustComment": "A <b>study</b><br>in blue<img src='/planted.png' onerror='window.__mlRan = 1' onload='window.__mlRan = 1'>",
                                                                "userName": "Mika", "userId": "42", "tags": {"tags": [{"tag": "landscape"}, {"tag": "harbour"}]}}})
        if path == "/ajax/illust/555/pages":
            base = "https://i.pximg.net/img-original/img/2024/01/01/00/00/00/555_p{}.png"
            return web.json_response({"error": False, "body": [{"urls": {"original": base.format(n), "small": base.format(n)}} for n in (0, 1)]})
        if path == "/en/artworks/610":  # one whose original stops coming half way
            return html("Stalled", "<img src='https://i.pximg.net/c/600x1200_90/img-master/img/2024/02/02/00/00/00/610_p0_master1200.jpg' width=600 height=800>")
        if path == "/ajax/illust/610":
            return web.json_response({"error": False, "body": {"illustTitle": "Stalled", "userName": "Mika", "userId": "42", "tags": {"tags": []}}})
        if path == "/ajax/illust/610/pages":
            return web.json_response({"error": False, "body": [{"urls": {"original": "https://i.pximg.net/img-original/img/2024/02/02/00/00/00/610_p0.png"}}]})
        if path == "/en/artworks/700":  # an animation: Pixiv's page draws it on a canvas
            return html("Waves", "<canvas width=600 height=400 style='display:block'></canvas>")
        if path == "/ajax/illust/700":
            return web.json_response({"error": False, "body": {"illustTitle": "Waves", "illustType": 2, "userName": "Mika", "userId": "42", "tags": {"tags": [{"tag": "sea"}]},
                                                                "urls": {"small": "https://i.pximg.net/c/540x540_70/img-master/img/2024/03/01/00/00/00/700_master1200.jpg"}}})
        if path == "/ajax/illust/700/pages":
            return web.json_response({"error": False, "body": [{"urls": {"original": "https://i.pximg.net/img-original/img/2024/03/01/00/00/00/700_ugoira0.jpg"}}]})
        if path == "/ajax/illust/700/ugoira_meta":
            return web.json_response({"error": False, "body": {"src": "https://i.pximg.net/img-zip-ugoira/img/2024/03/01/00/00/00/700_ugoira600x600.zip",
                                                                "originalSrc": "https://i.pximg.net/img-zip-ugoira/img/2024/03/01/00/00/00/700_ugoira1920x1080.zip", "mime_type": "image/jpeg",
                                                                "frames": [{"file": f"{i:06d}.jpg", "delay": ms} for i, (_, ms) in enumerate(FRAMES)]}})
        if path == "/en/artworks/600":  # a set whose originals come slowly: time to close the popup while they're saved
            return html("Tide", "<img src='https://i.pximg.net/c/600x1200_90/img-master/img/2024/02/01/00/00/00/600_p0_master1200.jpg' width=600 height=800>")
        if path == "/ajax/illust/600":
            return web.json_response({"error": False, "body": {"illustTitle": "Tide", "userName": "Mika", "userId": "42", "tags": {"tags": []}}})
        if path == "/ajax/illust/600/pages":
            base = "https://i.pximg.net/img-original/img/2024/02/01/00/00/00/600_p{}.png"
            return web.json_response({"error": False, "body": [{"urls": {"original": base.format(n), "small": base.format(n)}} for n in (0, 1, 2)]})
    if host == "i.pximg.net":  # Pixiv's originals: only with Pixiv as the referrer
        if not request.headers.get("Referer", "").startswith("https://www.pixiv.net/"):
            return web.Response(status=403, text="no referrer")
        if path.endswith("700_ugoira1920x1080.zip"):
            return film(ugoira(), "application/zip")
        if "/img-original/" in path and "/610_p" in path:
            r = web.StreamResponse(headers={"Content-Type": "image/png", "Content-Length": "500000"})
            await r.prepare(request)
            await r.write(png((40, 90, 160))[:500])
            await asyncio.sleep(25)
            return r
        if "/img-original/" in path and "/600_p" in path:
            await asyncio.sleep(1.5)
        return img((40, 90, 160))
    if host == "x.com" and path == "/inkling_jp/status/1712345678901234567":
        return html("Post", """<article><a href='/inkling_jp/status/1712345678901234567'><time datetime='2024-04-05T10:11:12.000Z'>Apr 5</time></a>
            <div data-testid='tweetText'>Evening sketch #ink #harbour</div>
            <img src='https://pbs.twimg.com/media/GAbc123?format=jpg&name=small' width=600 height=800>
            <div role='link'><a href='/someone_else/status/99'><time datetime='2024-01-01T00:00:00.000Z'>Jan 1</time></a>
              <img src='https://pbs.twimg.com/media/GQuoted?format=jpg&name=small' width=300 height=300></div></article>""")
    # (X's player lays its controls over the video: the mouse is on them, never on the video itself)
    if host == "x.com" and path in ("/inkling_jp/status/1712345678901234999", "/inkling_jp/status/1712345678901235000"):
        gif = path.endswith("999")
        return html("Post", f"""<article><a href='{path}'><time datetime='2024-04-06T10:11:12.000Z'>Apr 6</time></a><div data-testid='tweetText'>Waves #sea</div>
            <div style='position:relative;width:600px;height:400px'><video {"src='https://video.twimg.com/tweet_video/GAwaves.mp4'" if gif else ""} width=600 height=400></video>
            <div id='controls' style='position:absolute;inset:0'></div></div></article>
            {"" if gif else "<script>document.querySelector('video').src = URL.createObjectURL(new MediaSource())</script>"}""")
    if host == "video.twimg.com":
        return film(MP4, "video/mp4")
    if host == "pbs.twimg.com":  # (a JPEG, as format=jpg says)
        size = (1200, 1600) if request.query.get("name") == "orig" else (600, 800)
        out = io.BytesIO()
        Image.new("RGB", size, (200, 60, 60)).save(out, "JPEG")
        return web.Response(body=out.getvalue(), content_type="image/jpeg")
    if host == "danbooru.donmai.us":
        if path == "/posts/777":
            return html("Post", "<img id='image' src='https://danbooru.donmai.us/data/sample-0123456789abcdef0123456789abcdef.jpg' width=600 height=800>")
        if path == "/posts/777.json":
            return web.json_response({"file_url": "https://danbooru.donmai.us/data/0123456789abcdef0123456789abcdef.png", "md5": "0123456789abcdef0123456789abcdef",
                                      "file_ext": "png", "tag_string_artist": "mika_art", "tag_string_character": "hatsune_miku", "tag_string_copyright": "vocaloid",
                                      "tag_string_general": "1girl solo", "preview_file_url": "https://danbooru.donmai.us/data/sample-0123456789abcdef0123456789abcdef.jpg"})
        if path == "/posts/779":  # a post Danbooru won't describe (its JSON fails): saved as shown, and said so
            return html("Post 779", "<img id='image' src='https://danbooru.donmai.us/data/sample-22222222222222222222222222222222.png' width=600 height=800>")
        if path == "/posts/780":  # an animation from Pixiv: a zip there, and the video Danbooru made of it
            return html("Post 780", "<video id='image' src='https://danbooru.donmai.us/data/sample/sample-44444444444444444444444444444444.webm' width=600 height=400></video>")
        if path == "/posts/780.json":
            return web.json_response({"id": 780, "file_url": "https://danbooru.donmai.us/data/44444444444444444444444444444444.zip", "md5": "44444444444444444444444444444444",
                                      "large_file_url": "https://danbooru.donmai.us/data/sample/sample-44444444444444444444444444444444.webm", "file_ext": "zip", "tag_string_artist": "ren_ito",
                                      "tag_string_character": "", "tag_string_copyright": "original", "tag_string_general": "animated sea",
                                      "preview_file_url": "https://danbooru.donmai.us/data/sample-44444444444444444444444444444444.jpg"})
        if path.endswith(".webm"):
            return film(WEBM, "video/webm")
        if path == "/posts/779.json":
            return web.Response(status=500, text="oops")
        if path.startswith("/data/"):
            return img((60, 160, 90))
    if host == "safebooru.donmai.us":  # Danbooru's safe-mode mirror: the same posts, the same JSON
        if path == "/posts/778":
            return html("Post", "<img id='image' src='https://safebooru.donmai.us/data/sample-11111111111111111111111111111111.jpg' width=600 height=800>")
        if path == "/posts/778.json":
            return web.json_response({"id": 778, "file_url": "https://safebooru.donmai.us/data/11111111111111111111111111111111.png", "md5": "11111111111111111111111111111111",
                                      "file_ext": "png", "tag_string_artist": "ren_ito", "tag_string_character": "", "tag_string_copyright": "original",
                                      "tag_string_general": "scenery lighthouse", "preview_file_url": "https://safebooru.donmai.us/data/sample-11111111111111111111111111111111.jpg"})
        if path.startswith("/data/"):
            return img((60, 130, 160))
    if host == "e926.net":  # e621's safe-mode mirror
        if path == "/posts/12":
            return html("Post", "<img id='image' src='https://e926.net/data/sample/33333333333333333333333333333333.jpg' width=600 height=800>")
        if path == "/posts/12.json":
            return web.json_response({"post": {"id": 12, "file": {"url": "https://e926.net/data/33333333333333333333333333333333.png", "md5": "33333333333333333333333333333333", "ext": "png"},
                                               "preview": {"url": "https://e926.net/data/sample/33333333333333333333333333333333.jpg"}, "description": "Morning walk",
                                               "tags": {"artist": ["conditional_dnp", "fen_wilder"], "character": [], "species": ["fox"], "general": ["outside"]}}})
        if path.startswith("/data/"):
            return img((160, 110, 60))
    if host == "pawchive.pw":
        if path == "/patreon/user/9/post/33":
            return html("Post", """<a class='post__user-name' href='/patreon/user/9'> Sic </a><h1 class='post__title'><span>Lanterns</span></h1>
              <a class='fileThumb' href='https://n2.pawchive.pw/data/aa/bb/aabb.png?f=lanterns.png'><img src='https://img.pawchive.pw/thumbnail/data/aa/bb/aabb.png' width=600 height=800></a>""")
        if path == "/api/v1/patreon/user/9/post/33":
            return web.json_response({"title": "Lanterns", "content": "<p>For the festival</p>", "file": {"name": "lanterns.png", "path": "/aa/bb/aabb.png", "node": 2},
                                      "attachments": [], "tags": ["festival"]})
    if host in ("n2.pawchive.pw", "img.pawchive.pw"):
        return img((180, 140, 40))
    if host == "www.deviantart.com" and path == "/someartist/art/Sunset-Study-987654321":
        return web.Response(text="""<!doctype html><html><head><meta property='og:title' content='Sunset Study by someartist on DeviantArt'>
            <meta property='og:description' content='Oil on board'></head><body><h1>Sunset Study</h1>
            <img property='contentUrl' src='https://images-wixmp-abc.wixmp.com/f/1/sunset.png?token=t' width=600 height=800>
            <a href='/tag/landscape'>landscape</a><a href='/tag/sunset'>sunset</a></body></html>""", content_type="text/html")
    if host == "images-wixmp-abc.wixmp.com":
        return img((220, 120, 40))
    if host == "gelbooru.com" and request.query.get("id") == "55":
        return html("Post", """<ul><li class='tag-type-artist'><a href='index.php?page=wiki&s=list&search=ren'>?</a> <a href='index.php?page=post&s=list&tags=ren_ito'>ren ito</a></li>
            <li class='tag-type-character'><a href='index.php?page=post&s=list&tags=lumen'>lumen</a></li>
            <li class='tag-type-general'><a href='index.php?page=post&s=list&tags=night'>night</a></li></ul>
            <img id='image' src='https://img3.gelbooru.com/samples/ab/cd/sample_0123456789abcdef0123456789abcd12.jpg' width=600 height=800>
            <a href='https://img3.gelbooru.com/images/ab/cd/0123456789abcdef0123456789abcd12.png'>Original image</a>""")
    if host == "gelbooru.com" and request.query.get("id") == "56":
        return html("Post", """<ul><li class='tag-type-artist'><a href='index.php?page=wiki&s=list&search=ren'>?</a> <a href='index.php?page=post&s=list&tags=ren_ito'>ren ito</a></li></ul>
            <video id='gelcomVideoPlayer' width=600 height=400><source src='https://img3.gelbooru.com//images/ef/01/5555555555555555555555555555eeee.mp4' type='video/mp4'></video>""")
    if host == "img3.gelbooru.com" and path.endswith(".mp4"):
        return film(MP4, "video/mp4")
    if host == "img3.gelbooru.com":
        return img((90, 90, 200))
    return web.Response(status=404, text="not staged")


async def run(check, downloads):
    profile = tempfile.mkdtemp(prefix="ml_ext_edge_")
    os.makedirs(os.path.join(profile, "Default"))
    with open(os.path.join(profile, "Default", "Preferences"), "w") as f:  # (downloads into the throwaway folder, without asking)
        json.dump({"download": {"default_directory": downloads, "prompt_for_download": False}, "savefile": {"default_directory": downloads}}, f)
    staged_ext(profile)
    path = os.path.join(M.EXT, "offscreen.js")  # (how long a server may be quiet: 5 s here, not a minute)
    with open(path, encoding="utf-8") as f:
        script = f.read()
    assert "QUIET = 60 * 1000" in script
    with open(path, "w", encoding="utf-8") as f:
        f.write(script.replace("QUIET = 60 * 1000", "QUIET = 5 * 1000"))
    rules = ", ".join(f"MAP {h} {SITES_AT}" for h in HOSTS)
    edge = subprocess.Popen([M.EDGE, "--headless=new", f"--remote-debugging-port={M.CDP_PORT}", f"--user-data-dir={profile}",
                             f"--load-extension={M.EXT}", f"--disable-extensions-except={M.EXT}", "--no-first-run",
                             f"--host-resolver-rules={rules}", "--ignore-certificate-errors", "--window-size=1280,900", "about:blank"])
    folder = os.path.join(downloads, "Model Librarian Gallery")

    async def saved(name, timeout=20):
        t = time.time()
        while time.time() - t < timeout:
            p = os.path.join(folder, name)
            if os.path.isfile(p) and os.path.isfile(p + ".mlg.json"):
                await asyncio.sleep(0.2)
                with open(p + ".mlg.json", encoding="utf-8") as f:
                    return json.load(f)
            await asyncio.sleep(0.25)
        print("   (not there; what is:", [os.path.relpath(os.path.join(d, x), downloads) for d, _, fs in os.walk(downloads) for x in fs],
              [os.path.relpath(os.path.join(d, x), profile) for d, _, fs in os.walk(profile) for x in fs if x.lower().endswith((".png", ".jpg", ".json")) and "Extension" not in d][:8], ")")
        return None
    try:
        sw = await turn_on_all()
        ext_id = sw["url"].split("/")[2]
        # (a port nothing listens on, never the ComfyUI you may have running: nothing here needs Model Librarian)
        pws, pop = await M.tab(f"chrome-extension://{ext_id}/popup.html", 380, 1000)
        await pop.wait("document.readyState === 'complete'", 10)
        await pop.js(f"chrome.runtime.sendMessage({{ type: 'settings', base: '{M.ML}' }})")
        check(await pop.js("chrome.storage.local.get({ settings: {} }).then((s) => s.settings.base)") == M.ML, f"the extension looks for ComfyUI only at {M.ML}, where nothing listens")
        said = "document.querySelector('#conn').innerText"
        await pop.wait(f"{said}.includes('a free add-on')", 15)
        text = await pop.js(said)
        await pop.js("chrome.storage.local.set({ met: true }).then(() => 1)")
        await pop.wait(f"!{said}.includes('a free add-on')", 5)
        check("Saving pictures works without it" in text and "Downloads you click wait here" in await pop.js(said),
              "the popup says what Model Librarian is and where to get it until it has answered once; after that, only that ComfyUI isn't running")
        await pws.close()
        close_pages(f"chrome-extension://{ext_id}/popup.html")

        # ---- Pixiv: the save button on the picture -> the original, with its note
        ws, c = await M.tab("https://www.pixiv.net/en/artworks/555", scale=1)
        # (the button is out of the page's reach, so a script on the site can't press it: the checks press it as the extension's own script does)
        btn = f"{ROOTS}.filter((r) => !r.querySelector('.panel')).map((r) => r.querySelector('button')).find(Boolean)"  # (on a booru, + Character's panel is there too)
        await c.wait("document.images[0] && document.images[0].complete", 20)
        await own(c).wait(btn, 20)
        await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
        await own(c).wait(f"{btn} && !{btn}.hidden", 10)
        check(await c.js("[...document.querySelectorAll('*')].every((e) => !e.shadowRoot)"), "the Save button is closed to the page's own scripts (they can't press it)")
        await own(c).js(f"{btn}.click()")
        note = await saved("555_p0.png")
        check(note is not None, "Pixiv: the save button saves the original (555_p0.png) into Downloads\\Model Librarian Gallery, with its note")
        if note:
            check(note.get("artist") == "Mika" and note.get("artist_url") == "https://www.pixiv.net/users/42" and note.get("title") == "Harbour at dusk"
                  and note.get("tags") == ["landscape", "harbour"] and note.get("page") == "https://www.pixiv.net/artworks/555"
                  and note.get("description") == "A study\nin blue",
                  f"  the note: the artist and their page, the title, the description, the tags, the page ({note.get('artist')}, {note.get('tags')})")
        check(any(h == "i.pximg.net" and "img-original" in p and r.startswith("https://www.pixiv.net/") for h, p, r in SEEN),
              "  Pixiv's original asked for with Pixiv as the referrer (the extension's header rule)")
        for _ in range(40):
            label = await own(c).js(f"{btn}.textContent.trim() + ' | ' + {btn}.title")
            if "Saved" in label or "Didn't" in label:
                break
            await asyncio.sleep(0.25)
        check("Saved" in label, f"  the button says it's saved ({label})")
        # (the description had an <img> with handlers in it: read as text, so nothing of it ran on the page or was asked of the site)
        check(await c.js("window.__mlRan === undefined") and not any(p == "/planted.png" for _, p, _ in SEEN),
              "  markup in the description does nothing: no script of it runs on the page, and its picture isn't fetched")
        refused = [await own(c).js("chrome.runtime.sendMessage(%s).then((r) => (r && r.error) || 'answered')" % m) for m in (
            "{ type: 'enqueue', item: { versionId: 1 } }", "{ type: 'settings', base: 'http://127.0.0.1:1' }", "{ type: 'getModels', host: 'civitai.com', items: [{ id: '1' }] }")]
        check(refused == ["not from this page"] * 3, f"  a picture site's script can't queue a model download or change the settings ({refused})")

        # ---- a related work's thumbnail on the page is that work, not the page's
        await c.js("document.images[1].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
        await asyncio.sleep(0.3)
        await own(c).js(f"{btn}.click()")
        note = await saved("556_p0.png") or await saved("556_p0.jpg", timeout=2)
        check(note is not None and note.get("artist") == "Ren", f"  a related work's thumbnail saves that work, by its artist ({note and note.get('artist')})")

        # ---- the popup's "Save from this page": every page of the set
        pws, pop = await M.tab(f"chrome-extension://{ext_id}/popup.html", 380, 1000)
        await pop.wait("document.readyState === 'complete'", 10)
        # (the popup may not read other tabs' addresses: no "tabs" permission. The one whose reader answers is the Pixiv page)
        r = await pop.js("""chrome.tabs.query({}).then(async (ts) => { for (const t of ts) { const r = await chrome.runtime.sendMessage({ type: 'galleryPage', tabId: t.id });
            if (r && r.known && r.items && r.items.length) return r; } return null; })""")
        check(r and r.get("known") and len(r.get("items", [])) == 2 and r["items"][1]["src"].endswith("555_p1.png"),
              f"Save from this page: the post's pictures, full size ({len((r or {}).get('items', []))} of a 2-page set)")
        if r and r.get("items"):
            s = await pop.js(f"chrome.runtime.sendMessage({{ type: 'gallerySave', items: {json.dumps(r['items'][1:])} }})")
            note = await saved("555_p1.png")
            check(s.get("saved") == 1 and note and note.get("artist") == "Mika", "  saving the ones ticked saves each with its note")
        await ws.close()

        # ---- X: the original size, the account, the hashtags
        ws, c = await M.tab("https://x.com/inkling_jp/status/1712345678901234567", scale=1)
        await c.wait("document.images[0] && document.images[0].complete", 20)
        await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
        await own(c).wait(f"{btn} && !{btn}.hidden", 10)
        await own(c).js(f"{btn}.click()")
        note = await saved("inkling_jp-1712345678901234567-20240405_101112-img1.jpg")
        quoted = [x for x in os.listdir(folder) if "GQuoted" in x or "img2" in x]
        check(note is not None and "name=orig" in note.get("src", "") and note.get("artist") == "inkling_jp" and note.get("tags") == ["ink", "harbour"],
              f"X: the original size, the account as the artist, the hashtags as tags ({note and note.get('src')})")
        check(not quoted, "  a quoted post's picture isn't counted as this post's")
        await ws.close()

        # ---- Danbooru: the original from its JSON, a name with the artist in it
        ws, c = await M.tab("https://danbooru.donmai.us/posts/777", scale=1)
        await c.wait("document.images[0] && document.images[0].complete", 20)
        await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
        await own(c).wait(f"{btn} && !{btn}.hidden", 10)
        await own(c).js(f"{btn}.click()")
        note = await saved("__hatsune_miku_drawn_by_mika_art__0123456789abcdef0123456789abcdef.png")
        check(note is not None and note.get("artist") == "mika art" and "1girl" in (note.get("tags") or []),
              "Danbooru: the original, under a name with its artist, the tags")
        await ws.close()

        # ---- Pawchive: the file (not the thumbnail), the artist from the page, the title and the post's text
        ws, c = await M.tab("https://pawchive.pw/patreon/user/9/post/33", scale=1)
        await c.wait("document.images[0] && document.images[0].complete", 20)
        await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
        await own(c).wait(f"{btn} && !{btn}.hidden", 10)
        await own(c).js(f"{btn}.click()")
        note = await saved("lanterns.png")
        check(note is not None and note.get("artist") == "Sic" and note.get("title") == "Lanterns" and note.get("description") == "For the festival"
              and note.get("src", "").startswith("https://n2.pawchive.pw/data/") and note.get("tags") == ["festival"],
              f"Pawchive: the file itself, the artist from the page, the title, the text, the tags ({note and note.get('artist')})")
        await ws.close()

        # ---- DeviantArt: the full view, the artist from the address, its tags; a name the Gallery reads the artist from
        ws, c = await M.tab("https://www.deviantart.com/someartist/art/Sunset-Study-987654321", scale=1)
        await c.wait("document.images[0] && document.images[0].complete", 20)
        await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
        await own(c).wait(f"{btn} && !{btn}.hidden", 10)
        await own(c).js(f"{btn}.click()")
        note = await saved(f"sunset_study_by_someartist_d{base36(987654321)}.png")
        check(note is not None and note.get("artist") == "someartist" and note.get("title") == "Sunset Study" and note.get("tags") == ["landscape", "sunset"]
              and note.get("src", "").startswith("https://images-wixmp-abc.wixmp.com/"),
              f"DeviantArt: the full view, the artist, the title, the tags, under DeviantArt's own kind of name ({note and note.get('title')})")
        await ws.close()

        # ---- Gelbooru (read from its page): the original, the artist tag, the tags
        ws, c = await M.tab("about:blank", scale=1)  # (an address with & in it: navigated to, /json/new would cut it short)
        await c.call("Page.navigate", url="https://gelbooru.com/index.php?page=post&s=view&id=55")
        await c.wait("document.images[0] && document.images[0].complete", 20)
        await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
        await own(c).wait(f"{btn} && !{btn}.hidden", 10)
        await own(c).js(f"{btn}.click()")
        note = await saved("__lumen_drawn_by_ren_ito__0123456789abcdef0123456789abcd12.png")
        check(note is not None and note.get("artist") == "ren ito" and note.get("tags") == ["lumen", "night"] and note.get("post") == "55",
              "Gelbooru: the original from its page, the artist tag, the tags")
        await ws.close()

        # ---- Danbooru's and e621's safe-mode mirrors: the button is there too, and the post is read (kept as the page it's from)
        for url, name, want in (
                ("https://safebooru.donmai.us/posts/778", "__drawn_by_ren_ito__11111111111111111111111111111111.png",
                 {"site": "danbooru", "page": "https://safebooru.donmai.us/posts/778", "artist": "ren ito", "tags": ["original", "scenery", "lighthouse"]}),
                ("https://e926.net/posts/12", "__drawn_by_fen_wilder__33333333333333333333333333333333.png",
                 {"site": "e621", "page": "https://e926.net/posts/12", "artist": "fen wilder", "tags": ["fox", "outside"], "description": "Morning walk"})):
            host = url.split("/")[2]
            ws, c = await M.tab(url, scale=1)
            await c.wait("document.images[0] && document.images[0].complete", 20)
            await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
            for _ in range(24):
                there = await own(c).js(f"!!({btn} && !{btn}.hidden)")
                if there:
                    break
                await asyncio.sleep(0.25)
            check(there, f"{host}: the Save button is on the picture")
            if there:
                for _ in range(24):
                    if await own(c).js(f"{btn}.querySelector('img').complete"):
                        break
                    await asyncio.sleep(0.25)
                check(await own(c).js(f"{btn}.querySelector('img').naturalWidth > 0"), "  with its icon (the page may load it)")
                await own(c).js(f"{btn}.click()")
                note = await saved(name)
                check(note is not None and all(note.get(k) == v for k, v in want.items()),
                      f"  the post is read: the original, its artist and tags, as {want['site']}'s, from the page it's on ({note and note.get('page')})")
            await ws.close()

        # ---- a post that can't be read (the site changed, or didn't answer): saved as the page shows it, and said so
        ws, c = await M.tab("https://danbooru.donmai.us/posts/779", scale=1)
        await c.wait("document.images[0] && document.images[0].complete", 20)
        await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
        await own(c).wait(f"{btn} && !{btn}.hidden", 10)
        await own(c).js(f"{btn}.click()")
        note = await saved("sample-22222222222222222222222222222222.png")
        check(note is not None and not note.get("artist") and not note.get("tags") and note.get("page") == "https://danbooru.donmai.us/posts/779",
              "a post that can't be read: the picture is saved as the page shows it, with the page it's on")
        for _ in range(40):
            label = await own(c).js(f"{btn}.textContent.trim() + ' | ' + {btn}.title")
            if "Saved" in label or "Didn't" in label:
                break
            await asyncio.sleep(0.25)
        check(label.startswith("Saved as shown |") and "couldn't read this post" in label and "without its artist" in label,
              f"  and the button says so, not that it's saved like any other ({label[:70]}…)")
        await ws.close()

        # ---- "Save from this page" with the popup closed while it's saving (the real one closes as soon as you click elsewhere)
        swws = await M.websockets.connect(sw["webSocketDebuggerUrl"], max_size=None)
        swc = M.CDP(swws)
        told = "new Promise((r) => chrome.notifications.getAll((all) => r(Object.keys(all || {}).filter((k) => k.startsWith('ml-gallery-page-')))))"
        check(await swc.js(told) == [], "Save from this page, the popup open: it says how it went itself (no notification)")
        ws, c = await M.tab("https://www.pixiv.net/en/artworks/600", scale=1)
        await c.wait("document.images[0] && document.images[0].complete", 20)
        r = await pop.js("""chrome.tabs.query({}).then(async (ts) => { for (const t of ts) { const r = await chrome.runtime.sendMessage({ type: 'galleryPage', tabId: t.id });
            if (r && r.known && r.items && r.items.length === 3) return r; } return null; })""")
        check(bool(r), "a 3-page set to save")
        if r:
            await pop.js(f"void chrome.runtime.sendMessage({{ type: 'gallerySave', items: {json.dumps(r['items'])} }}); 1")
            msg = ""
            for _ in range(40):
                msg = await pop.js("document.getElementById('galleryMsg').textContent")
                if re.match(r"^Saving \d of 3…$", msg):
                    break
                await asyncio.sleep(0.1)
            check(bool(re.match(r"^Saving \d of 3…$", msg)), f"  the popup says how far it's got ({msg!r})")
            await pws.close()
            check(close_pages(f"chrome-extension://{ext_id}/popup.html") == 1, "  the popup is closed while it's saving")
            g = None
            for _ in range(120):
                g = await swc.js("chrome.storage.local.get({ gsave: null }).then((s) => s.gsave)")
                if g and g.get("done"):
                    break
                await asyncio.sleep(0.25)
            notes = [await saved(f"600_p{n}.png", timeout=5) for n in (0, 1, 2)]
            check(g and g.get("done") and g.get("saved") == 3 and not g.get("failed") and all(notes), f"  the save carries on to the end ({g and g.get('saved')} of 3 saved)")
            ids = await swc.js(told)
            check(g and ids == [f"ml-gallery-page-{g['id']}"], f"  and a notification says how it went ({ids})")
            pws, pop = await M.tab(f"chrome-extension://{ext_id}/popup.html", 380, 1000)
            msg = ""
            for _ in range(40):
                msg = await pop.js("document.getElementById('galleryMsg').textContent")
                if msg.startswith("Saved"):
                    break
                await asyncio.sleep(0.25)
            check(msg == "Saved 3. They're in the Gallery's New downloads.", f"  the popup, opened again, says it too ({msg!r})")
            await asyncio.sleep(0.5)
            check(await swc.js("chrome.storage.local.get({ gsave: null }).then((s) => s.gsave)") is None, "  once")
        await ws.close()

        # ---- a server that stops half way: the save is given up on (after a minute; after 5 s here), not waited for for ever
        ws, c = await M.tab("https://www.pixiv.net/en/artworks/610", scale=1)
        await c.wait("document.images[0] && document.images[0].complete", 20)
        await own(c).wait(btn, 20)
        await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
        await own(c).wait(f"{btn} && !{btn}.hidden", 10)
        t = time.time()
        await own(c).js(f"{btn}.click()")
        await own(c).wait(f"/^Didn/.test({btn}.textContent.trim())", 20)
        why = await own(c).js(f"{btn}.title")
        check("stopped sending" in why and time.time() - t < 15, f"a picture whose server goes quiet half way is given up on, and why is said ({why!r}, {time.time() - t:.0f} s)")
        await ws.close()

        # ---- videos: the button on a site's player (whose controls lie over the video), and what is saved
        async def film_button(url, selector):
            ws, c = await M.tab("about:blank", scale=1)
            await c.call("Page.navigate", url=url)  # (an address with & in it: opened as a new tab's, it would be cut there)
            await c.wait(f"document.querySelector({selector!r}) && document.readyState === 'complete'", 20)
            await own(c).wait(btn, 20)
            await c.js(f"""(() => {{ const e = document.querySelector({selector!r}), r = e.getBoundingClientRect();
                e.dispatchEvent(new MouseEvent('mouseover', {{ bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }})); }})()""")
            await own(c).wait(f"{btn} && !{btn}.hidden", 10)
            await own(c).js(f"{btn}.click()")
            return ws, c

        async def settled(c):
            label = ""
            for _ in range(60):
                label = await own(c).js(f"{btn}.textContent.trim() + ' | ' + {btn}.title")
                if re.match(r"^(Saved|Didn't|Can't)", label):
                    break
                await asyncio.sleep(0.25)
            return label

        def on_disk(name):
            p = os.path.join(folder, name)
            if not os.path.isfile(p):
                return b""
            with open(p, "rb") as f:
                return f.read()

        ws, c = await film_button("https://www.pixiv.net/en/artworks/700", "canvas")
        note, label = await saved("700_p0.webp"), await settled(c)
        shown = []
        if note:
            with Image.open(os.path.join(folder, "700_p0.webp")) as im:
                size, loop = im.size, im.info.get("loop")
                for i in range(im.n_frames):
                    im.seek(i)
                    im.load()
                    shown.append((im.convert("RGB").getpixel((320, 200)), im.info.get("duration")))
        near = len(shown) == 3 and all(ms == want_ms and max(abs(a - b) for a, b in zip(px, color)) < 12 for (px, ms), (color, want_ms) in zip(shown, FRAMES))
        check(note is not None and near and size == (640, 400) and loop == 0 and [note.get(k) for k in ("site", "post", "artist", "title", "tags")] == ["pixiv", "700", "Mika", "Waves", ["sea"]],
              f"Pixiv animation: its frames are made one animated WebP, each frame for its own time, playing for ever, with its note ({shown})")
        check(label.startswith("Saved ✓"), f"  the button says it's saved ({label!r})")
        await ws.close()

        ws, c = await film_button("https://x.com/inkling_jp/status/1712345678901234999", "#controls")
        note = await saved("inkling_jp-1712345678901234999-20240406_101112-gif1.mp4")
        check(note is not None and on_disk("inkling_jp-1712345678901234999-20240406_101112-gif1.mp4") == MP4 and [note.get(k) for k in ("site", "artist", "tags")] == ["x", "inkling_jp", ["sea"]],
              f"X: a GIF (an MP4 there) is saved from under the player's controls, with the account and the hashtags ({note and note.get('artist')})")
        await ws.close()

        before = sorted(os.listdir(folder))
        ws, c = await film_button("https://x.com/inkling_jp/status/1712345678901235000", "#controls")
        label = await settled(c)
        r = await pop.js("""chrome.tabs.query({}).then(async (ts) => { for (const t of ts) { const r = await chrome.runtime.sendMessage({ type: 'galleryPage', tabId: t.id });
            if (r && r.known && r.error) return r; } return null; })""")
        check(label.startswith("Can't save |") and "in pieces" in label and sorted(os.listdir(folder)) == before and r and r.get("items") == [] and "in pieces" in r.get("error", ""),
              f"  an X video has no file to save: the button and Save from this page say so, and nothing is saved ({label!r}; {r})")
        await ws.close()

        ws, c = await film_button("https://danbooru.donmai.us/posts/780", "video")
        name = "__drawn_by_ren_ito__44444444444444444444444444444444.webm"
        note = await saved(name)
        check(note is not None and on_disk(name) == WEBM and note.get("artist") == "ren ito" and note.get("tags") == ["original", "animated", "sea"],
              f"Danbooru: an animation kept as a zip is saved as the video Danbooru made of it, with its artist and tags ({note and note.get('src')})")
        await ws.close()
        ws, c = await film_button("https://gelbooru.com/index.php?page=post&s=view&id=56", "video")
        name = "__drawn_by_ren_ito__5555555555555555555555555555eeee.mp4"
        note = await saved(name)
        check(note is not None and on_disk(name) == MP4 and note.get("artist") == "ren ito", f"Gelbooru: a video post's video, with its artist ({note and note.get('src')})")
        await ws.close()

        # ---- CivitAI: the picture itself, from the panel on an image's page. ComfyUI isn't running here, which is when the
        #      Gallery's way matters most; the file as it was uploaded is saved, named by what it is, with its note
        civ = lambda n: os.path.join(folder, n)  # noqa: E731
        pbtn, said = f"{R}.querySelector('button[data-act=picture]')", f"({R}.querySelector('[data-said=picture]') || {{}}).textContent || ''"

        async def from_panel(number):
            ws, c = await M.tab(f"https://civitai.com/images/{number}", scale=1)
            x = Own(c)
            await c.wait("document.images.length === 2 && [...document.images].every((i) => i.complete)", 20)
            await open_panel(x, pbtn)
            return ws, x

        ws, x = await from_panel("2001")
        both = await x.js(f"[...{R}.querySelectorAll('.acts button')].map((b) => b.textContent)")
        await x.press(pbtn)
        note = await saved("civitai_2001.png")
        check(both == ["Save picture for the Gallery", "Save recipe for later"] and note is not None,
              f"CivitAI: Save picture for the Gallery, on an image's page, saves the file as it was uploaded, named by what it is (a PNG, whatever its address says) ({both})")
        if note:
            check([note.get(k) for k in ("site", "post", "artist", "artist_url", "page", "title")]
                  == ["civitai", "2001", "lantern_maker", "https://civitai.com/user/lantern_maker", "https://civitai.com/images/2001", None]
                  and note.get("src") == f"https://image.civitai.com/{CIV_KEY}/{CIV['2001'][0]}/original=true/{CIV['2001'][0]}.jpeg",
                  f"  the note: CivitAI, the image's number, who posted it, its page ({note.get('site')}, {note.get('post')}, {note.get('artist')})")
            with Image.open(civ("civitai_2001.png")) as im:
                im.load()
                written, size = im.text.get("parameters"), im.size
            with open(civ("civitai_2001.png"), "rb") as f:
                data = f.read()
            check(written == CIV_TEXT and size == (640, 900) and len(data) > len(CIV["2001"][1]) and data[:33] == CIV["2001"][1][:33] and data.endswith(CIV["2001"][1][33:]),
                  f"  the file had no generation data: CivitAI's is written into it as its parameters, and nothing else in it is changed ({(written or '')[:40]!r}…)")
        for _ in range(20):
            told = await x.js(said)
            if told:
                break
            await asyncio.sleep(0.25)
        check("CivitAI's was written into it" in told and await x.js(f"{pbtn}.disabled && {pbtn}.textContent") == "✓ Picture saved for the Gallery", f"  and the panel says so ({told!r})")
        check(len(CIV_ASKED) >= 3 and all(not cookies for _, cookies in CIV_ASKED) and any(isinstance(q, dict) and q.get("imageId") == "2001" for q, _ in CIV_ASKED),
              f"  CivitAI's API and its picture server are asked without cookies ({len(CIV_ASKED)} requests)")
        # the recipe for the Gallery is still there beside it
        await x.press(f"{R}.querySelector('button[data-act=recipe]')")
        left = []
        for _ in range(40):
            left = [n for n in os.listdir(folder) if re.match(r"^civitai-2001 \d+\.mlrecipe\.json$", n)]
            if left:
                break
            await asyncio.sleep(0.25)
        try:
            await x.wait(f"{R}.querySelector('button[data-act=recipe]').textContent === '✓ Recipe saved for later'", 10)
        except RuntimeError:
            left = []
        check(len(left) == 1,
              f"  Save recipe for later still leaves the image's recipe note ({left})")
        refused = [await x.js("chrome.runtime.sendMessage(%s).then((r) => (r && r.error) || 'answered')" % m) for m in (
            "{ type: 'galleryImage', url: 'https://example.com/images/5', shown: 'https://example.com/x.png' }", "{ type: 'galleryImage', url: 'https://civitai.com/models/5' }",
            "{ type: 'gallerySave', items: [{ src: 'https://image.civitai.com/a/b/width=450/c.jpeg' }] }")]
        check(refused == ["Only a CivitAI image can be saved from here"] * 2 + ["not from this page"], f"  CivitAI's script saves a CivitAI image by its page, and nothing else ({refused})")
        await ws.close()

        async def told_after(x, number, name):
            await x.press(pbtn)
            note = await saved(name)
            told = ""
            for _ in range(20):
                told = await x.js(said)
                if told:
                    break
                await asyncio.sleep(0.25)
            data = b""
            if note:
                with open(civ(name), "rb") as f:
                    data = f.read()
            return note, told, data == CIV[number][1]

        ws, x = await from_panel("2002")
        note, told, same = await told_after(x, "2002", "civitai_2002.jpg")
        check(note is not None and same and "the generation data the file came with" in told, f"  a file that came with its generation data is saved as it is, byte for byte ({told!r})")
        await ws.close()
        ws, x = await from_panel("2004")
        note, told, same = await told_after(x, "2004", "civitai_2004.webp")
        check(note is not None and same and "this kind of file can't be given it" in told, f"  a kind of file nothing is written into is saved as it is, and the panel says its data isn't in it ({told!r})")
        await ws.close()
        ws, x = await from_panel("2006")
        note, told, same = await told_after(x, "2006", "civitai_2006.mp4")
        check(note is not None and same and note.get("artist") == "lantern_maker" and "the video as it was uploaded" in told, f"  a video is saved as it was uploaded, named as one, and the panel says its data isn't written into it ({told!r})")
        await ws.close()
        ws, x = await from_panel("2007")
        note, told, same = await told_after(x, "2007", "civitai_2007.png")
        check(note is not None and same and note.get("post") == "2007" and "couldn't be read first" in told, f"  one that can't be read is downloaded as CivitAI has it, and the panel says so ({told!r})")
        await ws.close()
        ws, x = await from_panel("2003")
        note, told, same = await told_after(x, "2003", "civitai_2003.jpg")
        check(note is not None and same and [note.get(k) for k in ("site", "post", "page", "artist")] == ["civitai", "2003", "https://civitai.com/images/2003", None]
              and "Neither the file nor CivitAI has generation data" in told,
              f"  an image CivitAI's API doesn't show: the picture the page shows, as it was uploaded, with its page and number ({told!r})")
        await ws.close()

        # ---- the same from the right-click menu or Save from this page, on an image's page: the page's own image gets all
        #      of that; another picture shown there is a picture of that page, like anywhere else
        ws, c = await M.tab("https://civitai.com/images/2005", scale=1)
        await c.wait("document.images.length === 2 && [...document.images].every((i) => i.complete)", 20)
        shown = await c.js("[...document.images].map((i) => ({ src: i.src, page: location.href, title: document.title }))")
        s = await pop.js(f"chrome.runtime.sendMessage({{ type: 'gallerySave', items: {json.dumps(shown)} }})")
        note, other = await saved("civitai_2005.jpg"), await saved(f"{CIV_OTHER[0]}.png", timeout=10)
        written = ""
        if note:
            with Image.open(civ("civitai_2005.jpg")) as im:
                written = (im.getexif().get_ifd(0x8769).get(0x9286) or b"")[8:].decode("utf-16-be")
        check(s.get("saved") == 2 and note is not None and written == CIV_TEXT and [note.get(k) for k in ("site", "post", "artist", "title")] == ["civitai", "2005", "lantern_maker", None],
              f"CivitAI, saved from the page (right-click, Save from this page): the page's own image, full size, with its number, who posted it and its generation data ({written[:30]!r}…)")
        check(other is not None and [other.get(k) for k in ("site", "post", "artist", "page", "title")] == [None, None, None, "https://civitai.com/images/2005", "Image posted by lantern_maker"],
              f"  another picture shown on that page is saved full size as a picture of the page, not as that image ({other and other.get('page')})")
        await ws.close()

        # ---- the right-click menu is registered
        menu = await swc.js("new Promise((r) => chrome.contextMenus.update('ml-gallery', {}, () => r(!chrome.runtime.lastError)))")
        check(menu, "right-click: the Save to Model Librarian Gallery menu is there")

        # ---- the extension updated while a page is open (the last check: the extension is loaded anew): its Save button
        #      says to reload the page, where it used to stay on "Saving…"
        ws, c = await M.tab("https://www.pixiv.net/en/artworks/555", scale=1)
        await c.wait("document.images[0] && document.images[0].complete", 20)
        await own(c).wait(btn, 20)
        await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
        await own(c).wait(f"{btn} && !{btn}.hidden", 10)
        # (and a save under way, which the update stops: said in a notification, as nobody has the popup open)
        await pws.close()
        close_pages(f"chrome-extension://{ext_id}/popup.html")
        await swc.js("chrome.storage.local.set({ gsave: { id: 'cut', total: 3, at: 1, saved: 1, failed: 0, done: false } }).then(() => 1)")
        await c.js("document.images[0].id = 'same'; 1")
        path = os.path.join(M.EXT, "manifest.json")
        with open(path, encoding="utf-8") as f:
            new = json.load(f)
        with open(path, "w", encoding="utf-8") as f:
            json.dump({**new, "version": new["version"] + ".1"}, f)
        try:
            await asyncio.wait_for(swc.js("chrome.runtime.reload()"), 3)
        except Exception:  # noqa: BLE001 (the worker is gone before it answers)
            pass
        await swws.close()
        await asyncio.sleep(3)
        sw = await worker()
        swws = await M.websockets.connect(sw["webSocketDebuggerUrl"], max_size=None)
        swc = M.CDP(swws)
        cut = {}
        for _ in range(20):
            cut = await swc.js("Promise.all([chrome.storage.local.get({ gsave: null }), chrome.notifications.getAll()]).then(([{ gsave }, n]) => ({ stopped: !!(gsave && gsave.stopped), told: Object.keys(n) }))")
            if cut["stopped"] and "ml-gallery-page-cut" in cut["told"]:
                break
            await asyncio.sleep(0.25)
        check(cut["stopped"] and "ml-gallery-page-cut" in cut["told"], f"a save the browser stopped half way: a notification says so when the popup is closed ({cut})")
        c.own = Own(c)  # (the updated extension's script, in a world of its own)
        every = f"{ROOTS}.filter((r) => !r.querySelector('.panel') && r.querySelector('button > img')).length"
        await own(c).wait(btn, 10)
        n = await own(c).js(every)
        before = len([x for x in os.listdir(folder) if x.startswith("555_p0")])
        await c.js("document.images[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))")
        await own(c).wait(f"{btn} && !{btn}.hidden", 10)
        await own(c).js(f"{btn}.click()")
        label = ""
        for _ in range(40):
            label = await own(c).js(f"{btn}.textContent.trim()")
            if not label.startswith("Saving") and label != "Save":
                break
            await asyncio.sleep(0.25)
        after = len([x for x in os.listdir(folder) if x.startswith("555_p0")])
        check(n == 1 and label == "Saved ✓" and after > before and await c.js("!!document.getElementById('same')"),
              f"the extension updated while the page is open: its Save button works on, without loading the page again, and there is one of it ({n}, {label!r})")
        await ws.close()
        await swws.close()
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
    downloads = tempfile.mkdtemp(prefix="ml_gallery_dl_")
    cert, key = os.path.join(certs, "cert.pem"), os.path.join(certs, "key.pem")
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1",
                    "-subj", "/CN=www.pixiv.net", "-addext", "subjectAltName=" + ",".join(f"DNS:{h}" for h in HOSTS)], check=True, capture_output=True)
    ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    ctx.load_cert_chain(cert, key)
    app = web.Application()
    app.router.add_route("GET", "/{tail:.*}", sites)
    r = web.AppRunner(app)
    await r.setup()
    try:
        await web.TCPSite(r, SITES_AT, 443, ssl_context=ctx).start()
        await run(check, downloads)
    finally:
        await r.cleanup()
        shutil.rmtree(certs, ignore_errors=True)
        shutil.rmtree(downloads, ignore_errors=True)
    print("\nFAILED: %d" % fails if fails else "\nALL PASSED")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
