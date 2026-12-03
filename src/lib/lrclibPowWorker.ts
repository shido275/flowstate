import { searchNonce, targetWords } from './lrclibPow'

/**
 * One searcher of the LRCLIB challenge, running off the main thread. It hashes
 * its own share of the counter space and tells the page how many it has tried;
 * the page terminates every worker as soon as one of them finds the nonce.
 */
interface Job {
  prefix: string
  target: string
  index: number
  stride: number
  batch: number
}

self.onmessage = (event: MessageEvent<Job>) => {
  const { prefix, target, index, stride, batch } = event.data
  const words = targetWords(target)
  if (!words) {
    self.postMessage({ type: 'error', message: 'LRCLIB sent a challenge this app cannot read.' })
    return
  }
  void searchNonce(prefix, words, {
    index,
    stride,
    batch,
    onProgress: (tries) => self.postMessage({ type: 'progress', tries }),
  })
    .then((found) => {
      if (found) self.postMessage({ type: 'found', nonce: found.nonce })
    })
    .catch((error: unknown) => {
      self.postMessage({
        type: 'error',
        message: error instanceof Error ? error.message : 'The token search failed.',
      })
    })
}
