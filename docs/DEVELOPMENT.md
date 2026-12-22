# Development

## Layout

| Path | What it is |
|---|---|
| `manifest.json` | Manifest V3. Bump `version` on every change. |
| `background.js` | Service worker: the queue, finding ComfyUI, sending downloads, following progress, the `Origin` header rule. |
| `content/sites.js` | The panel on HuggingFace file pages and CivArchive pages. |
| `content/civitai.js` | The panel on CivitAI model pages (self-contained: content scripts can't import modules; lives in a closed shadow root, out of the page's reach). |
| `popup.html/js/css` | Toolbar popup: connection, queue, ComfyUI address. |
| `lib/queue.js` | The queue as pure functions (tested). |
| `lib/civitai.js` | CivitAI model pages and API (tested). |
| `lib/fit.js` | Which file suits this PC: format from the file name, verdict and score per file, the recommendation (tested). |
| `lib/comfy.js` | Talking to Model Librarian: direct, or through an open ComfyUI tab (tested). |
| `lib/gallery.js` | Saving pictures for Model Librarian Gallery: names, full-size addresses, the `.mlg.json` note (tested). |
| `lib/booru.js` | Characters from booru posts (Prompto's import): reading a post, a character's look from Danbooru's related tags, sorting tags, what's filed into Model Librarian's `characters.json` (its `smf/charstore.py` says what it takes) and the `.mlchar.json` left for the Gallery (tested). |
| `content/booru.js` | **+ Character** beside a post's character tags and the panel that sorts them. |
| `content/gallery.js` | On the sites it knows: the **Save** button on pictures, and each site's reader (the post's full pictures, artist, title, tags) for it, the right-click menu and the popup. |
| `offscreen.html/js` | Holds a Pixiv original (fetched with Pixiv as the referrer) as a `blob:` URL for `chrome.downloads`, which can't send a referrer. |
| `tools/make_icons.py` | Toolbar icons from `docs/images/icon.png`. |
| `tools/check.py` | The check before a release: the unit tests, then the three browser suites. |
| `tools/media/make_media.py` | README screenshots on staged pages (see below). |

## Model Librarian's side

Besides the Recipes routes (`/recipe/analyze`, `/recipes`) and `/download`, the extension uses these routes Model Librarian (≥ 1.11.0) serves under `/sm-fetcher` (`smf/ext.py`, `smf/routes/ext_routes.py` in that repo):

| Route | Does |
|---|---|
| `GET /ext/hello` | `{app: "model-librarian", version, models_root, free_bytes, civitai_key, active_downloads, system}`; `system` (1.12.0+): `gpu, vram_total, capability, budget, fast {fp8, nvfp4, mxfp8, int8}, formats, loaders {gguf, nunchaku}` |
| `POST /ext/lookup` | `{version_ids, hashes, model_ids}` → which are already in the library (`have` / `downloading` / `missing`; models: `have` / `update`) |
| `POST /ext/download` | `{version_id, file_id?, dry_run?}` → `started` (with the job), `have`, `downloading` or `planned` |
| `POST /ext/companions` | `{base_model, file_name}` → `{family, source, companions: [{folder, name, url, have, alt}]}` from ComfyUI's workflow templates (1.13.0+) |
| `POST /ext/companion-download` | `{base_model, file_name, name}` → one of those, downloaded (only listed files) |
| `GET /ext/model?id=` | A CivitAI model's versions and files (1.14.0+) |
| `POST /ext/civarchive` | `{sha256}` → yours, or CivArchive's live copies planned into a folder (1.15.0+). With CivArchive turned off in Model Librarian's Settings it answers 409 (1.30.2+), which the panel shows as an answer, not an error, and doesn't ask again until it's opened again |
| `POST /ext/download-url` | `{url, folder, dry_run?}` → a HuggingFace file into the folder picked (1.15.0+) |
| `GET /ext/jobs?ids=` | Progress of those downloads |

## Running it

Load the folder unpacked (`chrome://extensions` → Developer mode → Load unpacked). After editing, press reload on the extension's card and refresh CivitAI tabs (an old content script loses its connection to a reloaded extension).

## Tests

```bash
node --test
```

Node 20+. The tests cover the queue, CivitAI parsing and the ComfyUI client with fake responses.

`python tests/e2e_gallery.py` runs saving pictures in headless Edge on staged copies of Pixiv (whose originals refuse a request without its referrer), X, Danbooru, Gelbooru, DeviantArt and Pawchive, and of Danbooru's and e621's safe-mode mirrors: the **Save** button, the note beside each picture, a post that can't be read (**Saved as shown**), **Save from this page** (also with the popup closed while it saves: the notification, and the popup opened again), the right-click menu, and the **Save** button of a page that was open while the extension was updated (**Reload the page**). Downloads go to a throwaway folder (the profile's download folder: Edge's DevTools download override would rename the files).

`python tests/e2e_features.py` runs the extension in headless Edge on the staged pages below (sample CivitAI pages and a recording sample Model Librarian; never real sites): the **↑ Get update** badge (and the lookup through Model Librarian when CivitAI's public API won't show a model), the card badges (a page sitting still isn't searched again; a card added or reused gets its badge), a collection's background job, the open panel staying where it was scrolled when a download's progress draws it again, the panel's **Get the missing ones** box being kept, the version list and HuggingFace's folder list changed from the keyboard (the panel follows, the list keeps the focus, the next click counts, and an open list isn't closed by a redraw), a CivArchive page with CivArchive turned off in Model Librarian, the popup's Cancel and Retry in Model Librarian, and the right-click menu. It needs what `make_media.py` needs.

The three suites share `tests/e2e_util.py`: it finds the extension's own service worker by its name (a browser's built-in extensions can have a `background.js` too, as Edge 159 does), closes the popup's page, and reaches the extension's own world in a page. The panels and the Save button sit in closed shadow roots, so that a script on the site can't read them or press their buttons; the suites look at them from that world (`Own`), where `chrome.dom.openOrClosedShadowRoot` opens them, and check from the page's side that they are closed. They keep their throwaway profile, downloads and certificate in the temp folder: point `TMP`/`TEMP` somewhere (`tests/out/` is ignored by git) to keep them out of the system's.

`python tools/check.py` runs the unit tests and then the three suites, with the temp folder set to `tests/out/tmp`. It is the check before a release (see Releasing).

`python tests/e2e_characters.py` runs **+ Character** in headless Edge on staged Danbooru and Gelbooru posts with a made-up character and a fake Model Librarian: the button, the panel's sort, a tag moved, Save (with the post's small picture), a character you have offered as an outfit, the `.mlchar.json` left for the Gallery when ComfyUI isn't running (and, with Model-Librarian-Gallery beside this repo, the Gallery filing it into a made-up data folder), **Link to a character** on a staged CivitAI LoRA page you have (sent to Model Librarian by its file), and the right-click menu. `ML_E2E_SHOTS=<folder>` also saves a screenshot of the panel.

## README screenshots

```bash
python tools/media/make_media.py
```

Writes `docs/images/*.png` (except the icon) from staged pages: a local HTTPS server answers for civitai.com and huggingface.co in a headless Edge started with `--host-resolver-rules` (and `--ignore-certificate-errors` for its throwaway certificate), serving neutral sample pages and API answers with the art in `tools/media/samples/`; a fake Model Librarian answers on 127.0.0.1:8211. The extension runs unchanged. Needs Edge, Python with aiohttp, websockets and Pillow (ComfyUI's environment), openssl on PATH (Git for Windows), and port 443 free. The popup's ComfyUI list also shows whatever real ComfyUI answers on 8188/8000/8189 at the time.

## Releasing

**A push to `main` that changes `version` in `manifest.json` submits that version to the Chrome Web Store for review** (`.github/workflows/store.yml`; `store/LISTING.md` → Publishing from GitHub has the setup). GitHub runs only the unit tests on the way, so before the push:

1. `python tools/check.py`: the unit tests and the three browser suites, one after the other. All of it passes.
2. Bump `version` in `manifest.json` and commit, one commit per release.
3. Push. The workflow uploads the ZIP, submits it, and tags the commit `v<version>`: the tags say which commit each store version is.

The store takes a version number once. A build that is rejected, or turns out broken, needs a new version and another review. The listing's text, pictures and privacy answers aren't in the upload: they are pasted in the dashboard by hand, from `store/LISTING.md`.

To have GitHub ask before every submission, add yourself as a required reviewer on the `stores` environment (the repo's Settings → Environments → stores).

Users of the unpacked extension reload it. `python tools/package.py` builds the same ZIP by hand.
