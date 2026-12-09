<p align="center"><img src="build/icon.png" width="96" alt="NyanGIF"></p>

# NyanGIF

[Português](README.md) · **English**

A viewer and editor for **GIF, animated WebP and APNG** on **Windows and Linux**. It organizes your animations in a mosaic library and lets you open each one frame by frame, then edit, convert and enhance it with AI. Memory use stays low because **only the animations visible on screen are animated**.

Version **1.0.0** (stable) · made by **CleitinhoDEV** / [Bugzinho](https://www.bugzinho.com/) · [Donate](https://www.bugzinho.com/donate)

![English UI, light theme](docs/screenshots/interface-ingles.webp)

## Download

Get it from the [latest release](https://github.com/cleitinhodev/nyangif/releases/latest):

| System | File | Notes |
|---|---|---|
| Windows 10/11 (64-bit) | `NyanGIF-1.0.0-instalador-x64.exe` | Installer (English or Portuguese). |
| Windows | `NyanGIF-1.0.0-portatil-x64.exe` | Portable, runs without installing. |
| Windows | `NyanGIF-1.0.0-win-x64.zip` | Ready-to-run folder, no installer. |
| Linux (x64) | `NyanGIF-1.0.0-linux-x86_64.AppImage` | `chmod +x` and run it. Without FUSE, use `--appimage-extract-and-run`. |
| Debian/Ubuntu | `NyanGIF-1.0.0-linux-amd64.deb` | `sudo apt install ./NyanGIF-1.0.0-linux-amd64.deb` |
| Linux (x64) | `NyanGIF-1.0.0-linux-x64.tar.gz` | Extract it and run `./nyangif`. |
| Example scripts | `NyanGIF-1.0.0-scripts-exemplo.zip` | Script templates for the Enhance panel. |

Check your downloads against the release's `SHA256SUMS.txt` (`sha256sum -c SHA256SUMS.txt`). The app is not code-signed yet, so Windows SmartScreen may warn: click **More info → Run anyway**.

## Features

- **Justified mosaic library**: pick a folder, with or without subfolders. Only visible items animate; items that scroll off screen go back to a still thumbnail.
- **Collapsible sidebar**: the arrow at the top hides the sidebar and the grid fills the space. A slim arrow on the left edge brings it back. `Ctrl+B` works too, and the state is remembered.
- Favorites, collections/tags, recent folders, shortcuts, 1–5 star ratings, dominant-colour filter, search by name/size/duration/resolution, and duplicate detection.
- **Viewer** with zoom, full screen, frame-by-frame stepping, 0.25×–4× speed, reverse, ping-pong, A–B loop, PNG frame export, copy file or frame, side-by-side compare and slideshow.
- **Editing**: time and area crop, scale, speed, palette, caption, optimize, merge, create from images or video, and frame extraction. Exports **GIF or animated WebP** with frame timings preserved.
- GIF ↔ WebP ↔ MP4 conversion (MP4 and "create from video" use an installed [ffmpeg](https://ffmpeg.org/)).
- **Web import**: single link or batch, with preview and limits. NyanGIF respects sites and never bypasses logins or captchas.
- **Enhance panel**: AI (RIFE, Real-ESRGAN, Real-CUGAN, waifu2x), non-AI methods (Lanczos, Scale2x/3x pixel art, sharpen, denoise, interpolation), and **custom scripts**.
- Internal trash with restore, watched folders, and `.gif`/`.webp` file associations.
- **Automatic language**: follows the system language (English or Portuguese; Spanish and Japanese are also included). When there is no translation for the system language, the UI falls back to English. To pick one manually, go to **Settings → Language** and choose Automatic (system), Português, English…
- Dark and light neon-purple themes.

| Sidebar collapsed | Viewer |
|---|---|
| ![Sidebar collapsed](docs/screenshots/barra-recolhida.webp) | ![Viewer](docs/screenshots/visualizador.webp) |

## Usage

1. Open NyanGIF and click **Select folder**. Tick **Include subfolders** if you want them.
2. Scroll the grid: only what is on screen animates. Press `F` to favorite, `1`–`5` to rate and `/` to search.
3. Click an animation to open the viewer. There, `Space` pauses, `←`/`→` step frames, `↑`/`↓` switch files, `[`/`]` change speed, `F` or `F11` toggles full screen and `Esc` closes.
4. Need more room? Click the **‹** arrow at the top of the sidebar (or press `Ctrl+B`), then use the **›** arrow on the edge to bring the sidebar back.
5. In the viewer, **Export edited…** crops and converts, and **Enhance** upscales, interpolates and cleans up.

## AI enhance

In the viewer, click **Enhance** (or use **Tools → Enhance…**):

- **RIFE** creates in-between frames (2×/4×) for smoother motion.
- **Real-ESRGAN**, **Real-CUGAN** and **waifu2x** upscale 2×–4× with denoising.
- On first use, the tools are downloaded from the **official GitHub releases** in the build for your system (Windows or Linux) and verified by **size and SHA-256**.
- Before each job the app self-tests the graphics card. If the card returns grey, distorted or black images, it tries smaller tiles, then another GPU, then the CPU. You can also pick the device yourself and use **Test graphics card**.
- **Open models folder** opens the tools/models root folder and creates it if it is missing. Extra models you drop there are listed automatically:
  - Real-ESRGAN: a `name.param` + `name.bin` pair in `realesrgan-0.2.5.0/models/`. The scale comes from the name (`2x-…`, `…_x3`); names without a scale default to 4×.
  - RIFE: a `rife-…` folder with `flownet.param` and `flownet.bin` inside `rife-20221029/`.
- **Non-AI** methods work on any PC with no download.

![Enhance panel](docs/screenshots/melhorar.webp)

## Custom scripts

Plug **your own models or processors** into the Enhance panel: Python, Node.js, a binary, anything. NyanGIF hands over the frames, shows progress, validates the output and builds the result.

> ⚠️ **Third-party scripts can be dangerous.** A script runs on your computer with your permissions and can read, change or delete files. Only run scripts you wrote or that come from someone you trust. **You are fully responsible** for the scripts you install and run. Before first use, NyanGIF asks you to tick an explicit acknowledgement box, and it asks you to confirm again on every install.

- **Enhance → Custom scripts** has four buttons: **Open scripts folder**, **Install script…** (from a `nyangif-script.json` or a `.zip`), **Install examples** and **Reload**.
- Each script is a folder with a `nyangif-script.json` manifest. The manifest sets:
  - name and description;
  - type: `upscale`, `interpolate` or `filter`;
  - the command for each OS;
  - scales or factors, parameters and timeout.
- NyanGIF runs the command with `--input <dir> --output <dir> --job <job.json>` (plus `--scale N` / `--factor N`):
  - The input is 8-bit RGBA PNGs named `00000000.png`… plus a `job.json` with per-frame delays, fps and size.
  - The script writes PNGs to the output folder and may report new delays in `result.json`.
  - Progress goes to stdout (`PROGRESS 3/10`, `MESSAGE …`, `ERROR …`).
  - Exit codes: `0` ok, `2` input rejected, `3` missing dependency.
- The examples come in `NyanGIF-1.0.0-scripts-exemplo.zip` or through **Install examples**:
  - a colour filter and a blend interpolation, both with no dependencies (they use the Node.js bundled in the app);
  - a pure-Python upscaler with `run.bat`/`run.sh`.
- The full contract is in [docs/SCRIPTS.md](docs/SCRIPTS.md) (English and Portuguese).

![Custom scripts](docs/screenshots/scripts.webp)

## Build from source

You need **Node.js 20+** (tested with Node 22) and Git.

```bash
git clone https://github.com/cleitinhodev/nyangif.git
cd nyangif
npm ci
npm start                  # run the app
npm run dist               # Windows: NSIS installer, portable and zip in dist/
npm run dist:linux         # Linux: AppImage, tar.gz and .deb in dist/
```

Building the Windows targets on Linux uses Wine (`wine` + `wine32`). The end-to-end tests use a virtual display and never touch real websites. They need Python 3 with Pillow, and ffmpeg:

```bash
Xvfb :97 -screen 0 1440x900x24 &
DISPLAY=:97 npm test           # unit + end-to-end (library, 0.3.x, Enhance, AI, 1.0.0)
DISPLAY=:97 npm run test:100   # 1.0.0 features only
```

The AI test uses a local copy of the official zips (`GIFLIB_AI_CACHE`, default `/workspace/nyangif-ai-cache`) and Vulkan (lavapipe works).

## Troubleshooting

- Errors are written to `nyangif.log` in the app data folder: `%APPDATA%\NyanGIF\` on Windows and `~/.config/NyanGIF/` on Linux.
- `Ctrl+Shift+I` opens the developer tools.
- On Linux, the AI tools need a Vulkan driver (`libvulkan1` + `mesa-vulkan-drivers`). Without Vulkan, run RIFE/Real-CUGAN on the CPU or use the non-AI methods.

## History

Notes for older versions are in [docs/CHANGELOG.md](docs/CHANGELOG.md).

## Credits and links

- Made by **CleitinhoDEV** ([cleitinhodev](https://github.com/cleitinhodev)) / **Bugzinho**
- Website: https://www.bugzinho.com/
- Donate: https://www.bugzinho.com/donate
- Repository: https://github.com/cleitinhodev/nyangif
- Third-party AI tools (downloaded separately, each under its own license): [rife-ncnn-vulkan](https://github.com/nihui/rife-ncnn-vulkan), [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN), [realcugan-ncnn-vulkan](https://github.com/nihui/realcugan-ncnn-vulkan), [waifu2x-ncnn-vulkan](https://github.com/nihui/waifu2x-ncnn-vulkan). WebP: [wasm-webp](https://github.com/nieyuyao/webp-wasm) (MIT).

## License

MIT © 2026 cleitinhodev
