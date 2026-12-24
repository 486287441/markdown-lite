# Markdown Lite

基于 [MarkText](https://github.com/marktext/marktext) 和 Muya 的 Markdown 桌面编辑器。

## 在 Windows x64 上编译

准备 Node.js 24 x64、pnpm 10.33.4、Python 3、Visual Studio 2022 Build Tools，以及 Go 1.22+（仅便携版的外置更新器 `updater.exe` 需要）。安装 Build Tools 时勾选「使用 C++ 的桌面开发」，以便编译 Electron 的原生依赖。

在 PowerShell 中进入仓库根目录：

```powershell
pnpm install --frozen-lockfile
```

构建 NSIS 安装版（`dist/markdown-lite-win-x64-<version>-setup.exe`）：

```powershell
pnpm run build:win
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

- **NSIS 安装版**（`markdown-lite-win-x64-*-setup.exe`）：使用 `electron-updater`，读取 `latest.yml` 与 `app-update.yml` 自动更新。
- **便携版 zip**（`markdown-lite-win-x64-*-portable.zip`）：自带外置更新器 `updater.exe`。应用检查 GitHub Releases 最新版本、下载同架构的便携版 zip 并校验 SHA-256；确认安装后退出应用，由 `updater.exe` 等待主程序退出、解压并替换文件、再重新启动 `markdown-lite.exe`。替换失败的更改会回滚并重新启动原版本。

发布新版本：

1. 同时修改根目录和 `packages/desktop/package.json` 的 `version`（例如 `0.24.1`）。
2. 提交并推送后创建并推送对应标签：`git tag v0.24.1 && git push origin v0.24.1`。
3. `.github/workflows/release.yml` 会依次在 Windows、macOS、Linux 上运行类型检查、构建，并把安装包、便携版 zip 和 `latest*.yml` 上传到该标签对应的 GitHub Release。

安装版与便携版启动后都会自动检查更新（可在「设置 → 通用」关闭自动检查，或手动点击「检查更新」）；发现新版本后可查看更新日志、下载并重启安装。

### 外置更新器（`tools/portable-updater`）

便携版更新器使用 Go 标准库实现，无第三方依赖，构建脚本通过 `go build` 交叉编译为 `packages/desktop/build/updater.exe`，再由 electron-builder 的 `afterPack` 钩子（仅设置 `MARKDOWN_LITE_PORTABLE=1` 的便携版构建）复制到输出目录并打进 zip。

更新流程：

1. `markdown-lite.exe` 检测到新版本并下载、校验 zip。
2. 应用退出前启动 `updater.exe`；`updater.exe` 先把自己复制到临时目录并重新启动，释放安装目录中的 `updater.exe`。
3. 临时副本等待主程序退出（`--pid`），校验 SHA-256、解压 zip，跳过未变化的文件，备份后替换有变化的文件（失败自动回滚）。
4. 安装成功后重新启动 `markdown-lite.exe` 并清理更新包。

日志写入 `%TEMP%\markdown-lite-updater.log`。

## 许可证

项目采用 [MIT 许可证](LICENSE)。第三方许可证见 [THIRD-PARTY-LICENSES.txt](packages/desktop/build/THIRD-PARTY-LICENSES.txt)。
