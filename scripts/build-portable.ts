import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildUpdater, type PortableArch } from './build-updater'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const desktopRoot = path.join(repoRoot, 'packages', 'desktop')
const require = createRequire(import.meta.url)

/**
 * Packages the Windows portable folder build:
 *   1. builds updater.exe (Go) into packages/desktop/build
 *   2. runs electron-builder's `zip` target with MARKDOWN_LITE_PORTABLE=1, so
 *      the afterPack hook places updater.exe next to markdown-lite.exe
 *
 * Produces dist/markdown-lite-win-<arch>-<version>-portable.zip. Unlike the
 * NSIS build this does not write latest.yml or app-update.yml; portable builds
 * check GitHub Releases themselves and use the bundled updater.exe.
 */
const main = (): void => {
  const args = process.argv.slice(2)
  const arch: PortableArch = args.includes('--arm64') ? 'arm64' : 'x64'
  const publishArg = args.indexOf('--publish')
  const publish =
    publishArg >= 0 && args[publishArg + 1] === 'always' ? 'always' : 'never'

  const updaterBinary = buildUpdater(arch)
  console.log(`[portable] updater binary: ${updaterBinary}`)

  const cli = require.resolve('electron-builder/out/cli/cli.js')
  const builderArgs = [
    cli,
    '--win',
    'zip',
    arch === 'arm64' ? '--arm64' : '--x64',
    '--publish',
    publish,
    '-c.win.artifactName=markdown-lite-win-${arch}-${version}-portable.${ext}'
  ]
  execFileSync(process.execPath, builderArgs, {
    cwd: desktopRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      MARKDOWN_LITE_PORTABLE: '1'
    }
  })
}

main()
