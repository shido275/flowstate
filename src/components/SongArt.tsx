import { useEffect, useState, type ReactNode } from 'react'
import type { CoverArt } from '../types'
import { getCoverBlob } from '../lib/storage'

/** The stored cover as an object URL, or null while there is nothing to show. */
export function useCoverUrl(cover: CoverArt | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  const id = cover?.id ?? null

  useEffect(() => {
    if (!id) {
      setUrl(null)
      return
    }
    let alive = true
    let objectUrl: string | null = null
    void getCoverBlob(id)
      .then((blob) => {
        if (!alive || !blob) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => undefined)
    return () => {
      alive = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [id])

  return url
}

/** Cover art when this device has it, otherwise whatever the caller shows. */
export function SongArt({ cover, fallback }: { cover?: CoverArt; fallback: ReactNode }) {
  const url = useCoverUrl(cover)
  if (!url) return <>{fallback}</>
  return <img className="song-art" src={url} alt="" />
}
