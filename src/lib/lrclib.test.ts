import { describe, expect, it } from 'vitest'
import { sha256Block, sha256Hex, sha256Scratch, sha256Words } from './sha256'
import {
  LRCLIB_API, PublishError, publishEndpoint, publishFailure, publishLyrics, publishProblem,
  publishStageTitle, requestChallenge, retryAfterMs, solveChallenge, type PublishInput,
} from './lrclib'
import { nonceFor, searchNonce, targetWords, underTarget } from './lrclibPow'
import { buildLrc, lrcStamp, parseLrc, plainFromPoints, spreadByTempo, trackSeconds } from './lrc'
import { chatEndpoint, assistantMessages, replyText, songSnapshot } from './ai'
import { BEAT_PROVIDERS, readSongBeat } from './beatSources'
import { RHYME_SOURCES, rhymeLookupUrl } from './rhymeSites'
import type { Song } from '../types'

const encoder = new TextEncoder()

describe('sha256', () => {
  it('matches the published vectors', () => {
    expect(sha256Hex(encoder.encode(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    )
    expect(sha256Hex(encoder.encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
    expect(sha256Hex(encoder.encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    )
  })

  it('reuses its buffers across calls', () => {
    const scratch = sha256Scratch()
    expect(sha256Hex(encoder.encode('flow'), scratch)).toBe(sha256Hex(encoder.encode('flow')))
    expect(sha256Hex(encoder.encode('a longer message than the first one'), scratch)).toBe(
      sha256Hex(encoder.encode('a longer message than the first one')),
    )
  })
})

describe('lrc', () => {
  it('stamps centiseconds, the shape players read', () => {
    expect(lrcStamp(0)).toBe('[00:00.00]')
    expect(lrcStamp(61_239)).toBe('[01:01.23]')
  })

  it('builds a file with a header and the lines in time order', () => {
    const lrc = buildLrc({
      title: 'Flow',
      artist: 'A',
      album: 'EP',
      points: [
        { at: 8000, text: ' second' },
        { at: 4000, text: 'first ' },
        { at: 12_000, text: '   ' },
      ],
    })
    expect(lrc.split('\n')).toEqual([
      '[ti:Flow]',
      '[ar:A]',
      '[al:EP]',
      '[re:Flowstate]',
      '[00:04.00]first',
      '[00:08.00]second',
    ])
  })

  it('reads its own output back', () => {
    const points = [{ at: 4_000, text: 'one' }, { at: 61_500, text: 'two' }]
    expect(parseLrc(buildLrc({ title: 'x', points }))).toEqual(points)
  })

  it('reads a hundredth and a thousandth timestamp the same way', () => {
    expect(parseLrc('[00:01.5]a\n[00:02.250]b')).toEqual([
      { at: 1500, text: 'a' },
      { at: 2250, text: 'b' },
    ])
  })

  it('drops timestamps from the plain lyrics', () => {
    expect(plainFromPoints([{ at: 0, text: 'one' }, { at: 10, text: ' ' }, { at: 20, text: 'two' }])).toBe(
      'one\ntwo',
    )
  })

  it('guesses a length from the last stamp and one bar', () => {
    // 90 BPM: one bar is 2.667s, the last line is at 10s.
    expect(trackSeconds([{ at: 10_000, text: 'x' }], 90)).toBe(13)
    expect(trackSeconds([], 90)).toBe(3)
  })

  it('spreads lines onto the beat', () => {
    expect(spreadByTempo([{ at: 0, text: 'a' }, { at: 0, text: 'b' }], 120)).toEqual([
      { at: 0, text: 'a' },
      { at: 2000, text: 'b' },
    ])
  })
})

describe('assistant', () => {
  const song = {
    id: 's1',
    title: 'Flow',
    artist: 'A',
    genre: 'hiphop',
    bpm: 90,
    beatStyle: 'trap',
    topic: '',
    sections: [
      { id: 'x', kind: 'verse', title: 'Verse 1', target: 12, lines: [
        { id: 'l1', text: 'first bar', drafts: [], takes: [] },
        { id: 'l2', text: '', drafts: [], takes: [] },
      ] },
    ],
  } as unknown as Song

  it('takes a base address or a full chat path', () => {
    expect(chatEndpoint('https://api.z.ai/api/paas/v4')).toBe(
      'https://api.z.ai/api/paas/v4/chat/completions',
    )
    expect(chatEndpoint('https://api.z.ai/api/paas/v4/')).toBe(
      'https://api.z.ai/api/paas/v4/chat/completions',
    )
    expect(chatEndpoint('https://host/v1/chat/completions')).toBe('https://host/v1/chat/completions')
    expect(chatEndpoint('  ')).toBe('')
  })

  it('shows the model the shape of the song and its words', () => {
    const snapshot = songSnapshot(song)
    expect(snapshot).toContain('Title: Flow')
    expect(snapshot).toContain('90 BPM')
    expect(snapshot).toContain('Verse 1:')
    expect(snapshot).toContain('first bar')
  })

  it('asks for lyrics, not an essay', () => {
    const messages = assistantMessages(song, 'finish the verse')
    expect(messages[0].role).toBe('system')
    expect(messages[0].content).toContain('no preamble')
    expect(messages[1].content).toContain('finish the verse')
  })

  it('reads a reply from a chat completion', () => {
    expect(replyText({ choices: [{ message: { content: ' a bar ' } }] })).toBe('a bar')
    expect(replyText({ choices: [{ message: { content: [{ type: 'text', text: 'a' }, { text: 'b' }] } }] })).toBe('ab')
    expect(replyText({ choices: [] })).toBe('')
    expect(replyText(null)).toBe('')
  })
})

describe('more rhyme sites', () => {
  it('carries sites outside English, each with a page for the word', () => {
    const nonEnglish = RHYME_SOURCES.filter((source) =>
      ['rimas-es', 'rimas-ca', 'rimas-de', 'rimas-fr', 'rimas-it', 'rimas-pt', 'reimbuch', 'cercarime'].includes(source.id),
    )
    expect(nonEnglish).toHaveLength(8)
    for (const source of nonEnglish) {
      const url = rhymeLookupUrl(source.id, '', 'casa')
      expect(url).toMatch(/^https:\/\//)
      expect(url).toContain('/casa')
    }
  })

  it('sends a German word to a German lexicon', () => {
    expect(rhymeLookupUrl('reimbuch', '', 'Haus')).toBe('https://www.reimbuch.net/reim-auf/Haus')
    expect(rhymeLookupUrl('rimas-it', '', 'amore')).toBe(
      'https://www.rimas.es/rimas-con/amore?hl=it',
    )
  })
})

describe('beats', () => {
  it('has a provider for every marketplace and a file', () => {
    expect(BEAT_PROVIDERS).toHaveLength(6)
    expect(readSongBeat({ provider: 'traktrain', url: 'https://traktrain.com/x' })).toBeTruthy()
  })
})

const publishInput: PublishInput = {
  trackName: 'Flow',
  artistName: 'A',
  albumName: 'EP',
  duration: 180,
  plainLyrics: 'one\ntwo',
  syncedLyrics: '[00:00.00]one\n[00:04.00]two',
}

describe('proof of work', () => {
  it('reads a digest as words, the way the target compares', () => {
    const bytes = encoder.encode('abc')
    const words = sha256Words(bytes)
    const hex = sha256Hex(bytes)
    expect(Array.from(words, (word) => word.toString(16).padStart(8, '0')).join('')).toBe(hex)
    // The block path and the message path must agree, since the search uses one.
    const scratch = sha256Scratch()
    const block = new Uint8Array(64)
    block.set(bytes)
    block[3] = 0x80
    new DataView(block.buffer).setUint32(60, 24, false)
    scratch.block = block
    scratch.view = new DataView(block.buffer)
    expect(Array.from(sha256Block(scratch)).join()).toBe(Array.from(words).join())
  })

  it('compares a digest against a target by size, not by text', () => {
    const target = targetWords('00ff' + '0'.repeat(60))
    expect(target).not.toBeNull()
    // Equal is not below, and one less in the first word is.
    expect(underTarget(new Uint32Array([0x00ff0000, 0, 0, 0, 0, 0, 0, 0]), target!)).toBe(false)
    expect(underTarget(new Uint32Array([0x00feffff, 0, 0, 0, 0, 0, 0, 0]), target!)).toBe(true)
    expect(targetWords('zz')).toBeNull()
  })

  it('writes the nonce as eight zeroes and the counter in hex', () => {
    expect(nonceFor(0)).toBe('0000000000000000')
    expect(nonceFor(0xdeadbeef)).toBe('00000000deadbeef')
  })

  it('finds a nonce under a target, and keeps to its share of the counters', async () => {
    const prefix = 'VXMwW2qPfW2gkCNSl1i708NJkDghtAyU'
    const target = targetWords('00ff' + '0'.repeat(60))!
    const found = await searchNonce(prefix, target, { index: 1, stride: 4, batch: 32 })
    expect(found).not.toBeNull()
    expect(Number.parseInt(found!.nonce.slice(8), 16) % 4).toBe(1)
    const digest = sha256Words(encoder.encode(`${prefix}${found!.nonce}`))
    expect(underTarget(digest, target)).toBe(true)
  })
})

describe('lrclib', () => {
  it('checks the fields LRCLIB insists on', () => {
    expect(publishProblem(publishInput)).toBeNull()
    expect(publishProblem({ ...publishInput, trackName: ' ' })).toBe('The track needs a title.')
    expect(publishProblem({ ...publishInput, albumName: '' })).toContain('album')
    expect(publishProblem({ ...publishInput, duration: 0 })).toContain('between 1 and 3600')
    expect(publishProblem({ ...publishInput, syncedLyrics: '' })).toContain('timed lines')
  })

  it('solves a challenge and returns a nonce under the target', async () => {
    const prefix = 'VXMwW2qPfW2gkCNSl1i708NJkDghtAyU'
    const target = 'f'.repeat(64)
    const nonce = await solveChallenge(prefix, target, { batch: 64 })
    expect(nonce).toMatch(/^[0-9a-f]{16}$/)
    // LRCLIB splits the token on ':' and hashes prefix + nonce without it.
    expect(sha256Hex(encoder.encode(`${prefix}${nonce}`)) < target).toBe(true)
  })

  it('refuses a target it cannot compare', async () => {
    await expect(solveChallenge('p', 'zz')).rejects.toThrow('cannot read')
  })

  it('publishes through the relay the build was given, and directly without one', () => {
    expect(publishEndpoint('https://previews.example/')).toBe('https://previews.example/lrclib/publish')
    expect(publishEndpoint('')).toBe(`${LRCLIB_API}/publish`)
    expect(publishEndpoint('not a url')).toBe(`${LRCLIB_API}/publish`)
  })

  it('sends the token and the lyrics to /publish', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      if (url.endsWith('/request-challenge')) {
        return new Response(JSON.stringify({ prefix: 'abc', target: 'f'.repeat(64) }), { status: 200 })
      }
      return new Response('{}', { status: 201 })
    }) as unknown as typeof fetch

    await publishLyrics(publishInput, { fetchImpl, batch: 64, relayUrl: '' })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toBe(`${LRCLIB_API}/request-challenge`)
    expect(calls[1].url).toBe(`${LRCLIB_API}/publish`)
    const headers = calls[1].init.headers as Record<string, string>
    expect(headers['X-Publish-Token']).toMatch(/^abc:[0-9a-f]{16}$/)
    expect(JSON.parse(String(calls[1].init.body))).toEqual({
      trackName: 'Flow',
      artistName: 'A',
      albumName: 'EP',
      duration: 180,
      plainLyrics: 'one\ntwo',
      syncedLyrics: '[00:00.00]one\n[00:04.00]two',
    })
  })

  it('sends the token through the relay when the build was given one', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      if (url.endsWith('/request-challenge')) {
        return new Response(JSON.stringify({ prefix: 'abc', target: 'f'.repeat(64) }), { status: 200 })
      }
      return new Response('{}', { status: 201 })
    }) as unknown as typeof fetch

    await publishLyrics(publishInput, { fetchImpl, batch: 64, relayUrl: 'https://previews.example/' })
    // Only the hop changes: the token the tab solved is the one that is sent.
    expect(calls[1].url).toBe('https://previews.example/lrclib/publish')
    const headers = calls[1].init.headers as Record<string, string>
    expect(headers['X-Publish-Token']).toMatch(/^abc:[0-9a-f]{16}$/)
  })

  it('names a host that has no relay instead of blaming the network', async () => {
    const fetchImpl = (async (url: string) => {
      if (url.endsWith('/request-challenge')) {
        return new Response(JSON.stringify({ prefix: 'abc', target: 'f'.repeat(64) }), { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    await expect(
      publishLyrics(publishInput, { fetchImpl, batch: 64, relayUrl: 'https://previews.example' }),
    ).rejects.toThrow('not deployed')
  })

  it('turns a refusal into the reason LRCLIB gave', async () => {
    const fetchImpl = (async (url: string) => {
      if (url.endsWith('/request-challenge')) {
        return new Response(JSON.stringify({ prefix: 'abc', target: 'f'.repeat(64) }), { status: 200 })
      }
      return new Response(
        JSON.stringify({ message: 'The provided publish token is incorrect', name: 'IncorrectPublishTokenError' }),
        { status: 400 },
      )
    }) as unknown as typeof fetch
    await expect(publishLyrics(publishInput, { fetchImpl, batch: 64, relayUrl: '' })).rejects.toThrow(
      'The provided publish token is incorrect',
    )
  })

  it('stops when the token search is cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      solveChallenge('abc', '0'.repeat(64), { signal: controller.signal, batch: 8 }),
    ).rejects.toThrow('Stopped')
  })

  it('reports a challenge it cannot fetch', async () => {
    const fetchImpl = (async () => new Response('nope', { status: 503 })) as unknown as typeof fetch
    await expect(requestChallenge(fetchImpl)).rejects.toThrow('503')
  })

  it('retries a challenge request LRCLIB rate limited', async () => {
    let asks = 0
    const fetchImpl = (async () => {
      asks += 1
      if (asks === 1) {
        return new Response('{}', { status: 429, headers: { 'Retry-After': '4' } })
      }
      return new Response(JSON.stringify({ prefix: 'abc', target: 'f'.repeat(64) }), { status: 200 })
    }) as unknown as typeof fetch
    const waits: number[] = []
    const challenge = await requestChallenge(fetchImpl, {
      retryWait: async (ms) => {
        waits.push(ms)
      },
    })
    expect(waits).toEqual([4000])
    expect(asks).toBe(2)
    expect(challenge.prefix).toBe('abc')
  })
})

// The panel prints one of these per failed publish: on a phone, "it did not
// work" is useless, so the step has to be named.
describe('publish failures name the step', () => {
  const challenge = () =>
    new Response(JSON.stringify({ prefix: 'abc', target: 'f'.repeat(64) }), { status: 200 })

  async function failureOf(run: Promise<void>): Promise<PublishError> {
    try {
      await run
    } catch (error) {
      if (error instanceof PublishError) return error
      throw error
    }
    throw new Error('the publish was expected to fail')
  }

  function refusal(status: number, body: unknown, relayUrl = 'https://previews.example') {
    const fetchImpl = (async (url: string) => {
      if (url.endsWith('/request-challenge')) return challenge()
      return new Response(JSON.stringify(body), { status })
    }) as unknown as typeof fetch
    return failureOf(
      publishLyrics(publishInput, {
        fetchImpl,
        batch: 64,
        relayUrl,
        // The retry itself is what the rate-limit tests check; here it only has
        // to not sleep, or the suite would sit out every Retry-After.
        retryWait: async () => undefined,
      }),
    )
  }

  it('says the relay is not deployed when the host answers 404', async () => {
    const failure = await refusal(404, { message: 'not found' })
    expect(failure.stage).toBe('relay')
    expect(failure.status).toBe(404)
    expect(failure.problem).toContain('not deployed')
    expect(failure.hint).toContain('/lrclib/publish')
  })

  it('says the publish never got past the relay when it answers 502', async () => {
    const failure = await refusal(502, { message: 'LRCLIB could not be reached just now.' })
    expect(failure.stage).toBe('relay')
    expect(failure.problem).toContain('could not pass the publish to LRCLIB')
    // LRCLIB's own wording comes through, so the reason is not lost.
    expect(failure.problem).toContain('could not be reached just now')
  })

  it('calls a refused token a refused token, with what to do about it', async () => {
    const failure = await refusal(400, {
      message: 'The provided publish token is incorrect',
      name: 'IncorrectPublishTokenError',
    })
    expect(failure.stage).toBe('lrclib')
    expect(failure.problem).toContain('rejected the publish token')
    expect(failure.problem).toContain('IncorrectPublishTokenError')
    expect(failure.hint).toContain('five minutes')
  })

  it('blames LRCLIB itself on a server error or a rate limit', async () => {
    const down = await refusal(503, { message: 'busy', name: 'ServerOverloaded' })
    expect(down.stage).toBe('lrclib')
    expect(down.problem).toContain('failing on its side')
    expect(down.status).toBe(503)

    const limited = await refusal(429, { message: 'Too many requests', name: 'RateLimitExceeded' })
    expect(limited.stage).toBe('lrclib')
    expect(limited.problem).toContain('still rate limiting')
    expect(limited.hint).toContain('Retry-After')
  })

  // A 429 is the one refusal that is not a dead end: LRCLIB says how long to
  // wait, so the publish pauses and sends the same token once more before it
  // calls the step a stop.
  describe('a rate-limited publish waits and tries once more', () => {
    const limited = (header?: string) =>
      new Response(JSON.stringify({ message: 'Too many requests', name: 'RateLimitExceeded' }), {
        status: 429,
        headers: header === undefined ? undefined : { 'Retry-After': header },
      })

    it('waits out Retry-After and publishes on the retry', async () => {
      const tokens: string[] = []
      let posts = 0
      const fetchImpl = (async (url: string, init: RequestInit) => {
        if (url.endsWith('/request-challenge')) return challenge()
        tokens.push((init.headers as Record<string, string>)['X-Publish-Token'])
        posts += 1
        return posts === 1 ? limited('7') : new Response('{}', { status: 201 })
      }) as unknown as typeof fetch
      const waits: number[] = []
      await publishLyrics(publishInput, {
        fetchImpl,
        batch: 64,
        relayUrl: 'https://previews.example',
        retryWait: async (ms) => {
          waits.push(ms)
        },
      })
      expect(waits).toEqual([7000])
      // A 429 writes nothing, so the token that was solved is still good to send.
      expect(tokens).toHaveLength(2)
      expect(tokens[1]).toBe(tokens[0])
    })

    it('keeps the step when the retry is limited too', async () => {
      const fetchImpl = (async (url: string) =>
        url.endsWith('/request-challenge') ? challenge() : limited('2')) as unknown as typeof fetch
      const waits: number[] = []
      const failure = await failureOf(
        publishLyrics(publishInput, {
          fetchImpl,
          batch: 64,
          relayUrl: 'https://previews.example',
          retryWait: async (ms) => {
            waits.push(ms)
          },
        }),
      )
      expect(waits).toEqual([2000])
      expect(failure.stage).toBe('lrclib')
      expect(failure.status).toBe(429)
      expect(failure.problem).toContain('still rate limiting')
      expect(failure.hint).toContain('paused 2s')
      expect(failure.hint).toContain('nothing was written')
      expect(publishStageTitle(failure.stage)).toContain('step 3')
    })

    it('waits for a challenge that is rate limited too', async () => {
      let asks = 0
      const fetchImpl = (async (url: string) => {
        if (url.endsWith('/request-challenge')) {
          asks += 1
          return asks === 1 ? limited('1') : challenge()
        }
        return new Response('{}', { status: 201 })
      }) as unknown as typeof fetch
      const waits: number[] = []
      await publishLyrics(publishInput, {
        fetchImpl,
        batch: 64,
        relayUrl: '',
        retryWait: async (ms) => {
          waits.push(ms)
        },
      })
      expect(waits).toEqual([1000])
      expect(asks).toBe(2)
    })

    it('reads Retry-After as seconds, a date, or neither', () => {
      expect(retryAfterMs(limited('30'))).toBe(30_000)
      // A wild value is capped rather than parking the panel for an hour.
      expect(retryAfterMs(limited('3600'))).toBe(60_000)
      expect(retryAfterMs(limited())).toBe(5_000)
      expect(retryAfterMs(limited('not a number'))).toBe(5_000)
      const now = Date.parse('Tue, 08 Dec 2026 10:00:00 GMT')
      expect(retryAfterMs(limited('Tue, 08 Dec 2026 10:00:20 GMT'), now)).toBe(20_000)
      // A date already past means “now”, not a negative sleep.
      expect(retryAfterMs(limited('Tue, 08 Dec 2026 09:00:00 GMT'), now)).toBe(0)
    })

    it('treats a stop during the wait as the writer stopping', async () => {
      const controller = new AbortController()
      const fetchImpl = (async (url: string) =>
        url.endsWith('/request-challenge') ? challenge() : limited('30')) as unknown as typeof fetch
      const failure = await failureOf(
        publishLyrics(publishInput, {
          fetchImpl,
          batch: 64,
          relayUrl: 'https://previews.example',
          signal: controller.signal,
          retryWait: async () => {
            controller.abort()
            throw new Error('Stopped while waiting.')
          },
        }),
      )
      expect(failure.problem).toContain('waiting out')
      expect(failure.hint).toContain('writes nothing')
    })
  })

  it('puts a validation refusal at LRCLIB, not at the relay', async () => {
    const failure = await refusal(400, {
      message: 'duration: must be between 1 and 3600',
      name: 'ValidationError',
    })
    expect(failure.stage).toBe('lrclib')
    expect(failure.problem).toContain('ValidationError')
  })

  it('names a missing relay when the build was given none', async () => {
    // A browser cannot send X-Publish-Token at all: the preflight is refused, so
    // the fetcher rejects before LRCLIB ever answers.
    const fetchImpl = (async (url: string) => {
      if (url.endsWith('/request-challenge')) return challenge()
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    const failure = await failureOf(
      publishLyrics(publishInput, { fetchImpl, batch: 64, relayUrl: '' }),
    )
    expect(failure.stage).toBe('relay')
    expect(failure.problem).toContain('no publish relay')
    expect(failure.hint).toContain('CORS')
  })

  it('puts an LRCLIB that will not hand out a challenge at step 1', async () => {
    const fetchImpl = (async () => new Response('nope', { status: 503 })) as unknown as typeof fetch
    const failure = await failureOf(
      publishLyrics(publishInput, { fetchImpl, batch: 64, relayUrl: '' }),
    )
    expect(failure.stage).toBe('challenge')
    expect(failure.status).toBe(503)
    expect(publishStageTitle(failure.stage)).toContain('step 1')
  })

  it('reads a non-publish error as an unnamed stop instead of inventing a step', () => {
    expect(publishFailure(new Error('boom'))).toEqual({ stage: 'unknown', problem: 'boom', hint: '' })
  })

  it('heads each step so the panel can say where it stopped', () => {
    expect(publishStageTitle('token')).toContain('step 2')
    expect(publishStageTitle('relay')).toContain('step 3')
    expect(publishStageTitle('relay')).toContain('relay')
    expect(publishStageTitle('lrclib')).toContain('LRCLIB')
    expect(publishStageTitle('fields')).toContain('Before sending')
  })
})
