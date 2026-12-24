# Markdown Lite

基于 [MarkText](https://github.com/marktext/marktext) 和 Muya 的 Markdown 桌面编辑器。

## 在 Windows x64 上编译

准备 Node.js 24 x64、pnpm 10.33.4、Python 3、Visual Studio 2022 Build Tools，以及 Go 1.22+（仅便携版的外置更新器 `updater.exe` 需要）。安装 Build Tools 时勾选「使用 C++ 的桌面开发」，以便编译 Electron 的原生依赖。

在 PowerShell 中进入仓库根目录：

```powershell
pnpm install --frozen-lockfile
```

构建便携版文件夹压缩包（`dist/markdown-lite-win-x64-<version>-portable.zip`）：

```powershell
pnpm run build:win:portable
```

便携版解压后目录结构为：

```
Markdown Lite/
├── markdown-lite.exe
├── updater.exe
├── resources/
└── ...
```

双击 `markdown-lite.exe` 运行，`updater.exe` 必须与 `markdown-lite.exe` 放在同一目录。

## 发布与自动更新

自动更新通过 GitHub Releases 分发，支持两种安装形态：

- **macOS Apple 芯片版**（DMG）：先将 Markdown Lite 拖到“应用程序”再启动。electron-updater 读取 latest-mac.yml 并下载同版本的 macOS ZIP，由系统验证签名并安装。请保留 Release 中的 ZIP 和更新清单。
- **便携版 zip**（`markdown-lite-win-x64-*-portable.zip`）：自带外置更新器 `updater.exe`。应用检查 GitHub Releases 最新版本、下载同架构的便携版 zip 并校验 SHA-256；确认安装后退出应用，由 `updater.exe` 等待主程序退出、解压并替换文件、再重新启动 `markdown-lite.exe`。替换失败的更改会回滚并重新启动原版本。

### 在另一台电脑上发布

1. 打开仓库的 Settings → Secrets and variables → Actions，配置 CSC_LINK（含私钥的 Developer ID Application .p12 文件的 Base64 内容）与 CSC_KEY_PASSWORD。每次更新需使用相同开发者身份。建议同时配置 APPLE_ID、APPLE_APP_SPECIFIC_PASSWORD、APPLE_TEAM_ID 以启用公证。密钥仅存入 GitHub Secrets。
2. 将整个项目目录（含隐藏的 .git 和 .github 目录）解压到另一台电脑，进入仓库根目录。检查 git status，确认根目录和 packages/desktop 下 package.json 的版本相同。本地修改随目录一起迁移。如需重新构建，在根目录运行 pnpm install --frozen-lockfile。当前版本的发布命令如下。

```powershell
git add .github/workflows/release.yml README.md package.json packages/desktop tools/portable-updater
git diff --cached --stat
git commit -m "Release Markdown Lite 0.25.0 with macOS and Windows portable updates"
git push origin main
git tag v0.25.0
git push origin v0.25.0
```

3. Actions 并行构建 Windows x64 便携版与 macOS arm64 版，两个平台验证通过后统一发布。缺少签名时停止发布。后续发布须递增两处版本号并使用匹配的新标签。
4. 首次需要手动安装支持更新的版本。默认启动后约 4 秒检查，此后每 6 小时检查并后台下载，完成后可立即重启或退出时安装。可在「设置 → 通用」关闭自动检查，手动检查时由用户选择下载。立即重启会先走正常的保存流程，取消退出会中止本次重启。手动下载时可点「稍后」收起弹窗，再次检查更新可查看进度。连续 90 秒无下载进度会中止本次下载，可重新检查后重试。

### 外置更新器（`tools/portable-updater`）

便携版更新器使用 Go 标准库实现，无第三方依赖，构建脚本通过 `go build` 交叉编译为 `packages/desktop/build/updater.exe`，再由 electron-builder 的 `afterPack` 钩子（仅设置 `MARKDOWN_LITE_PORTABLE=1` 的便携版构建）复制到输出目录并打进 zip。

更新流程：

1. `markdown-lite.exe` 检测到新版本并下载、校验 zip。
2. 应用退出前启动 `updater.exe`；`updater.exe` 先把自己复制到临时目录并重新启动，释放安装目录中的 `updater.exe`。
3. 临时副本等待主程序退出（`--pid`），校验 SHA-256、解压 zip，跳过未变化的文件，备份后替换有变化的文件（失败自动回滚）。
4. 更新器为每次更新单独保存备份。新版无法启动或启动后 5 秒内以非零状态退出时会回滚，确认错误提示后重新启动原版本。若回滚本身失败，更新器会保留备份并显示路径。启动检查通过后清理本次备份和更新包。

日志写入 `%TEMP%\markdown-lite-updater.log`。

## 许可证

项目采用 [MIT 许可证](LICENSE)。第三方许可证见 [THIRD-PARTY-LICENSES.txt](packages/desktop/build/THIRD-PARTY-LICENSES.txt)。
