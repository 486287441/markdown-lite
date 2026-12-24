import path from 'node:path'
import { app, net } from 'electron'
import { GITHUB_RELEASE_OWNER, GITHUB_RELEASE_REPO } from '../config'

export interface PortableRelease {
  /** Version without the leading `v`, e.g. `0.25.0`. */
  version: string
  name: string
  date: string
  notes: string
  assetName: string
  downloadUrl: string
  size: number
  /** SHA-256 of the zip from GitHub. */
  sha256: string
}

interface GithubAsset {
  name?: string
  browser_download_url?: string
  size?: number
  digest?: string | null
}

interface GithubRelease {
  tag_name?: string
  name?: string
  body?: string
  published_at?: string
  assets?: GithubAsset[]
}

const stripVersionPrefix = (value: string): string => value.trim().replace(/^[vV]/, '')

const parseVersion = (value: string): number[] => {
  const core = stripVersionPrefix(value).split(/[-+]/)[0]
  return core.split('.').map((part) => {
    const parsed = Number.parseInt(part, 10)
    return Number.isFinite(parsed) ? parsed : 0
  })
}

/** True when `candidate` is strictly newer than `current` using semver ordering. */
export const isNewerVersion = (candidate: string, current: string): boolean => {
  const a = parseVersion(candidate)
  const b = parseVersion(current)
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const left = a[index] ?? 0
    const right = b[index] ?? 0
    if (left !== right) return left > right
  }
  return false
}

export const portableAssetName = (version: string): string =>
  `markdown-lite-win-${process.arch}-${stripVersionPrefix(version)}-portable.zip`

const parseDigest = (digest: string | null | undefined): string => {
  if (!digest) return ''
  const match = /^sha256:([0-9a-f]{64})$/i.exec(digest.trim())
  return match ? match[1].toLowerCase() : ''
}

/**
 * Looks up the latest GitHub release and resolves the portable zip for this
 * architecture. Returns null when the latest release is not newer.
 */
export const fetchLatestPortableRelease = async (currentVersion: string): Promise<PortableRelease | null> => {
  const url = `https://api.github.com/repos/${GITHUB_RELEASE_OWNER}/${GITHUB_RELEASE_REPO}/releases/latest`
  const response = await net.fetch(url, {
    signal: AbortSignal.timeout(30_000),
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': `MarkdownLite/${app.getVersion()}`
    }
  })
  if (!response.ok) {
    throw new Error(`GitHub release check failed (HTTP ${response.status})`)
  }
  const release = (await response.json()) as GithubRelease
  const version = stripVersionPrefix(release.tag_name ?? '')
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Latest GitHub release has no stable version tag')
  }
  if (!isNewerVersion(version, currentVersion)) return null

  const assetName = portableAssetName(version)
  const asset = (release.assets ?? []).find((item) => item.name === assetName)
  if (!asset?.browser_download_url) {
    throw new Error(`Release ${version} does not include ${assetName}`)
  }

  const sha256 = parseDigest(asset.digest)
  if (!sha256) throw new Error('Missing SHA-256 digest for portable update')

  return {
    version,
    name: (release.name ?? '').trim(),
    date: release.published_at ?? '',
    notes: (release.body ?? '').trim(),
    assetName,
    downloadUrl: asset.browser_download_url,
    size: typeof asset.size === 'number' && asset.size > 0 ? asset.size : 0,
    sha256
  }
}

export const portableDownloadDirectory = (): string =>
  path.join(app.getPath('temp'), 'markdown-lite-updater')
