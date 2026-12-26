# Chrome Web Store listing: Model Librarian

**Item ID:** `dnopofnpaeindcbbgfhfjkbnjmmjjkcc` ([store page](https://chromewebstore.google.com/detail/model-librarian/dnopofnpaeindcbbgfhfjkbnjmmjjkcc)).

Paste each section into the matching field of the [Developer Dashboard](https://chrome.google.com/webstore/devconsole), the same account as Linemark. The images are in `store/images/`; rebuild them with `python tools/store_images.py`. Build the upload ZIP with `python tools/package.py`.

---

## Package

New versions upload themselves: a push to main that changes `"version"` in `manifest.json` runs `.github/workflows/store.yml`, which tests, builds the ZIP, uploads it and submits it for review (see **Publishing from GitHub** below). By hand: **Package → Upload new package** with `dist/model-librarian-<version>.zip` (git-ignored, so build it first), then **Submit for review**.

The upload only replaces the package and the summary (the manifest `description`). The description, images and privacy answers below are edited in the dashboard by hand when they change.

## Store listing tab

**Name** (from the manifest): `Model Librarian`

**Summary** (the manifest `description`, 126 of 132 characters):
> One-click downloads from CivitAI and HuggingFace into ComfyUI via Model Librarian, pictures for its Gallery, booru characters.

**Category:** Developer Tools (or the closest the dashboard offers)

**Language:** English

**Description** (plain text):

```
The browser side of Model Librarian, a free, open-source model manager for ComfyUI.

It needs Model Librarian (1.15.2 or newer) installed in the ComfyUI you download into. ComfyUI doesn't have to be open when you click: downloads wait in the extension and start when it is.

One click per file
A download panel on every CivitAI model page, every version and file: full, pruned, fp16, a bundled VAE. Also on HuggingFace file pages, on a HuggingFace repository (every model file in it, each into its folder) and on CivArchive pages.
Model Librarian does the download inside ComfyUI: the right folder for the model's type, a subfolder for its base model, a SHA256 check, resume, metadata and a preview.

The best file for your PC
Every file is rated against your GPU, its VRAM and the formats your ComfyUI runs at full speed (FP8, NVFP4, INT8/INT4, GGUF), with the reason the others are slower.
A diffusion model's text encoder and VAE are marked when you have them, and fetched with the model if you like.

Knows what you have
Have and Update badges on CivitAI's model cards, and In your library in the panel. Nothing is downloaded twice.
On a CivitAI image or post, the checkpoint and every LoRA it used, in one click, saved as a recipe.

Saves pictures and videos for Model Librarian Gallery
Right-click any picture, or use the Save button on supported art sites, and it's saved full size to your Downloads folder with a note of its page, artist, title and tags, ready for the Gallery to file.
The Save button on picture sites is turned on site by site, in the popup.
Videos as well: a booru post's video, a GIF on X, a CivitAI video, and a Pixiv animation, made into one animated WebP. (Videos X plays in pieces can't be saved.)
On a CivitAI image, Save picture for the Gallery saves the image itself with its generation data, so the Gallery shows its prompt, settings and models.

Characters from the boorus
A + Character button beside each character tag on Danbooru, Gelbooru, Safebooru and e621 sorts the character's usual look into appearance and outfit tags, and saves it to Model Librarian's character list, the one the Gallery shares.
Saving a picture from a Danbooru post offers the characters in it you don't have yet, to add or to link to one of yours.
On a CivitAI LoRA page, a LoRA you have can be linked to a character, so Character Select loads it with its trigger words.

Your keys stay home
CivitAI and HuggingFace keys live in Model Librarian, never in the extension. No account, no analytics, and nothing is sent to the developer.
```

**Graphic assets** (all in `store/images/`):

| Field | File | Size |
|---|---|---|
| Store icon | `icon-128.png` | 128×128 |
| Screenshot 1: "The best file for your PC." The CivitAI panel recommending a file for an RTX 4070 | `screenshot-1.png` | 1280×800 |
| Screenshot 2: "Every model an image used." The image-page panel | `screenshot-2.png` | 1280×800 |
| Screenshot 3: "Know what you already have." Have and Update badges on model cards | `screenshot-3.png` | 1280×800 |
| Screenshot 4: "Waits until ComfyUI is ready." The popup's queue | `screenshot-4.png` | 1280×800 |
| Screenshot 5: "HuggingFace and CivArchive too." The HuggingFace panel | `screenshot-5.png` | 1280×800 |
| Small promo tile | `promo-small.png` | 440×280 |
| Marquee promo tile | `promo-marquee.png` | 1400×560 |

The screenshots use the README captures in `docs/images/`, taken on staged pages with sample data (not real CivitAI or HuggingFace content).

**Homepage URL:** `https://librarian.eternalpose.io/`
**Support URL:** `https://github.com/EY4O/Chrome-Model-Librarian/issues`

**Mature content** (under Additional fields): on. The extension works with sites that also host adult content (Danbooru, Gelbooru, e621 and others), and Google asks for the setting then. Without it the store rejected 0.14.0 on 25 December 2026 (violation "Grey Nickel", citing the description). With it, only people signed in to an adult Google account can get the extension, and signed-out visitors don't find it in the store's search.

---

## Privacy tab

**Single purpose:**
> Send models, pictures and characters from the web to the user's own Model Librarian apps: model files into their ComfyUI, pictures into their Model Librarian Gallery folder, and characters into their Model Librarian character list.

**Permission justifications:**

| Permission | Justification |
|---|---|
| `storage` | Keeps on the user's device: their settings (their ComfyUI address), the download queue, the saved-for-later list, collection progress, what their ComfyUI last reported (its version and free space), a copy of their character list, the characters and recipes waiting for their ComfyUI or the Gallery, Danbooru's tag suggestions for a week, and how far a "Save from this page" has got. |
| `alarms` | Looks for ComfyUI every 30 seconds (or 2 minutes) while something waits for it, so what the user clicked or saved while it was closed is sent once it's reachable. With nothing waiting there is no alarm. |
| `scripting` | At the user's request: shows the Save and + Character buttons on the picture sites the user has turned on; reads the page the user right-clicks a picture on or uses "Save from this page" on; and, when ComfyUI can't be reached directly, runs the request to Model Librarian inside the user's open ComfyUI tab. |
| `declarativeNetRequestWithHostAccess` | Changes headers only on the extension's own requests: removes the Origin header on requests to the user's local ComfyUI (127.0.0.1 / localhost), which otherwise refuses them, and sets Pixiv's referrer on requests to i.pximg.net, which won't serve full-size pictures without it. |
| `notifications` | Says when a download finishes or fails, how a right-click "Download with Model Librarian" or "Save to Model Librarian Gallery" went, what "Add characters from this post" found, how a "Save from this page" went when the popup was closed meanwhile, and, once, if an update turned a picture site off. |
| `contextMenus` | Adds "Download with Model Librarian" on CivitAI model links, "Save to Model Librarian Gallery" on pictures and videos, and "Add characters from this post" on booru posts. |
| `downloads` | Saves the pictures and videos the user chooses, with a small note of their page, artist, title and tags, into Downloads\Model Librarian Gallery. A CivitAI image is saved there with its generation data in the file. When ComfyUI isn't running, a character the user adds and the recipe note of a CivitAI image they save are written into the same folder, for Model Librarian Gallery to pick up. |
| `downloads.ui` | Hides the download bubble while several pictures are saved at once, and turns it back on afterwards. |
| `activeTab` | Lets the right-click menu and "Save from this page" read the pictures of the tab the user uses them in, on a picture site they haven't turned on too. |
| `offscreen` | Holds a picture as a blob so the downloader can save it (reason: BLOBS): a Pixiv original, fetched with Pixiv as the referrer; a Pixiv animation, whose frames are put together as one file on the user's PC; and a CivitAI picture, which is read first so that it is saved under the right file type and, when the file has none, with the generation data CivitAI lists for it. |
| Host `http://127.0.0.1/*`, `http://localhost/*` | Talks to Model Librarian in the user's own ComfyUI on their computer. |
| Host `civitai.com`, `civitai.green`, `civitai.red` | Shows the download panel and badges, and reads from CivitAI's public API (without cookies) the public model details for the page the user is on and, when the user saves a CivitAI image, that image's file address, poster and generation data. |
| Content script on `huggingface.co`, `civarchive.com` | Shows the download panel on file, repository and model pages. On a HuggingFace repository, the list of its files is read from HuggingFace's own file-list API by the page's script when the user opens the panel (as the signed-in user, like the page itself). Only the files' SHA256 go further, to the user's own Model Librarian, to mark the ones they have. |
| Optional host `http://*/*`, `https://*/*` | Requested in two cases, each from the user's click and only for the addresses concerned. (1) The user turns on a picture site in the popup (Pixiv, X, DeviantArt, Danbooru, Gelbooru, Safebooru, yande.re, Konachan, e621 or Pawchive): the extension then shows its Save button there, reads the post the user saves, and on Danbooru, Gelbooru, Safebooru and e621 shows + Character. Turning the site off gives the access back. (2) The user sets a ComfyUI address on another computer (for example over Tailscale). |

**Remote code:** No, I am not using remote code. All scripts are packaged with the extension.

**Data usage.** Model Librarian handles the following. It goes to the user's own ComfyUI and their Downloads folder, and is never sent to the developer. Public APIs are asked for what the user is looking at: CivitAI's, without cookies, with the number of the model on the page (its versions and files) or of the image the user saves (its file, poster and generation data); Danbooru's, without cookies, with the tags of a post's characters when the user adds them, and with the post's number when they do so, or save a picture, on Danbooru; e621's, without cookies, with the number of the post whose characters the user adds; and HuggingFace's file list for the repository whose panel the user opens, asked by the page's own script.
- ☑ **Website content:** model details on CivitAI, HuggingFace and CivArchive pages, and the pictures, videos, titles, artists and tags of what the user saves.
- ☑ **Web history:** the address of the page a saved picture, video or model came from, kept in its note.
- Everything else (personal identity, health, financial, authentication, communications, location, user activity): not handled.

**Certify all three:**
- ☑ I do not sell or transfer user data to third parties, outside of the approved use cases.
- ☑ I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- ☑ I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** `https://librarian.eternalpose.io/privacy.html`

It's served by GitHub Pages from EY4O/ComfyUI-Model-Librarian's `docs/` folder (custom domain in `docs/CNAME`), so editing `docs/privacy.html` there and pushing publishes it.

---

## Distribution tab

- **Visibility:** Public.
- **Regions:** all.

## Publishing from GitHub

`.github/workflows/store.yml` runs on a push to main that changes `manifest.json`'s version (or by hand: **Actions → Chrome Web Store → Run workflow**, which submits the version in `manifest.json` now). It runs the tests, builds the ZIP, and `tools/store_publish.py` uploads it and submits it for review with the [Chrome Web Store API](https://developer.chrome.com/docs/webstore/using-api).

It signs in without a key. GitHub vouches that the run is this repository in its `stores` environment ([Workload Identity Federation](https://cloud.google.com/iam/docs/workload-identity-federation)), and Google hands it a one-hour token as Linemark's release service account, `linemark-release@angelic-howl-511200-t5.iam.gserviceaccount.com`. A publisher's dashboard lists only one service account and that one is already there, so both extensions share it (Linemark's `docs/RELEASING.md` has the rest of that setup). One-time setup:

1. In the [Google Cloud console](https://console.cloud.google.com/), signed in as the account that owns Linemark's project, open **Cloud Shell** and run the three commands below.
   - The first picks Linemark's project.
   - The second adds a `model-librarian` provider to its `github` pool that trusts only this repository, by its ID (1427173664) and its owner's (25870429), so a fork or a look-alike repository can't use it.
   - The third lets this repository's runs in `stores` act as the service account. GitHub names them in its "immutable" form, owner and repository IDs included.

   ```bash
   gcloud config set project angelic-howl-511200-t5
   ```

   ```bash
   gcloud iam workload-identity-pools providers create-oidc model-librarian --location=global --workload-identity-pool=github --display-name="Model Librarian" --issuer-uri=https://token.actions.githubusercontent.com --attribute-mapping=google.subject=assertion.sub --attribute-condition="assertion.repository_id=='1427173664' && assertion.repository_owner_id=='25870429'"
   ```

   ```bash
   gcloud iam service-accounts add-iam-policy-binding linemark-release@angelic-howl-511200-t5.iam.gserviceaccount.com --role=roles/iam.workloadIdentityUser --member="principal://iam.googleapis.com/projects/1037985269779/locations/global/workloadIdentityPools/github/subject/repo:EY4O@25870429/Chrome-Model-Librarian@1427173664:environment:stores"
   ```
2. In the Developer Dashboard, **Account**: check that `linemark-release@…` is the service account listed. There's nothing to add.
3. In this repository, **Settings → Secrets and variables → Actions → Variables**: add `CWS_PUBLISHER_ID`, the same value as Linemark's (Dashboard → **Publisher → Settings**). The first run creates the `stores` environment. Add yourself to it as a required reviewer (**Settings → Environments → stores**) if you'd like to approve each submission.
4. **Actions → Chrome Web Store → Run workflow** submits the version in `manifest.json`.

`tools/store_publish.py` still takes a service account's JSON key (`CWS_SERVICE_ACCOUNT_KEY`, with `pip install google-auth requests`) instead of a token, to run it from your own computer.

Each upload needs a higher version than the store's. A version that asks for new site access (0.9.0 added Danbooru's, Gelbooru's and e926's) takes longer to review, and Chrome asks people who have the extension to allow it before it updates.

## Edge Add-ons

The same ZIP goes to [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview), with the same description, images and privacy answers. Linemark's `store/EDGE.md` has the field-by-field steps.

## Before you submit

1. `python tools/check.py`: the unit tests and the four browser suites pass.
2. Bump `"version"` in `manifest.json` for every upload.
3. Push to main: the workflow builds the ZIP and submits it. By hand instead: `python tools/package.py`, then upload `dist/model-librarian-<version>.zip`.
4. The privacy policy page at https://librarian.eternalpose.io/privacy.html loads.
