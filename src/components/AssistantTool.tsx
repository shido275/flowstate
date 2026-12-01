import { useState } from 'react'
import { Copy, Loader2, Sparkles, Wand2 } from 'lucide-react'
import type { Song } from '../types'
import { ASSISTANT_PROMPTS, askAssistant, chatEndpoint, type AssistantConfig } from '../lib/ai'

interface Props {
  song: Song
  config: AssistantConfig
  onNotify: (msg: string) => void
}

/**
 * The optional co-writer that talks to a model. Off unless the writer turned it
 * on and gave it a key; the request leaves this browser for the endpoint the
 * writer chose, and nothing is stored beyond that key.
 */
export default function AssistantTool({ song, config, onNotify }: Props) {
  const [prompt, setPrompt] = useState('')
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const ready = !!chatEndpoint(config.endpoint) && !!config.model.trim() && !!config.apiKey.trim()

  const ask = async (question = prompt) => {
    if (!question.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      setReply(await askAssistant(config, song, question))
      setPrompt(question)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The assistant did not answer.')
    } finally {
      setBusy(false)
    }
  }

  if (!ready) {
    return (
      <div className="assistant-empty">
        <Sparkles size={20} strokeWidth={1.6} />
        <h3>Give the assistant a key</h3>
        <p>
          Turn the assistant on under Settings → Assistant and paste an OpenAI-compatible
          endpoint, a model name and your own API key. The key stays in this browser, and the
          request goes straight to that endpoint — Flowstate has no server in the middle.
        </p>
      </div>
    )
  }

  return (
    <div className="assistant-tool">
      <div className="assistant-prompts">
        {ASSISTANT_PROMPTS.map((idea) => (
          <button key={idea.label} className="word-chip is-alt" onClick={() => void ask(idea.ask)} disabled={busy}>
            {idea.label}
          </button>
        ))}
      </div>

      <label className="field">
        <span className="field-label">What do you want from it?</span>
        <textarea
          className="text-input assistant-input"
          rows={3}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="Finish the verse with the same rhyme scheme, or give me four bars about the bridge"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              void ask()
            }
          }}
        />
      </label>

      <div className="button-row">
        <button className="primary-btn sm" onClick={() => void ask()} disabled={busy || !prompt.trim()}>
          {busy ? <Loader2 size={14} className="spin" /> : <Wand2 size={14} />}
          {busy ? 'Thinking…' : 'Ask the assistant'}
        </button>
        <span className="tool-note">⌘/Ctrl + Enter</span>
      </div>

      {error && <p className="lexicon-error">{error}</p>}

      {reply && (
        <div className="assistant-reply">
          <div className="row-between">
            <span className="group-caption">The model’s bars</span>
            <button
              className="ghost-btn sm"
              onClick={() => {
                void navigator.clipboard
                  .writeText(reply)
                  .then(() => onNotify('Copied'))
                  .catch(() => onNotify('Copy is blocked in this browser'))
              }}
            >
              <Copy size={13} /> Copy
            </button>
          </div>
          <pre>{reply}</pre>
        </div>
      )}

      <p className="tool-note">
        Nothing is saved: the reply is here until you close the panel. Paste the lines you keep
        into a bar, so the draft stays yours.
      </p>
    </div>
  )
}
