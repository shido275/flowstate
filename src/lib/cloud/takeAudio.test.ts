import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accountTakeIds } from './takeAudio'

const cloud = vi.hoisted(() => ({
  signedIn: true,
  rows: [] as { name: string }[],
  error: null as unknown,
}))

vi.mock('./client', () => ({
  cloudConfigured: true,
  loadSupabase: async () => ({
    auth: {
      getSession: async () => ({ data: { session: cloud.signedIn ? { user: { id: 'u-1' } } : null } }),
    },
    storage: {
      from: () => ({
        list: async () => ({
          data: cloud.error ? null : cloud.rows,
          error: cloud.error,
        }),
      }),
    },
  }),
}))

describe('account take listing', () => {
  beforeEach(() => {
    cloud.signedIn = true
    cloud.rows = []
    cloud.error = null
  })

  it('answers with the ids the account holds for the song', async () => {
    cloud.rows = [{ name: 'take-1' }, { name: 'take-2' }]
    await expect(accountTakeIds('song-1')).resolves.toEqual(new Set(['take-1', 'take-2']))
  })

  it('answers null when nobody is signed in, so badges can fall back', async () => {
    cloud.signedIn = false
    await expect(accountTakeIds('song-1')).resolves.toBeNull()
  })

  it('answers null when the bucket refuses the listing', async () => {
    cloud.error = { message: 'permission denied', statusCode: '403' }
    await expect(accountTakeIds('song-1')).resolves.toBeNull()
  })
})
