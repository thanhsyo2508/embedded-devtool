import React from 'react'
import ReactDOM from 'react-dom/client'
import './i18n'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
)

// Fades out the static splash from index.html (shown instantly, before any
// JS has even loaded, to cover the blank-white gap while the bundle parses
// and React mounts). Double rAF: the first fires once React has committed
// this render to the DOM, the second waits for the browser to actually
// paint it — removing the splash any earlier could flash the still-blank
// page underneath it for a frame.
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    const splash = document.getElementById('app-splash')
    if (!splash) return
    splash.classList.add('app-splash-hidden')
    splash.addEventListener('transitionend', () => splash.remove(), { once: true })
  })
})
