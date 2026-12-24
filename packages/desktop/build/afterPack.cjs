const fs = require('node:fs')
const path = require('node:path')

/**
 * electron-builder afterPack hook.
 *
 * Only the Windows portable zip build sets MARKDOWN_LITE_PORTABLE=1. That
 * build ships updater.exe next to markdown-lite.exe; its presence is also how
 * the app detects that it should use the external portable updater instead of
 * electron-updater. NSIS, macOS and Linux builds are left untouched.
 *
 * @param {import('app-builder-lib').AfterPackContext} context
 */
module.exports = async function afterPack(context) {
  if (process.env.MARKDOWN_LITE_PORTABLE !== '1') return
  if (context.electronPlatformName !== 'win32') return

  const source = path.join(__dirname, 'updater.exe')
  if (!fs.existsSync(source)) {
    throw new Error(
      `Portable updater binary not found at ${source}. Run scripts/build-updater.ts first.`
    )
  }
  const target = path.join(context.appOutDir, 'updater.exe')
  await fs.promises.copyFile(source, target)
}
