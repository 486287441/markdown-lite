import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourceDir = path.join(repoRoot, 'tools', 'portable-updater')
const outputFile = path.join(repoRoot, 'packages', 'desktop', 'build', 'updater.exe')

export type PortableArch = 'x64' | 'arm64'

/**
 * Compiles the external portable updater (tools/portable-updater, Go stdlib
 * only) into packages/desktop/build/updater.exe for the requested arch.
 */
export const buildUpdater = (arch: PortableArch = 'x64'): string => {
  const goArch = arch === 'arm64' ? 'arm64' : 'amd64'
  fs.mkdirSync(path.dirname(outputFile), { recursive: true })
  try {
    execFileSync(
      'go',
      ['build', '-trimpath', '-ldflags', '-s -w -H=windowsgui', '-o', outputFile, '.'],
      {
        cwd: sourceDir,
        stdio: 'inherit',
        env: {
          ...process.env,
          GOOS: 'windows',
          GOARCH: goArch,
          CGO_ENABLED: '0'
        }
      }
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        'Building the portable updater requires Go (https://go.dev/dl/). Install Go 1.22 or newer and retry.'
      )
    }
    throw error
  }
  return outputFile
}

const isCliEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isCliEntry) {
  const arch: PortableArch = process.argv.includes('--arm64') ? 'arm64' : 'x64'
  const binary = buildUpdater(arch)
  console.log(`[updater] built ${arch} binary at ${binary}`)
}
