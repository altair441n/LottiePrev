<p align="center">
  <img src="./src/logo.png" alt="LottiePrev" width="96" height="96" />
</p>

<h1 align="center">LottiePrev</h1>

<p align="center">
  <a href="./README.md">简体中文</a> | English
</p>

A lightweight [uTools](https://www.u-tools.cn/) plugin for previewing Lottie JSON animations. Open local files, drag and drop, or preview remote `http`/`https` links with frame-by-frame controls, automatic external image loading, and recent history.

## Features

- **Flexible Loading**: Open local `.json` files via dialog or drag-and-drop, or load remote `http`/`https` URLs with redirect and timeout protection.
- **External Image Assets**: Automatically resolves and embeds external image assets from sibling and nested directories (such as `images/`) for offline previews.
- **Playback Controls & Shortcuts**:
  - Play/pause, stop, loop, autoplay, playback speed control (`0.1x` – `3.0x`), and quick `1.0x` reset.
  - Interactive frame scrubber with live frame counter and elapsed/total time readout.
  - Keyboard shortcuts: `Space` play/pause, `←` / `→` step frame, `Cmd/Ctrl + ← / →` first/last frame, `[` / `]` speed, `L` loop, `B` background, `Cmd/Ctrl + O` open file, and `Cmd/Ctrl + U` load URL.
- **Background & Dark Mode**: Transparent checkerboard, preset solid colors, and custom background color picker, with automatic light/dark theme syncing.
- **File Metadata & Recent History**: Displays file name, dimensions, FPS, total frames, duration, layers, assets, and Lottie version, with quick actions to reveal in folder or copy path/URL. Keeps recent items locally per device with one-click cleanup for missing files.

## Quick Triggers

| Trigger / Input | Feature | Behavior |
| --- | --- | --- |
| `LottiePrev` / `Lottie 预览` | Open main window | Opens plugin UI |
| Select a local `.json` file | Preview local Lottie | Opens window and loads the file |
| Match an `http(s)://...json` URL (supports query/hash) | Preview remote Lottie | Opens window and fetches the URL |

## Installation & Requirements

Search for `LottiePrev` in the uTools Plugin Store to install.

Runtime requirements:

- [uTools](https://www.u-tools.cn/) (8.0+ recommended)

## Development & Packaging

Node.js 18+ is required for local development and running unit tests.

### Clone & Run Tests

```bash
git clone https://github.com/altair441n/LottiePrev.git
cd LottiePrev
npm test
```

### Debug in uTools

1. Open **uTools Developer Tools** inside uTools.
2. Create or import a project and point it to `plugin.json` in the repository root.
3. Start development mode to test the plugin.

### Package for Release

uTools requires a clean directory containing only runtime files (without `.git/` or test files):

```bash
# Outputs to ./dist/LottiePrev by default, or pass a custom directory
npm run pack
# Example: bash scripts/pack.sh ~/Downloads/LottiePrev
```

Select the generated directory in uTools Developer Tools to package and submit.

## Credits

- [lottie-web](https://github.com/airbnb/lottie-web)

## License

Licensed under the [MIT License](./LICENSE).
