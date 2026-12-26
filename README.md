<p align="center"><img src="docs/images/icon.png" width="112" alt="Model Librarian"></p>

<h1 align="center">Model Librarian for Chrome</h1>

<p align="center"><b>Send any model on CivitAI to the right ComfyUI folder in one click.</b></p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/model-librarian/dnopofnpaeindcbbgfhfjkbnjmmjjkcc"><img src="https://img.shields.io/badge/Chrome%20Web%20Store-Model%20Librarian-4285F4?logo=googlechrome&logoColor=white" alt="Chrome Web Store"></a>
  <a href="https://github.com/EY4O/Chrome-Model-Librarian/blob/main/LICENSE"><img src="https://img.shields.io/github/license/EY4O/Chrome-Model-Librarian?color=blue" alt="License"></a>
  <a href="https://ko-fi.com/looneth"><img src="https://img.shields.io/badge/Ko--fi-Support-FF813F?logo=ko-fi&logoColor=white" alt="Support on Ko-fi"></a>
</p>

A free extension for Chrome and Edge. It adds a download panel to model pages on CivitAI, HuggingFace and CivArchive, and hands the download to [Model Librarian](https://github.com/EY4O/ComfyUI-Model-Librarian) in ComfyUI. It also saves pictures and characters you find on the web.

![The panel on a model page: the best file for the graphics card, and what else the model needs](docs/images/hero.png)

**[Add to Chrome](https://chromewebstore.google.com/detail/model-librarian/dnopofnpaeindcbbgfhfjkbnjmmjjkcc)** · [Website](https://librarian.eternalpose.io/) · [Guide](docs/GUIDE.md) · [Changelog](CHANGELOG.md)

> **It needs [Model Librarian](https://github.com/EY4O/ComfyUI-Model-Librarian) in your ComfyUI** to download models (1.15.2 or newer; the newest is best).

## ✨ What it does

- ⬇️ **Download in one click** — each file goes to the right folder for its type and base model.
- ★ **Pick the right file** — marks the best one for your graphics card, and says why the others are slower or won't load.
- 🧩 **Get everything it needs** — adds the text encoder and VAE when a model needs them.
- ✅ **See what you have** — badges on CivitAI's model cards show what's in your library, and what has a newer version.
- 🖼️ **Get an image's models** — on a CivitAI image, download every model it used, save it as a recipe, or open it in ComfyUI.
- ⏳ **Click now, download later** — if ComfyUI is closed, downloads wait and start when it's back.
- 🎨 **Save pictures and videos** — right-click one to keep it for the Gallery, with its artist, source and tags on Pixiv, X, Danbooru and other sites it knows. Turn a site on in the popup to get a **Save** button there too (Pixiv needs it on).
- 👤 **Collect characters** — save a character's look from Danbooru and similar sites, ready to use in ComfyUI.
- 🔒 **Keep your keys private** — your CivitAI and HuggingFace keys stay in Model Librarian, and the extension never sees them.

There's more, such as whole collections and several ComfyUIs: **[everything it can do](docs/GUIDE.md)**.

## 📸 Screenshots

![Model cards marked Have or Update](docs/images/badges.png)

**Badges** — the models you have, and the ones with a newer version

| | |
|:---:|:---:|
| <img src="docs/images/image-panel.png" width="370" alt="The panel on an image page"><br>**Images** — every model one used | <img src="docs/images/popup.png" width="340" alt="The toolbar popup"><br>**Downloads** — running, finished and waiting |

<sub>Screenshots use sample pages and pictures, not real CivitAI content.</sub>

## 📦 Installation

1. Open [Model Librarian on the Chrome Web Store](https://chromewebstore.google.com/detail/model-librarian/dnopofnpaeindcbbgfhfjkbnjmmjjkcc) and click **Add to Chrome**. In Edge, allow extensions from other stores first.
2. Pin **Model Librarian** to the toolbar.

<details>
<summary><b>Install from source</b></summary>

1. Download this repository (**Code → Download ZIP**) and unzip it, or clone it:

   ```bash
   git clone https://github.com/EY4O/Chrome-Model-Librarian.git
   ```

2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder that has `manifest.json`.
</details>

## 🚀 Getting Started

1. Start ComfyUI, then click the extension's icon. It should say **Connected to ComfyUI**.
2. Open a model on CivitAI and click **Download with Model Librarian** at the bottom right.
3. Click **Download** next to the file marked ★. When it's done, refresh ComfyUI and the model is in its lists.

Not connected? If ComfyUI uses an unusual address, add it under **ComfyUI and settings** in the popup.

## 🤝 Works with the rest of the suite

- **[Model Librarian for ComfyUI](https://github.com/EY4O/ComfyUI-Model-Librarian)** does the downloading and keeps your models in order.
- **[Model Librarian Gallery](https://github.com/EY4O/Model-Librarian-Gallery)** files the pictures you save, beside the ones you make.

---

## 🧪 Development

Tests and releasing are described in **[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)**. Issues and pull requests are welcome; please run `node --test` before opening a PR.

## 🙏 Credits

[Model Librarian](https://github.com/EY4O/ComfyUI-Model-Librarian), [Prompto](https://github.com/EY4O/prompto), whose CivitAI and ComfyUI code this started from, [CivitAI](https://civitai.com)'s public API, and Stability Matrix's extension for the idea.

## ☕ Support

If this saves you a few clicks per model, you can support its development:

[![Support me on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/looneth)

## 📄 License

[MIT](LICENSE)
