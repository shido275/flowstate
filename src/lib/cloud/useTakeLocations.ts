import { useEffect, useRef, useState } from 'react'
import { takeBlobIds } from '../storage'
import { accountTakeIds } from './takeAudio'

export interface TakeLocations {
  /** Take ids the account listed for this song, or null when it could not be asked. */
  verified: Set<string> | null
  /** Take ids that have audio on this device right now. */
  local: Set<string>
}

/**
 * Where a take list's audio lives, checked rather than guessed: opening a list
 * asks the account once for the song's folder and reads IndexedDB once. Signed
 * out or offline the account answers null, and the badges fall back to what this
 * browser knows about its own uploads.
 */
export function useTakeLocations(
  songId: string,
  takeIds: string[],
  active: boolean,
): TakeLocations {
  const [verified, setVerified] = useState<Set<string> | null>(null)
  const [local, setLocal] = useState<Set<string>>(() => new Set())
  const songRef = useRef(songId)
  // Renaming a take changes the array but not what is stored, so only a change
  // in the set of ids should ask the account again.
  const key = takeIds.join('|')
  const keyRef = useRef(key)

  useEffect(() => {
    if (!active) return
    if (songRef.current !== songId || keyRef.current !== key) {
      // Another song, or takes added since the listing: the old answer no longer
      // describes this list, so infer until the fresh one lands.
      songRef.current = songId
      keyRef.current = key
      setVerified(null)
    }
    let alive = true
    void takeBlobIds()
      .then((ids) => {
        if (alive) setLocal(ids)
      })
      .catch(() => undefined)
    void accountTakeIds(songId)
      .then((ids) => {
        if (alive) setVerified(ids)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [songId, key, active])

  return { verified, local }
}
