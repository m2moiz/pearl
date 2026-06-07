import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'

// No StrictMode: it double-invokes effects in dev, which would replay Healy's
// greeting twice. The demo is a linear conversation, so we keep a single pass.
ReactDOM.createRoot(document.getElementById('root')).render(<App />)
