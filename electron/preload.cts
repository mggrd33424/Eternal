import { contextBridge, ipcRenderer } from 'electron'

export interface ImportedAudioFile {
  id: string
  originalName: string
  storedFileName: string
  size: number
}

const eternalApi = {
  isDesktop: true,
  pickAudioFiles: (): Promise<ImportedAudioFile[]> =>
    ipcRenderer.invoke('eternal:pick-audio-files'),
  saveDroppedAudio: (payload: {
    name: string
    bytes: Uint8Array
  }): Promise<ImportedAudioFile> =>
    ipcRenderer.invoke('eternal:save-dropped-audio', payload),
  readAudio: (storedFileName: string): Promise<Uint8Array> =>
    ipcRenderer.invoke('eternal:read-audio', storedFileName),
  deleteAudio: (storedFileName: string): Promise<boolean> =>
    ipcRenderer.invoke('eternal:delete-audio', storedFileName),
  loadStore: (): Promise<unknown> => ipcRenderer.invoke('eternal:load-store'),
  saveStore: (data: unknown): Promise<boolean> =>
    ipcRenderer.invoke('eternal:save-store', data),
  toggleFullscreen: (): Promise<boolean> =>
    ipcRenderer.invoke('eternal:toggle-fullscreen'),
}

contextBridge.exposeInMainWorld('eternalDesktop', eternalApi)
