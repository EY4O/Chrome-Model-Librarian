# Guide

Everything the extension can do, how each part works, and what each permission is for. New here? Start with the [README](../README.md).

## Contents

- [Everything it can do](#everything-it-can-do)
- [Installing and updating](#installing-and-updating)
- How it works: [Talking to ComfyUI](#talking-to-comfyui) · [Which file suits your PC](#which-file-suits-your-pc) · [Text encoders and VAEs](#text-encoders-and-vaes) · [Images, posts and collections](#images-posts-and-collections) · [Badges](#badges) · [HuggingFace and CivArchive](#huggingface-and-civarchive) · [Several ComfyUIs and notifications](#several-comfyuis-and-notifications) · [The queue](#the-queue) · [Where files go](#where-files-go) · [Saving pictures for Model Librarian Gallery](#saving-pictures-for-model-librarian-gallery) · [Characters from Danbooru, Gelbooru, Safebooru and e621](#characters-from-danbooru-gelbooru-safebooru-and-e621) · [Privacy and permissions](#privacy-and-permissions)

# Everything it can do

- ⬇️ **One click per file** — on CivitAI model pages (every version and file: full, pruned, fp16, a bundled VAE), HuggingFace file and repository pages, and CivArchive pages (live copies of models removed from CivitAI).
- ★ **Best file for your PC** — rates every file against your GPU, its VRAM (keeping room for the text encoder) and the formats your ComfyUI runs at full speed (FP8, NVFP4, INT8/INT4, GGUF), and says why the others are slower.
- 🧩 **Everything it needs** — a diffusion model's text encoder and VAE, from ComfyUI's own workflow templates (official links): marked when you have them, fetched with the model if you like.
- 🖼️ **Every model an image used** — on a CivitAI image or post, the checkpoint and every LoRA it used, in one click; saved as a recipe in Model Librarian. ComfyUI not running? **Save recipe for later** keeps it until it is. **Save picture for the Gallery** saves the image itself, with its generation data, for the Gallery's library.
- ✅ **Knows what you have** — **✓ Have** and **↑ Get update** badges on CivitAI's model cards (one click gets the newer version), **✓ In your library** in the panel (by version, SHA256 or file name), and nothing downloaded twice. Files land in the right ComfyUI folder, sorted by base model.
- 🖱️ **Right-click any model link** — **Download with Model Librarian** on a CivitAI model link queues its best file for your PC, without opening the page.
- ⏳ **Queue while ComfyUI is closed** — clicks wait in the extension and start when ComfyUI is reachable; the popup shows progress, with **Cancel** and **Retry** that act in Model Librarian itself, and a notification says when each download is done.
- 📚 **Collections and save for later** — get every missing model of a CivitAI collection (the best file of each), or star a model to come back to.
- 🖼️ **Save pictures and videos for Model Librarian Gallery** — right-click any picture or video (**Save to Model Librarian Gallery**), use the **Save** button on them (turned on site by site) on Pixiv, X, DeviantArt, Danbooru, Gelbooru, Safebooru, yande.re, Konachan, e621 and Pawchive, or pick from a post's pictures in the popup (**Save from this page**). Each is saved full size into `Downloads\Model Librarian Gallery` with a note of its page, artist, title and tags, which the Gallery's **New downloads** files with it. The Gallery needn't be open.
- 👤 **Characters from the boorus** — a **+ Character** button beside each character tag on Danbooru, Gelbooru, Safebooru and e621 opens a panel that sorts the character's usual look into appearance, outfit and skip (from Danbooru's related tags and the post). Click a tag to move it, then **Save**: it goes into Model Librarian's character list (1.24.0+), the one the Gallery shares. ComfyUI not running? It's kept, and added when it is (or sooner by the Gallery). Saving a picture from a post offers the characters in it you don't have yet, to add or to link to one of yours. On a CivitAI LoRA page, a LoRA you have gets **Link to a character** (Model Librarian 1.26.0+): Character Select loads it for that character, with its trigger words.
- 🖥️ **Works with Comfy Desktop, and several ComfyUIs** — talks to ComfyUI directly (no browser tab needed); pick which ComfyUI gets the downloads, including one on another PC (e.g. over Tailscale).
- 🔒 **Keys stay home** — CivitAI and HuggingFace keys live in Model Librarian; the extension never sees them. A model CivitAI only shows to signed-in users is looked up through Model Librarian (1.21.0+), with your key, so it still works.

It needs Model Librarian 1.15.2 or newer in ComfyUI. A few things need a newer one, named beside them. If ComfyUI answers without it, or with an older one, the popup says so and how to get or update it (0.11.0+).

# Installing and updating

From the Chrome Web Store it updates by itself. In Edge, the same page works once you allow extensions from other stores (Edge offers it on the page, or **edge://extensions → Allow extensions from other stores**).

To update a copy installed from source: pull or unzip the new version over the old one, then press the reload arrow on the extension's card.

It looks for ComfyUI on ports 8188, 8000 (Comfy Desktop) and 8189 by itself; another address goes under **ComfyUI and settings** in the popup.

# How it works

## Talking to ComfyUI

ComfyUI refuses requests from other origins (like an extension) when it listens on 127.0.0.1 or localhost, unless it was started with `--enable-cors-header`. The extension's own requests to those addresses are sent without an `Origin` header (a `declarativeNetRequest` rule that only applies to requests the extension itself makes), so they get through without changing how ComfyUI starts and without a ComfyUI tab, which matters for Comfy Desktop's own window. If ComfyUI still refuses, the request is run inside an open ComfyUI tab, where it's same-origin.

Websites can't use this: the rule only matches requests from this extension, and everything else still meets ComfyUI's own check.

Model Librarian (1.30.6+) answers only ComfyUI's own page and this extension. When it refuses a request, for instance because ComfyUI was opened under a name it doesn't know, the popup shows Model Librarian's own reason, which says what to do (0.12.0+).

## Which file suits your PC

Model Librarian reports what decides it: the GPU and its VRAM (minus the headroom set in its **Settings**), which quantized formats this ComfyUI runs at full speed on that GPU (ComfyUI's own checks), and whether the GGUF and Nunchaku loaders are installed. The extension reads each file's format from its name (CivitAI's format tags are often wrong), then rates it:

- **✓** fits in the VRAM budget and runs natively;
- **◐** works, but slower: part of it runs from RAM, or the format isn't native on this GPU (NVFP4 and MXFP8 need an RTX 50-series, FP8 an RTX 40-series);
- **✗** can't load here (e.g. a GGUF file without ComfyUI-GGUF).

A standalone diffusion model (a "Diffusion Model" or GGUF file, not an all-in-one checkpoint) also loads a text encoder. ComfyUI can move the encoder out of VRAM while sampling, so its whole size isn't held back, but about 2 GB (or the encoder's own size, if smaller) is kept free for it, as model makers advise; each file says so and names the encoder (Krea 2's is `qwen3vl_4b_fp8_scaled`, 4.9 GB).

The **★ Best for your GPU** pick is the file with the most precision that still fits and runs fast; among equals, the newest version. Text encoders and VAEs are never picked. In the version list, ★ marks the pick and ✓ / ◐ / ✗ the best file of each version.

<img src="images/panel-best.png" width="370" alt="The panel: the best file for an RTX 4070, and what else the model needs">

## Text encoders and VAEs

A "Diffusion Model" file (or a GGUF) is only the core of the model: ComfyUI also loads a text encoder and a VAE for it. Model Librarian reads ComfyUI's own workflow templates, which list the files each official workflow loads with their folder and download link, picks the templates of the model's base family (Krea 2, Flux, Wan, Qwen, Z-Image, ...) and among those the one whose model file is most like yours, and shows its text encoders and VAE under **Also needs**:

- **✓ In your library** when you have the file, in any subfolder;
- **≈ you have …** when you have the same encoder in another precision (e.g. `t5xxl_fp8` instead of `t5xxl_fp16`);
- **Download** otherwise (or **Get N** for all of them): Model Librarian downloads from the template's official link, with the SHA256 from HuggingFace.

Only files on that list can be downloaded this way, and nothing is suggested for families without a template (all-in-one checkpoints like SDXL already include theirs).

## Images, posts and collections

On a CivitAI image page, **Get its models with Model Librarian** sends the page's link to Model Librarian, which reads the image's generation data from CivitAI (the same reader as its Recipes tab) and plans every model it names: the checkpoint or diffusion model, the LoRAs (with their strengths), the VAE. Each shows **✓ In your library**, **Download**, or why it can't be downloaded (removed, early access). **Get all missing** queues the rest; **Save as recipe** keeps it in Model Librarian's Recipes. **Open in ComfyUI** (0.15.0+, Model Librarian 1.29.0) opens the recipe there, in the Recipes tab, ready to fill your workflow; nothing is queued. If no page of ComfyUI is open, the panel says so and links to it. On a post, pick the image first.

**Save picture for the Gallery** (0.12.0+), on an image's page or on one image of a post, saves the picture itself for Model Librarian Gallery: the file as it was uploaded (not the smaller one the page shows) into `Downloads\Model Librarian Gallery` as `civitai_<id>.png` or `.jpg`, with a note of its page and who posted it. Most CivitAI files carry their generation data; where the file has none and CivitAI lists some (it was typed in on the site), that is written into the saved file the way A1111 writes it (a PNG's `parameters`, a JPEG's EXIF comment), so the Gallery shows the prompt, the settings and the models. A WebP, a GIF or a video (0.13.0+) is saved as it is. It works with or without ComfyUI running. The right-click menu and **Save from this page** do the same for the image of the page you're on.

ComfyUI not running? On an image's page, **Save recipe for later** (called **Save recipe for the Gallery** before 0.16.0) keeps its recipe for when ComfyUI is back ([what waits for ComfyUI](#what-waits-for-comfyui)). It also leaves `civitai-<id> <time>.mlrecipe.json` (the image's link) in `Downloads\Model Librarian Gallery`. Model Librarian Gallery (1.21.0+, with **Recipes** on in its Settings) reads the image from CivitAI and saves its recipe into Model Librarian's Recipes, the same ones its Recipes tab shows, while it's open. On a post, open one of its images first.

On a collection page, the panel lists the models whose cards are on the page. **Get all N missing** queues the best file of each for your PC (or the newest version's main file), and **Get all N updates** the newer version of each one you have. It runs in the background, with its progress in the panel, so you can close the panel or leave the page; it carries on if the browser restarts the extension. Up to 200 are taken in one go: with more, the button says **Get the first 200 of N missing**, and the next click takes the ones after them (0.14.1+). One collection is queued at a time: start another meanwhile and it waits its turn (0.10.6+), and its panel says so. Which models are missing is counted once Model Librarian has answered, so with ComfyUI closed the panel says that instead of offering all of them. Only cards that are loaded count, so scroll down first for long collections.

## Badges

A model you have also says how many of your own pictures used it, and the strength you usually give it (0.17.0+): "In 340 of your pictures, usually at 0.7", under **✓ In your library** on CivitAI and in a HuggingFace repository's list, and when you point at a **✓ Have** badge. Model Librarian Gallery counts them and Model Librarian passes it on, so it takes a version of each that shares this; without it, nothing is shown.

Every model card on CivitAI (home, search, a user's page, a collection) is checked against your library by model id: **✓ Have** when Model Librarian has a file of that model, **↑ Get update** when a newer version of one you have is out (from Model Librarian's update check). Click **↑ Get update** to queue the newer version's best file for your PC without opening the card. On a model page, a version you have with a newer one out shows **You have v1; v2 is newer** with **Get update**. The answers are cached for two minutes.

Right-click a CivitAI model link anywhere for **Download with Model Librarian**: the best file for your PC (or the version the link points at) is queued, and a notification says so.

## HuggingFace and CivArchive

- **HuggingFace**: on a model file's page (`.safetensors`, `.gguf`, `.ckpt`, …), pick the ComfyUI folder (it's guessed from the path, e.g. Comfy-Org's `split_files/vae/`, and the name) and download; the SHA256 HuggingFace lists is checked. It is marked as yours when that SHA256 is in your library. A folder can hold one file of a name: when another file of that name is on its way there, or is there already and Model Librarian can't tell whether it's this one, the panel says **Name taken** instead of offering the download, so that one isn't taken for the other (0.14.1+). From Model Librarian 1.30.12 on, the two are compared, and a different file is named as such; an older one can't tell for a file in some folders, such as `text_encoders`, even when it's yours. Pick another folder for it, or rename the one you have.
- **A HuggingFace repository**: on a model repository's front page, or a folder of its **Files** tab, the panel lists every model file in it (up to 200), each with its size, the folder guessed for it and its own **Download**. The ones in your library already are marked (by SHA256). The list is HuggingFace's own, read when you open the panel, as the signed-in you: a private or gated repository you can see is listed too.
- **CivArchive**: every file the page links by SHA256 is looked up: already yours, or its live copies (CivitAI re-uploads, HuggingFace mirrors) planned into the right folder by Model Librarian, and copies on other hosts as links. On a model page, CivitAI's own download is offered first (CivArchive uses CivitAI's ids). If asking CivArchive is turned off in Model Librarian's **Settings** (1.30.2+), the panel says so; open it again after turning it back on.

<img src="images/hf-panel.png" width="370" alt="The panel on a HuggingFace file page">

## Several ComfyUIs and notifications

**ComfyUI and settings** in the popup lists every ComfyUI answering on ports 8188, 8000 and 8189 (with its Model Librarian version) and the addresses you added; choose which one gets the downloads, or **Find it** to use the first one answering. A notification appears when a download finishes or fails (switch it off there too), and **Get a model's missing text encoder and VAE with it** decides whether those come along automatically.

<img src="images/popup-settings.png" width="340" alt="Choosing which ComfyUI gets the downloads">

## The queue

Each click is stored in the extension first (`chrome.storage`), so nothing is lost if ComfyUI is closed, restarts or the browser restarts. The queue is sent when a Model Librarian answers: every 30 seconds while something waits, when a ComfyUI tab finishes loading, when you open a panel or the popup, and right after a click. With nothing waiting, the extension sleeps (0.16.0+). Once Model Librarian has a download, the extension follows its progress every 2 seconds. If CivitAI fails for a moment, the item is tried again a few times before it's marked as failed. **Cancel** stops a download in Model Librarian too; **Retry** carries on in Model Librarian from where the file stopped when it still has the download (an interrupted or cancelled one), and sends it again otherwise. A ComfyUI that stops answering for 10 minutes has its downloads marked as failed, with Retry, instead of spinning for ever, and finished items are cleared from the list after two weeks.

A version that's paid or early access for now (CivitAI says until when) offers **Get it on <date>**: it waits in the downloads list (**⏰ Waiting until …** in the popup) and starts by itself once that day has passed, with **Try now** if you've bought it. A download CivitAI refuses for that reason turns into such a wait by itself, and a failed one can be set to **Wait for <date>**.

<img src="images/panel-waiting.png" width="370" alt="A paid early-access version, with the day it becomes free">

## What waits for ComfyUI

Characters and recipes you save while ComfyUI is closed are sent to Model Librarian when it's back (0.16.0+), also after the browser was closed. ComfyUI is looked for every 2 minutes while any wait, and whenever you open the popup or a panel. A notification says what was sent, and the popup shows what still waits and, for a day, what was sent.

Each is also left as a small file in `Downloads\Model Librarian Gallery`, so Model Librarian Gallery can take it first. It arrives once: if the file is gone, the Gallery took it (or you deleted it) and nothing is sent; if it's still there, the extension removes it and sends what it holds. Until then the file stays in the browser's download list. If you clear that list, the extension can't follow the file any more: it sends what Model Librarian doesn't have yet and leaves the file for the Gallery, which may then add a recipe a second time. Up to 100 wait; more than that are left for the Gallery only.

Reading a recipe needs CivitAI to answer Model Librarian, as it does when ComfyUI is running. What fails is tried again, at most an hour apart, and the popup says why, with **Forget it** to stop trying. An image without generation data has no recipe, and you're told so.

## Where files go

Model Librarian decides, from CivitAI's details of that version: the folder for the model type (`checkpoints`, `loras`, `embeddings`, `vae`, `controlnet`, `upscale_models`, `animatediff_models`, `hypernetworks`), and for checkpoints, LoRAs and diffusion models a subfolder named for the base model (the names Organize uses). A GGUF "checkpoint" goes to `diffusion_models`, a version's bundled VAE file to `vae`. Workflows, wildcards and training data aren't model files and aren't downloaded. A file that's already there, or already downloading, isn't started again.

## Saving pictures for Model Librarian Gallery

- **Right-click** any picture or video, on any site: **Save to Model Librarian Gallery**. On the sites below it's saved as the post has it; elsewhere, as the page shows it, with the page's address and title.
- On **Pixiv, X, DeviantArt, Danbooru, Gelbooru, Safebooru, yande.re, Konachan, e621 and Pawchive** (and Danbooru's and e621's safe-mode mirrors, safebooru.donmai.us and e926.net), a **Save** button appears on the pictures you rest the mouse on, once the site is turned on (0.14.0+): in the popup, under **Save button on picture sites**, tick it and allow it in Chrome. A page already open gets the button at once, and unticking a site gives its access back. The right-click menu and **Save from this page** work without that, except on Pixiv, which gives its files only to its own pages. The extension reads the post: the full-size original (Pixiv's original file, X's original size, DeviantArt's full view, a booru's original, Pawchive's file rather than its thumbnail), the artist and their page, the title and text, and the tags. Pixiv only gives its originals with Pixiv as the referrer, so those are fetched by the extension first and then saved.
- **Videos** (0.13.0+): a booru post's video, a GIF on X (X keeps it as an MP4), a video on DeviantArt, Pawchive or CivitAI, and on other sites a video the page has the file of. A **Pixiv animation** is made one animated WebP: Pixiv keeps it as a zip of its frames, which the Gallery doesn't take, so they are put together on your PC, each shown for its own time. A video a site plays in pieces, as X does with all but its GIFs, has no file to save: the button says **Can't save**, and why.
- When a post can't be read (the site changed, or didn't answer), the picture is still saved, as the page shows it, and the button says **Saved as shown** instead of **Saved ✓**: it may be smaller than the original, and it comes without its artist, title or tags. Rest the mouse on the button for why.
- **Save from this page** (in the toolbar popup) shows the post's pictures (every page of a Pixiv set), all ticked: untick any, then **Save**. On other sites it lists the page's big pictures and videos. The popup closes as soon as you click anywhere else; the save carries on. Open the popup again to see how far it has got, and if it's closed when the save ends, a notification says how it went.
- Each picture lands in `Downloads\Model Librarian Gallery`, under a name the Gallery reads the artist from where the site has one (`12345678_p0.png`, `…_by_artist_d1a2b3c.png`, `__…_drawn_by_artist__md5.png`, `handle-id-date-img1.jpg`), and beside it `<name>.mlg.json`: the page, the artist and their page, the title, the text and the tags. Model Librarian Gallery (1.7.0 or newer) offers that folder in **New downloads**; filing a picture gives it its artist and source, the tags (marked as from the site) and the title as its note, and the note file goes. If Chrome saves somewhere other than your Downloads folder, add that folder's `Model Librarian Gallery` to the Gallery's **Settings → New downloads**.

## Characters from Danbooru, Gelbooru, Safebooru and e621

- Turn the booru on in the popup first (**Save button on picture sites**, 0.14.0+).
- On a post, **+ Character** sits beside each character tag (or right-click the page: **Add characters from this post**). A panel opens on the page with every character in the post, the one you clicked ticked.
- Each character's usual look comes from Danbooru: the general tags on most of its solo, general-rated posts (all its general-rated posts when it has few solo ones), with how often each appears. The post's own tags join in; with several characters, a tag goes to the one it belongs to most. Hair, eyes and the like go under **Appearance**, clothes and accessories under **Outfit**, the rest (the scene, expressions) under **Skip**. Click a tag to move it: appearance → outfit → skip. e621's characters are sorted from the post alone, its species counted as appearance. A character's look is asked of Danbooru once a week at most.
- Name the character, its series and the outfit, then **Save**. A character you have already (by its tag) gets the post as another outfit, named after the post, and any appearance tags it didn't have; **New character** makes a separate one instead.
- **Link to one of yours** (0.9.0+, Model Librarian 1.27.0): for a character you don't have by its tag, pick one of yours instead (search by name or alias; one with the same name in either order and no tag yet is picked to start with). It gets the booru tag (when it has none), the series (when it has none), the post's look and an outfit; its name stays yours. Listing yours needs ComfyUI running.
- **After a save:** saving a picture from a Danbooru post shows a small bar on the page when the post has characters you don't have yet (**Add or link…** opens the panel with just those). The saved note lists the post's characters too, so the Gallery's **New downloads** offers them as well.
- It's filed into Model Librarian's character list (`characters.json` in its shared data folder), with a small picture of the post when the post is rated general. When ComfyUI isn't running (or its Model Librarian is older than 1.24.0), it's kept until it is ([what waits for ComfyUI](#what-waits-for-comfyui)), and also saved as `<tag> <time>.mlchar.json` in `Downloads\Model Librarian Gallery`: if Model Librarian Gallery (1.15.0+) is open first, it adds it to the same list.
- Danbooru and e621 are asked without your cookies, so your accounts there aren't involved.

## Privacy and permissions

- **civitai.com / .green / .red, huggingface.co, civarchive.com** — to show the panel; CivitAI's public API is read for model versions and files, and for an image you save (where its file is, who posted it, its generation data), and HuggingFace's own file list for a repository when you open the panel on one. A CivitAI picture you save is read from CivitAI's picture server, which lets any site read it: no permission is needed for that, and no cookies are sent.
- **127.0.0.1 / localhost** — to reach Model Librarian in ComfyUI. Another address is asked for when you save it.
- **storage, alarms, notifications** — the queue, what waits for ComfyUI, looking for it while something waits, and the notices: a download finished or failed, what was sent when ComfyUI came back, how a right-click **Download** or **Save** went, what **Add characters** found, and how a **Save from this page** went when the popup was closed meanwhile. **contextMenus** — **Download with Model Librarian** on CivitAI model links, **Save to Model Librarian Gallery** on pictures and videos, **Add characters from this post** on booru posts. **scripting** — the fallback through an open ComfyUI tab, the **Save** and **+ Character** buttons on the picture sites you turn on, and reading the page you use the right-click menu or **Save from this page** on. **declarativeNetRequestWithHostAccess** — the header rule above, and Pixiv's referrer for its originals.
- **Pixiv, X, DeviantArt, Danbooru (and safebooru.donmai.us), Gelbooru, Safebooru, yande.re, Konachan, e621 (and e926), Pawchive** — not asked for when you install (0.14.0+): each is turned on in the popup, where Chrome asks you, and off again there. If you had the extension before 0.14.0, the sites it already had stay on. On a site that is on, the extension's script runs on its pages to show the **Save** button and to read a post's pictures, artist and tags for saving. **i.pximg.net** — comes with Pixiv: its originals are fetched from it. **Danbooru, Gelbooru, Safebooru, e621 and e926 (and their pictures' servers)** — to read a post and a character's related tags for **+ Character**, and the post's small picture. **downloads, downloads.ui** — to save pictures and videos, and the characters and recipes left for the Gallery, into `Downloads\Model Librarian Gallery` (Chrome's download bubble is kept quiet while it does). **activeTab** — the right-click menu and **Save from this page**, on the tab you use them in. **offscreen** — a page with no window that holds a Pixiv original for the downloader, and puts a Pixiv animation's frames together.

Nothing is sent anywhere else, and the extension stores no keys.

<sub>Screenshots use staged pages and sample data, not real CivitAI or HuggingFace content.</sub>
