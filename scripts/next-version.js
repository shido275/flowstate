/**
 * The version ladder a release walks. The owner's codephrase ("giv it", see
 * "Cutting a release" in README.md) cuts the next version in order: the last
 * digit goes up by one, each digit is a decimal place rather than semver's
 * unbounded patch, and a full column carries to the left.
 *
 *   1.0.2 -> 1.0.3     1.0.9 -> 1.1.0     1.9.9 -> 2.0.0
 *
 * `node scripts/next-version.js` prints the next version for the current
 * package.json; `--current` prints what is in the file now. Plain ESM with no
 * shebang on purpose: this file is imported by a test and by CI, and a shebang
 * is the one thing about it that a transform might not strip.
 */
import { readFileSync } from 'node:fs'

export function nextVersion(version) {
  const parts = String(version).trim().split('.')
  if (parts.length !== 3 || !parts.every((part) => /^[0-9]$/.test(part))) {
    throw new Error(`Expected a three-digit version such as 1.0.2, got "${version}"`)
  }
  const [major, minor, patch] = parts.map(Number)
  if (patch < 9) return `${major}.${minor}.${patch + 1}`
  if (minor < 9) return `${major}.${minor + 1}.0`
  if (major < 9) return `${major + 1}.0.0`
  throw new Error('The ladder ends at 9.9.9; raise the major by hand')
}

const invokedDirectly = (process.argv[1] ?? '')
  .replace(/\\/g, '/')
  .endsWith('/scripts/next-version.js')

if (invokedDirectly) {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  console.log(process.argv[2] === '--current' ? pkg.version : nextVersion(pkg.version))
}
