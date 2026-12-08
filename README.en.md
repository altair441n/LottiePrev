# LottiePrev

[简体中文](./README.md) | English

A lightweight [uTools](https://www.u-tools.cn/) plugin for previewing Lottie JSON animations locally. Open local files, drag and drop, or preview remote URLs directly without uploading assets to online tools.

## Features

- **Flexible Loading**: Open local `.json` files via dialog or drag-and-drop, or load directly from HTTP/HTTPS URLs (with redirect handling and a 15-second timeout).
- **External Image Assets**: Automatically resolves and embeds external image assets from sibling directories (such as `images/`) for complete offline previews.
- **Playback Controls & Shortcuts**:
  - Play/pause, stop, loop, autoplay, and playback speed control (`0.1x` – `3.0x`).
  - Interactive frame scrubber with live frame counter and elapsed/total time readout.
  - Keyboard shortcuts: `Space` to play/pause, `←` / `→` to step frame by frame, and `Cmd/Ctrl + ← / →` to jump to the first or last frame.
- **Background & Dark Mode**: Transparent checkerboard, preset solid colors, and custom background color picker, with automatic light/dark theme support.
- **File Metadata & Recent Files**: Displays file name, dimensions, FPS, total frames, duration, layers, assets, and Lottie version. Keeps recent history locally per device with one-click cleanup for missing files.

## Quick Triggers

| Trigger / Input | Description |
| --- | --- |
| `LottiePrev` / `Lottie 预览` | Open plugin main window |
| Select a local `.json` file | Load and preview the Lottie file immediately |
| Match an `http(s)://...json` URL (supports query/hash) | Fetch and preview the remote Lottie animation |

## Development & Packaging

This plugin has zero npm runtime dependencies and can be loaded directly in uTools Developer Tools.

### Debug in uTools

1. Open **uTools Developer Tools** inside uTools.
2. Create or import a project and select `plugin.json` in the repository root.
3. Start development mode to test the plugin.

### Package for Release

uTools requires a clean folder without `.git/` or docs:

```bash
# Outputs to ./dist/LottiePrev by default, or pass a custom directory
bash scripts/pack.sh
# Example: bash scripts/pack.sh ~/Downloads/LottiePrev
```

## License

Licensed under the [MIT License](./LICENSE).
