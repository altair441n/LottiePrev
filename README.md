# LottiePrev

简体中文 | [English](./README.en.md)

轻量级 [uTools](https://www.u-tools.cn/) Lottie JSON 动画预览插件。无需打开浏览器或上传在线站点，在本地即可快速预览文件与网络链接，并支持逐帧检查、外部图片加载与最近打开管理。

## 功能概览

- **多种加载方式**：支持「打开文件」、拖放本地 `.json` 到预览区，以及通过「网络加载」直接预览远程链接（支持 HTTP 重定向与 15 秒超时保护）。
- **外部图片自动加载**：预览本地 Lottie 时自动加载同目录（如 `images/`）下的外部图片资源，离线预览不缺图。
- **动画控制与快捷键**：
  - 支持播放 / 暂停、停止、循环播放、自动播放与倍速调节（`0.1x` – `3.0x`）。
  - 底部进度条支持自由拖动，上方实时显示当前帧 / 总帧数与播放时间。
  - 快捷键：`Space` 播放/暂停，`←` / `→` 逐帧切换，`Cmd/Ctrl + ← / →` 跳转首末帧。
- **背景与深色模式**：提供透明棋盘格、常用纯色预设及自定义背景颜色，界面随系统自动切换浅色 / 深色主题。
- **文件信息与最近打开**：侧栏展示文件名、尺寸、帧率、总帧数、时长、图层数、素材数与 Lottie 版本；「最近打开」支持重新打开历史条目、「清除失效」与「清空」，记录保存在本机插件目录，不同步云端。

## 快捷触发方式

| 触发词 / 选中内容 | 说明 |
| --- | --- |
| `LottiePrev` / `Lottie 预览` | 打开插件主界面 |
| 选中本地 `.json` 文件 | 直接加载并预览该 Lottie 文件 |
| 匹配 `http(s)://...json` 链接（兼容 query / hash） | 直接请求并预览远程 Lottie 动画 |

## 本地开发与打包

本项目无额外 npm 依赖，可直接在 uTools 开发者工具中调试。

### 1. 在 uTools 中调试

1. 在 uTools 中打开 **uTools 开发者工具**。
2. 新建或导入项目，选择仓库根目录下的 `plugin.json`。
3. 点击「接入开发」即可启动调试。

### 2. 生成打包目录

uTools 发布目录不能包含 `.git/` 与说明文档，执行以下命令即可生成干净的打包目录：

```bash
# 默认输出到 ./dist/LottiePrev，也可通过参数指定目标路径
bash scripts/pack.sh
# 示例：bash scripts/pack.sh ~/Downloads/LottiePrev
```

在 uTools 开发者工具中选择生成的目录即可打包发布。

## 目录结构

```text
LottiePrev/
├── plugin.json             # uTools 插件配置与触发入口
├── scripts/
│   └── pack.sh             # 生成干净的 uTools 打包目录
└── src/
    ├── index.html          # 插件主界面
    ├── preload.js          # Node 侧桥接入口
    ├── logo.png            # 插件图标
    ├── style/
    │   └── style.css       # 样式与深色模式主题
    └── script/
        ├── lottie-min.js   # lottie-web 运行时（v5.9.6）
        ├── lottie.js       # 文件与网络加载、外部图片解析
        ├── main.js         # 播放控制、快捷键与界面交互
        └── utils.js        # 本机配置持久化与最近打开管理
```

## License

本项目基于 [MIT License](./LICENSE) 开源。
