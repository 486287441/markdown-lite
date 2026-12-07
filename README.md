# Markdown Lite

基于 [MarkText](https://github.com/marktext/marktext) 和 Muya 的 Markdown 桌面编辑器。

## 在 Windows x64 上编译

准备 Node.js 24 x64、pnpm 10.33.4、Python 3 和 Visual Studio 2022 Build Tools。安装 Build Tools 时勾选「使用 C++ 的桌面开发」，以便编译 Electron 的原生依赖。

在 PowerShell 中进入仓库根目录，运行：

```powershell
pnpm install --frozen-lockfile
pnpm run build:unpack
pnpm --filter markdown-lite exec electron-builder --win portable --x64 --publish never
```

便携版单文件 `.exe` 生成在 `dist`。双击运行。

## 许可证

项目采用 [MIT 许可证](LICENSE)。第三方许可证见 [THIRD-PARTY-LICENSES.txt](packages/desktop/build/THIRD-PARTY-LICENSES.txt)。
