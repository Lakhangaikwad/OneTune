import { WebAudioEngine } from './engine'

const api = window.onetune
const engine = new WebAudioEngine((message) => api.sendEngineMessage(message))

api.onEngineCommand((command) => engine.handleCommand(command))

navigator.mediaDevices?.addEventListener('devicechange', () => {
  void engine.refreshDevices()
})

api.sendEngineMessage({ type: 'engine-ready' })
void engine.refreshDevices()
