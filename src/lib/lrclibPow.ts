import { sha256Block, sha256Scratch, type ShaScratch } from './sha256'

/**
 * The proof of work LRCLIB asks for before it takes lyrics.
 *
 * The message is always the 32-character prefix plus a 16-character nonce, which
 * is 48 bytes: one padded SHA-256 block. The block is built once and only the
 * nonce's eight characters are rewritten per attempt, and the digest is compared
 * as eight words instead of a hex string — a winner is the only thing that ever
 * becomes text.
 */
export const NONCE_DIGITS = 8
const NONCE_CHARS = NONCE_DIGITS * 2
const BLOCK = 64

export interface SearchOptions {
  /** Hashes between yields; the worker keeps it large, the main thread smaller. */
  batch?: number
  signal?: AbortSignal
  onProgress?: (tries: number) => void
  /** First counter to try. */
  index?: number
  /** How far apart this searcher's counters are, one per worker. */
  stride?: number
}

/** The 16-character nonce for a counter: eight zeroes, then the counter in hex. */
export function nonceFor(counter: number): string {
  return `${'0'.repeat(NONCE_DIGITS)}${(counter >>> 0).toString(16).padStart(NONCE_DIGITS, '0')}`
}

/** A challenge target as eight big-endian words, or null when it is not a digest. */
export function targetWords(target: string): Uint32Array | null {
  const hex = target.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(hex)) return null
  const words = new Uint32Array(8)
  for (let i = 0; i < 8; i++) words[i] = parseInt(hex.slice(i * 8, i * 8 + 8), 16)
  return words
}

/** Whether a digest sorts below the target, which is what makes a token valid. */
export function underTarget(digest: Uint32Array, target: Uint32Array): boolean {
  for (let i = 0; i < 8; i++) {
    if (digest[i] === target[i]) continue
    return digest[i] < target[i]
  }
  return false
}

/** One padded block holding `prefix` and the nonce, and a scratch that reuses it. */
function blockFor(prefix: string): { block: Uint8Array; scratch: ShaScratch; base: number } {
  const head = new TextEncoder().encode(prefix)
  if (head.length + NONCE_CHARS > BLOCK - 8) {
    throw new Error('LRCLIB sent a challenge this app cannot read.')
  }
  const block = new Uint8Array(BLOCK)
  block.set(head)
  const base = head.length
  // The nonce's high half is fixed at zero, as the character "0" — a zero byte
  // there would hash a different message than the token the server checks.
  block.fill(0x30, base, base + NONCE_DIGITS)
  block[base + NONCE_CHARS] = 0x80
  const view = new DataView(block.buffer)
  view.setUint32(BLOCK - 4, (base + NONCE_CHARS) * 8, false)
  const scratch = sha256Scratch()
  scratch.block = block
  scratch.view = view
  return { block, scratch, base }
}

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * Writes a counter as eight lowercase hex characters after the eight zeroes.
 * Returned rather than allocated so the loop only touches bytes.
 */
function writeNonce(block: Uint8Array, base: number, counter: number): void {
  let value = counter >>> 0
  for (let d = NONCE_DIGITS - 1; d >= 0; d--) {
    const nibble = value & 15
    block[base + NONCE_DIGITS + d] = nibble < 10 ? 48 + nibble : 87 + nibble
    value >>>= 4
  }
}

/**
 * Hashes counters `index`, `index + stride`, … until one is under the target.
 * `stride` is how several searchers share the space without repeating a counter.
 */
export async function searchNonce(
  prefix: string,
  target: Uint32Array,
  opts: SearchOptions = {},
): Promise<{ nonce: string; tries: number } | null> {
  const { block, scratch, base } = blockFor(prefix)
  const batch = Math.max(1, Math.floor(opts.batch ?? 20_000))
  const stride = Math.max(1, Math.floor(opts.stride ?? 1))
  const step = stride
  let counter = opts.index ?? 0
  let tries = 0

  for (;;) {
    for (let i = 0; i < batch; i++) {
      writeNonce(block, base, counter)
      const digest = sha256Block(scratch)
      tries++
      if (underTarget(digest, target)) {
        opts.onProgress?.(tries)
        return { nonce: nonceFor(counter), tries }
      }
      counter = (counter + step) >>> 0
    }
    opts.onProgress?.(tries)
    if (opts.signal?.aborted) throw new Error('Stopped before the token was ready.')
    await yieldToUi()
  }
}
