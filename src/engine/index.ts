import { AudioEngine } from './engine'

const api = window.onetune
const engine = new AudioEngine((message) => api.sendEngineMessage(message))

api.onEngineCommand((command) => engine.handleCommand(command))

navigator.mediaDevices?.addEventListener('devicechange', () => {
  void engine.refreshDevices()
})

void engine.refreshDevices()
