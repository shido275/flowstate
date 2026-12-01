import { useEffect, useState, type ReactNode } from 'react'
import type { CoverArt } from '../types'
import { getCoverBlob, onCoverChanged } from '../lib/storage'

export interface CoverState {
  /** The stored image as an object URL, or null while there is nothing to show. */
  url: string | null
  /** The song has a cover id, but this device holds no image for it. */
  missing: boolean
}

/**
 * One read of one cover id. Carrying the id in the result means a song change
 * can never render the previous song's already-revoked image while the next
 * read is in flight.
 */
interface CoverLoad {
  id: string | null
  status: 'none' | 'loading' | 'ready' | 'missing'
  url: string | null
}

const IDLE: CoverLoad = { id: null, status: 'none', url: null }

/** The stored cover as an object URL, and whether this device even has it. */
export function useCoverState(cover: CoverArt | undefined): CoverState {
  const id = cover?.id ?? null
  const [load, setLoad] = useState<CoverLoad>(IDLE)
  const [revision, setRevision] = useState(0)

  // Art can arrive after the song does — a sync from the account, a backup
  // restore, a fresh pick — so read again whenever this id's blob changes.
  useEffect(() => {
    if (!id) return
    return onCoverChanged((changed) => {
      if (changed === id) setRevision((count) => count + 1)
    })
  }, [id])

  useEffect(() => {
    if (!id) return
    let alive = true
    let objectUrl: string | null = null
    setLoad({ id, status: 'loading', url: null })
    void getCoverBlob(id)
      .then((blob) => {
        if (!alive) return
        if (!blob) {
          setLoad({ id, status: 'missing', url: null })
          return
        }
        objectUrl = URL.createObjectURL(blob)
        setLoad({ id, status: 'ready', url: objectUrl })
      })
      .catch(() => {
        // An unreadable store is not proof the art is elsewhere: show no art.
        if (alive) setLoad({ id, status: 'none', url: null })
      })
    return () => {
      alive = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [id, revision])

  const current = load.id === id ? load : null
  return { url: current?.url ?? null, missing: current?.status === 'missing' }
}

/**
 * Cover art when this device has it; otherwise `missing` for art the account
 * holds but this device has not downloaded, and `fallback` for a song with none.
 */
export function SongArt({
  cover,
  fallback,
  missing,
}: {
  cover?: CoverArt
  fallback: ReactNode
  missing?: ReactNode
}) {
  const state = useCoverState(cover)
  if (state.url) return <img className="song-art" src={state.url} alt="" />
  return <>{state.missing ? missing ?? fallback : fallback}</>
}
