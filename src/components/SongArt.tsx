import { useEffect, useState, type ReactNode } from 'react'
import type { CoverArt } from '../types'
import { getCoverBlob } from '../lib/storage'

export interface CoverState {
  /** The stored image as an object URL, or null while there is nothing to show. */
  url: string | null
  /** The song has a cover id, but this device holds no image for it. */
  missing: boolean
}

/** The stored cover as an object URL, and whether this device even has it. */
export function useCoverState(cover: CoverArt | undefined): CoverState {
  const [url, setUrl] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const id = cover?.id ?? null

  useEffect(() => {
    setUrl(null)
    setMissing(false)
    if (!id) return
    let alive = true
    let objectUrl: string | null = null
    void getCoverBlob(id)
      .then((blob) => {
        if (!alive) return
        if (!blob) {
          setMissing(true)
          return
        }
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => {
        if (alive) setMissing(true)
      })
    return () => {
      alive = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [id])

  return { url, missing }
}

/**
 * Cover art when this device has it, otherwise `missing` for art that lives on
 * another device and `fallback` for a song with no art at all.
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
