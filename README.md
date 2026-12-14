<p align="center">
  <img src="./src/logo.png" alt="LottiePrev" width="96" height="96" />
</p>

<h1 align="center">LottiePrev</h1>

<p align="center">
  简体中文 | <a href="./README.en.md">English</a>
</p>

轻量级 [uTools](https://www.u-tools.cn/) Lottie JSON 动画预览插件，支持本地文件、拖放与网络链接预览，提供逐帧控制、外部图片加载与最近打开管理。

## 功能概览

- **多种加载方式**：支持「打开文件」、拖放本地 `.json` 到预览区以及「网络加载」预览 `http` / `https` 链接（支持重定向与超时保护）。
- **外部图片自动加载**：预览本地 Lottie 时自动加载同目录及子目录（如 `images/`）下的外部图片资源，离线预览保持完整画面。
- **动画控制与快捷键**：
  - 支持播放 / 暂停、停止、循环播放、自动播放、倍速调节（`0.1x` – `3.0x`）与 `1.0x` 快捷复原。
  - 底部进度条支持自由拖动，上方实时显示当前帧 / 末帧与播放时间。
  - 快捷键：`Space` 播放/暂停，`←` / `→` 逐帧切换，`Cmd/Ctrl + ← / →` 跳转首末帧，`[` / `]` 调速，`L` 循环，`B` 切换背景，`Cmd/Ctrl + O` 打开文件，`Cmd/Ctrl + U` 网络加载。
- **背景与深色模式**：提供透明棋盘格、常用纯色预设及自定义背景颜色，界面随 uTools 与系统主题自动切换浅色 / 深色模式。
- **文件信息与最近打开**：侧栏展示文件名、尺寸、帧率、总帧数、时长、图层数、素材数与 Lottie 版本，支持打开所在目录与复制路径/链接；「最近打开」支持重新打开历史条目、「清除失效」与「清空」，记录保存在插件本机目录。

## 快捷触发方式

| 触发词 / 选中内容 | 对应功能 | 执行方式 |
| --- | --- | --- |
| `LottiePrev` / `Lottie 预览` | 打开插件主界面 | 打开窗口 |
| 选中本地 `.json` 文件 | 本地 Lottie 预览 | 打开窗口并加载该文件 |
| 匹配 `http(s)://...json` 链接（支持 query / hash） | 网络 Lottie 预览 | 打开窗口并请求该链接 |

## 安装与环境要求

在 uTools 插件应用市场搜索 `LottiePrev` 安装即可使用。

运行依赖：

- [uTools](https://www.u-tools.cn/)（推荐 8.0 及以上）

## 本地开发与打包

本地开发与运行单元测试需要 Node.js 18+。

### 1. 克隆仓库并运行测试

```bash
git clone https://github.com/altair441n/LottiePrev.git
cd LottiePrev
npm test
```

### 2. 在 uTools 中调试

1. 在 uTools 中打开 **uTools 开发者工具**。
2. 新建或导入项目，选择仓库根目录下的 `plugin.json`。
3. 点击「接入开发」启动调试。

### 3. 生成打包目录

uTools 发布目录仅包含插件运行时文件（排除 `.git/` 与测试文件），执行以下命令生成干净的打包目录：

```bash
# 默认输出到 ./dist/LottiePrev，也可通过参数指定目标路径
npm run pack
# 示例：bash scripts/pack.sh ~/Downloads/LottiePrev
```

在 uTools 开发者工具中选择生成的目录即可打包发布。

## 鸣谢

- [lottie-web](https://github.com/airbnb/lottie-web)

## License

本项目基于 [MIT License](./LICENSE) 开源。
