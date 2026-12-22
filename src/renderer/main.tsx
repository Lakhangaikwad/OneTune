import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import { EngineApp } from './EngineApp'

const params = new URLSearchParams(window.location.search)
const root = document.getElementById('root')

if (!root) throw new Error('OneTune renderer root is missing.')

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    {params.get('engine') === '1' ? <EngineApp /> : <App />}
  </React.StrictMode>
)
