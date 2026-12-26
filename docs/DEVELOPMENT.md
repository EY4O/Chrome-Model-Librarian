# Development

## Layout

| Path | What it is |
|---|---|
| `manifest.json` | Manifest V3. Bump `version` on every change. |
| `background.js` | Service worker: the queue, finding ComfyUI, sending downloads, following progress, the `Origin` header rule. |
| `content/shared.js` | What the scripts in web pages share: the panels' building blocks, the download list's keys, which page this is, HuggingFace's addresses, file lists and folder guesses, the names pictures are saved under. Content scripts can't import modules, so the manifest lists it before `civitai.js` and `sites.js`, and `lib/sites.js` before `gallery.js`; the unit tests load this very file (tested). |
| `content/sites.js` | The panel on HuggingFace file pages, HuggingFace repository pages (every model file, from HuggingFace's own file list) and CivArchive pages. |
| `content/civitai.js` | The panel on CivitAI model, collection, image and post pages (it lives in a closed shadow root, out of the page's reach). |
| `popup.html/js/css` | Toolbar popup: connection, queue, ComfyUI address. |
| `lib/queue.js` | The queue as pure functions (tested). |
| `lib/civitai.js` | CivitAI model pages and API, and an image as the API gives it (tested). |
| `lib/fit.js` | Which file suits this PC: format from the file name, verdict and score per file, the recommendation (tested). |
| `lib/comfy.js` | Talking to Model Librarian: direct, or through an open ComfyUI tab (tested). |
| `lib/gallery.js` | Saving pictures for Model Librarian Gallery: names, full-size addresses, the `.mlg.json` note, a CivitAI image as a picture to save (tested). |
| `lib/embed.js` | A picture's own generation data: whether a file carries any (PNG text, EXIF in a JPEG or WebP), writing A1111's text into a PNG or JPEG that has none, and CivitAI's data as that text (tested). What it writes is what Model Librarian Gallery reads (`mlgallery/meta/imagemeta.py` there): a change to either is worth checking against the other. |
| `lib/sites.js` | The picture sites, each turned on by itself (0.14.0): what Chrome is asked for, the scripts registered for it, and what to give back when it is turned off (tested). |
| `lib/waiting.js` | The characters and recipes that wait for ComfyUI: when the service worker wakes up by itself, when a failed one is tried again, what's said (tested). Sending them is in `background.js` (`deliver`). |
| `lib/asks.js` | Who may ask the service worker what: each content script's messages, allowed only from the pages that script is put on, and what a page's script may hand over (tested). |
| `lib/booru.js` | Characters from booru posts (Prompto's import): reading a post, a character's look from Danbooru's related tags, sorting tags, what's filed into Model Librarian's `characters.json` (its `smf/charstore.py` says what it takes) and the `.mlchar.json` left for the Gallery (tested). |
| `content/booru.js` | **+ Character** beside a post's character tags and the panel that sorts them. |
| `content/gallery.js` | On the sites it knows: the **Save** button on pictures, and each site's reader (the post's full pictures, artist, title, tags) for it, the right-click menu and the popup. |
| `lib/ugoira.js` | A Pixiv animation as one file: reading the zip of its frames, and putting frames that are each a WebP into one animated WebP (tested). |
| `offscreen.html/js` | Holds a Pixiv original (fetched with Pixiv as the referrer) as a `blob:` URL for `chrome.downloads`, which can't send a referrer. Reads a CivitAI picture before it is handed on: its kind comes from the file, and `lib/embed.js` gives it CivitAI's generation data when it has none. Makes a Pixiv animation one animated WebP (`lib/ugoira.js`; the browser decodes and encodes the frames). |
| `tools/make_icons.py` | Toolbar icons from `docs/images/icon.png`. |
| `tools/check.py` | The check before a release: the unit tests, then the four browser suites, side by side. |
| `tools/package.py` | Builds the ZIP the store gets (`dist/model-librarian-<version>.zip`). |
| `tools/store_publish.py` | Uploads that ZIP to the Chrome Web Store and submits it (run by `.github/workflows/store.yml`). |
| `tests/*.test.mjs` | The unit tests (`node --test`). |
| `tests/e2e_*.py`, `tests/e2e_util.py` | The four browser suites and what they share (see Tests). |
| `tools/media/make_media.py` | README screenshots on staged pages (see below). |

## Model Librarian's side

Besides the Recipes routes (`/recipe/analyze`, `/recipes`) and `/download`, the extension uses these routes Model Librarian (≥ 1.15.2, `MIN_ML` in `lib/comfy.js`; an older one is refused) serves under `/sm-fetcher` (`smf/ext.py`, `smf/routes/ext_routes.py` in that repo):

| Route | Does |
|---|---|
| `GET /ext/hello` | `{app: "model-librarian", version, models_root, free_bytes, civitai_key, active_downloads, system}`; `system` (1.12.0+): `gpu, vram_total, capability, budget, fast {fp8, nvfp4, mxfp8, int8}, formats, loaders {gguf, nunchaku}` |
| `POST /ext/lookup` | `{version_ids, hashes, model_ids}` → which are already in the library (`have` / `downloading` / `missing`; models: `have` / `update`). `hashes`: the SHA256s HuggingFace lists for a repository's files |
| `POST /ext/download` | `{version_id, file_id?, dry_run?}` → `started` (with the job), `have`, `downloading` or `planned` |
| `POST /ext/companions` | `{base_model, file_name}` → `{family, source, companions: [{folder, name, url, have, alt}]}` from ComfyUI's workflow templates (1.13.0+) |
| `POST /ext/companion-download` | `{base_model, file_name, name}` → one of those, downloaded (only listed files) |
| `GET /ext/model?id=` | A CivitAI model's versions and files (1.14.0+) |
| `POST /ext/civarchive` | `{sha256}` → yours, or CivArchive's live copies planned into a folder (1.15.0+). With CivArchive turned off in Model Librarian's Settings it answers 409 (1.30.2+), which the panel shows as an answer, not an error, and doesn't ask again until it's opened again |
| `POST /ext/download-url` | `{url, folder, dry_run?}` → a HuggingFace file into the folder picked (1.15.0+). `have` with `by_name: true` (1.30.12+): a file of that name is there, and it can't tell whether it's this one; a different file there, or on its way there, is a 400 that says so. Before 1.30.12 `have` may be for the name alone (`onlyTheName` in `background.js`) |
| `GET /ext/jobs?ids=` | Progress of those downloads |
| `POST /jobs/<id>/cancel`, `POST /jobs/<id>/retry` | The popup's Cancel and Retry, in Model Librarian itself (a retry carries on from where the file stopped) |
| `GET /ext/characters` | Your characters (id, tag, name, aliases, series, outfits), for **+ Character** and **Link to a character** (1.24.0+) |
| `POST /ext/characters` | `{character, picture}` → a character from a booru post filed into `characters.json` (1.24.0+; linked to one of yours 1.27.0+) |
| `POST /characters/<id>/lora` | `{name}` → a LoRA you have, as that character's |

Every POST carries a JSON body and `Content-Type: application/json`, also one with nothing to say (`{}`; `bodyOf` in `lib/comfy.js`).

A refusal that says why (`{"error": "..."}`, as Model Librarian's route guard answers with 403 from 1.30.6) is shown in its own words: `said` in `lib/comfy.js` takes the text as plain text, on one line, 500 characters at most. A 403 with no such body is ComfyUI's own origin check, and keeps the line about `--enable-cors-header`.

## Running it

Load the folder unpacked (`chrome://extensions` → Developer mode → Load unpacked). After editing, press reload on the extension's card and refresh CivitAI tabs (an old content script loses its connection to a reloaded extension).

## Tests

```bash
node --test
```

Node 20+. The tests cover the queue and the collections waiting their turn, CivitAI's API answers, the ComfyUI client with fake responses, which file suits a PC, the names and notes of saved pictures, a picture's own generation data (found, and written into a PNG or JPEG), a Pixiv animation's frames put together, characters from booru posts, who may ask the service worker what, and `content/shared.js` as the pages run it.

`python tests/e2e_gallery.py` runs saving pictures in headless Edge on staged copies of Pixiv (whose originals refuse a request without its referrer), X, Danbooru, Gelbooru, DeviantArt and Pawchive, and of Danbooru's and e621's safe-mode mirrors: the **Save** button, the note beside each picture, a post that can't be read (**Saved as shown**), **Save from this page** (also with the popup closed while it saves: the notification, and the popup opened again), the right-click menu, a picture whose server goes quiet half way (given up on: a minute in the extension, 5 seconds in the copy the suite runs), a save the browser stopped half way (the notification), the **Save** button of a page that was open while the extension was updated (it works on, and there is one of it), a post's description read as text (markup in it does nothing), a picture site's script refused anything but saving pictures, videos (a Pixiv animation made one WebP and its frames read back, a GIF on X from under the player's controls, an X video that has no file to save, a Danbooru animation kept as a zip, a Gelbooru video), and CivitAI's **Save picture for the Gallery** (staged image pages, CivitAI's API and its picture server with its redirect to the file store: a PNG given CivitAI's generation data, a JPEG that has its own saved byte for byte, a WebP saved as it is, a video saved as it was uploaded, a file that can't be read first, an image the API doesn't show, the same from **Save from this page**, no cookies sent, and CivitAI's script refused anything but a CivitAI image). It points the extension at a port nothing listens on first, so a ComfyUI of yours is never asked. Downloads go to a throwaway folder (the profile's download folder: Edge's DevTools download override would rename the files).

`python tests/e2e_features.py` runs the extension in headless Edge on the staged pages below (sample CivitAI pages and a recording sample Model Librarian; never real sites): the **↑ Get update** badge (and the lookup through Model Librarian when CivitAI's public API won't show a model), the card badges (a page sitting still isn't searched again; a card added or reused gets its badge), a collection's background job (and a second collection waiting its turn behind it), a collection of more than 200, two files of a HuggingFace repository with one name, a click in the popup while its list changes, a page's script asking only for what its own panel does, the open panel staying where it was scrolled when a download's progress draws it again, the panel's **Get the missing ones** box being kept, a HuggingFace repository's model files (both pages of HuggingFace's list, the one in the library marked, nothing asked before the panel is opened, one file's folder changed and queued), the version list and HuggingFace's folder list changed from the keyboard (the panel follows, the list keeps the focus, the next click counts, and an open list isn't closed by a redraw), a CivArchive page with CivArchive turned off in Model Librarian, a download cancelled while it was being handed to Model Librarian (it stays cancelled, and is stopped there), the popup's Cancel and Retry in Model Librarian, the right-click menu, and the popup saying where Model Librarian comes from when ComfyUI answers without it or with one too old. It needs what `make_media.py` needs.

`python tests/e2e_sites.py` turns the picture sites off and on: what an update from 0.10.0 leaves on, a site turned off with its page open, all of them off as after installing, and **Save from this page** on a site that is off, from a click on the toolbar button (DevTools' `Extensions.triggerAction`). Only a person can answer Chrome's question, so that is stood in for.

What is on is what `chrome.permissions` says, kept nowhere else. Measured in Edge: hosts an older version had under `host_permissions` stay granted when an update makes them optional; hosts that were only in `content_scripts` don't. The published 0.10.0 had them all as host permissions. The pictures and characters suites use that to have the sites on (`staged_ext`, `turn_on_all`): they load a copy with 0.10.0's hosts and update it.

The four suites share `tests/e2e_util.py`: it makes the copy of the extension each suite runs, which looks for ComfyUI on a dead port until the suite says otherwise (so yours is never asked), it finds the extension's own service worker by its name (a browser's built-in extensions can have a `background.js` too, as Edge 159 does), closes the popup's page, and reaches the extension's own world in a page. The panels and the Save button sit in closed shadow roots, so that a script on the site can't read them or press their buttons; the suites look at them from that world (`Own`), where `chrome.dom.openOrClosedShadowRoot` opens them, and check from the page's side that they are closed. They keep their throwaway profile, downloads and certificate in the temp folder: point `TMP`/`TEMP` somewhere (`tests/out/` is ignored by git) to keep them out of the system's.

`python tools/check.py` runs the unit tests and then the four suites side by side (about a minute), with the temp folder set to `tests/out/tmp`. Each suite has a lane of its own (`ML_LANE`, `tests/e2e_util.py`): the staged sites on 127.0.0.1 to .4, port 443, and its own port for the fake Model Librarian (8211 to 8214) and for DevTools (9334 to 9337). What each says is kept in `tests/out/check-<suite>.log`. A suite run by itself is in lane 0. It is the check before a release (see Releasing).

`python tests/e2e_characters.py` runs **+ Character** in headless Edge on staged Danbooru and Gelbooru posts with a made-up character and a fake Model Librarian: the button, the panel's sort, a tag moved, Save (with the post's small picture), a character you have offered as an outfit, the `.mlchar.json` left for the Gallery when ComfyUI isn't running (and, with Model-Librarian-Gallery beside this repo, the Gallery filing it into a made-up data folder), what waited for ComfyUI sent once when it's back after the browser was closed and opened again, **Link to a character** on a staged CivitAI LoRA page you have (sent to Model Librarian by its file), and the right-click menu. `ML_E2E_SHOTS=<folder>` also saves a screenshot of the panel.

## README screenshots

```bash
python tools/media/make_media.py
```

Writes `docs/images/*.png` (except the icon) from staged pages: a local HTTPS server answers for civitai.com and huggingface.co in a headless Edge started with `--host-resolver-rules` (and `--ignore-certificate-errors` for its throwaway certificate), serving neutral sample pages and API answers with the art in `tools/media/samples/` (600×800, the website's own sample pictures; number 13 is the image page's); `hero.png`, the picture at the top of the README, is the whole model page with its panel open; a fake Model Librarian answers on 127.0.0.1:8211. The extension runs unchanged. Needs Edge, Python with aiohttp, websockets and Pillow (ComfyUI's environment), openssl on PATH (Git for Windows), and port 443 free. The popup's ComfyUI list (`popup-settings.png`) also shows whatever real ComfyUI answers on 8188/8000/8189 at the time: look at it before committing it. Since 0.10.5 the panels sit in closed shadow roots, which a page's own scripts can't open: the script looks into them as the extension's own script in the page (an expression with `R` or `OPEN` in it is run by `CDP.js` in the extension's world there), as the suites do with `Own` in `tests/e2e_util.py`.

## Releasing

**A push to `main` that changes `version` in `manifest.json` submits that version to the Chrome Web Store for review** (`.github/workflows/store.yml`; `store/LISTING.md` → Publishing from GitHub has the setup). GitHub runs only the unit tests on the way, so before the push:

1. `python tools/check.py`: the unit tests and the four browser suites. All of it passes.
2. Bump `version` in `manifest.json` and commit, one commit per release.
3. Push. The workflow uploads the ZIP, submits it, and tags the commit `v<version>`: the tags say which commit each store version is.

The store takes a version number once. A build that is rejected, or turns out broken, needs a new version and another review. The listing's text, pictures and privacy answers aren't in the upload: they are pasted in the dashboard by hand, from `store/LISTING.md`.

To have GitHub ask before every submission, add yourself as a required reviewer on the `stores` environment (the repo's Settings → Environments → stores).

Users of the unpacked extension reload it. `python tools/package.py` builds the same ZIP by hand.
