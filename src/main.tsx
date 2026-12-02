import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/lora/400.css'
import '@fontsource/lora/500.css'
import '@fontsource/lora/600.css'
import './styles.css'
import App from './App'
import PublicSong from './components/PublicSong'
import { ensureDictionary } from './lib/engine'

// A published song is read in its own page: the editor is not mounted, so a
// visitor never builds a local library just to read someone's lyrics.
const published = /^#\/s\/([^/?#]+)/.exec(window.location.hash)
const slug = published ? decodeURIComponent(published[1]) : null

if (!slug) {
  // The pronunciation dictionary is its own chunk; start fetching it immediately
  // so rhyme colour and exact syllables are ready by the first line of writing.
  ensureDictionary()
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {slug ? <PublicSong slug={slug} /> : <App />}
  </React.StrictMode>,
)

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .catch(() => undefined)
  })
}
