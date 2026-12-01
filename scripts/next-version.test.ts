import { describe, expect, it } from 'vitest'
// @ts-expect-error - the release script is plain ESM and outside the app's tsconfig.
import { nextVersion } from './next-version.js'

describe('the release ladder', () => {
  it('adds one to the last digit', () => {
    expect(nextVersion('1.0.2')).toBe('1.0.3')
    expect(nextVersion('1.8.0')).toBe('1.8.1')
  })

  it('carries into the middle digit and resets the last', () => {
    expect(nextVersion('1.0.9')).toBe('1.1.0')
  })

  it('carries into the major and resets both', () => {
    expect(nextVersion('1.9.9')).toBe('2.0.0')
    expect(nextVersion('2.9.9')).toBe('3.0.0')
  })

  it('refuses anything that is not three single digits', () => {
    // 1.0.10 is what semver would do, which is the rule this ladder does not use.
    expect(() => nextVersion('1.0.10')).toThrow()
    expect(() => nextVersion('1.0')).toThrow()
    expect(() => nextVersion('v1.0.2')).toThrow()
    expect(() => nextVersion('9.9.9')).toThrow()
  })
})
