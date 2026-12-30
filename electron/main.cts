import { app, BrowserWindow, dialog, ipcMain, session } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'

const isDev = !app.isPackaged

function configureYoutubeEmbedHeaders(): void {
  session.defaultSession.webRequest.onBeforeSendHeaders(
    {
      urls: [
        'https://www.youtube.com/*',
        'https://www.youtube-nocookie.com/*',
        'https://*.googlevideo.com/*',
      ],
    },
    (details, callback) => {
      const headers = { ...details.requestHeaders }
      if (!headers.Referer || headers.Referer.startsWith('file://')) {
        headers.Referer = 'https://eternal-rhythm.local/'
      }
      callback({ requestHeaders: headers })
    },
  )
}

function getSongsDir(): string {
  const dir = path.join(app.getPath('userData'), 'songs')
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  return dir
}

function getStorePath(): string {
  return path.join(app.getPath('userData'), 'eternal-store.json')
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1060,
    minHeight: 680,
    backgroundColor: '#090c12',
    autoHideMenuBar: true,
    title: 'ETERNAL — Custom Rhythm Engine',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  if (isDev) {
    win.loadURL('http://127.0.0.1:5173')
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'))
  }

  return win
}

function registerIpcHandlers(): void {
  ipcMain.handle('eternal:pick-audio-files', async () => {
    const result = await dialog.showOpenDialog({
      title: '리듬게임에 추가할 음원 선택',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Audio Files',
          extensions: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'webm'],
        },
      ],
    })

    if (result.canceled || result.filePaths.length === 0) {
      return []
    }

    const songsDir = getSongsDir()
    const imported: Array<{
      id: string
      originalName: string
      storedFileName: string
      size: number
    }> = []

    for (const filePath of result.filePaths) {
      try {
        const ext = path.extname(filePath).toLowerCase() || '.mp3'
        const originalName = path.basename(filePath, ext)
        const id = `custom-${crypto.randomBytes(6).toString('hex')}`
        const storedFileName = `${id}${ext}`
        const destPath = path.join(songsDir, storedFileName)
        fs.copyFileSync(filePath, destPath)
        const stats = fs.statSync(destPath)
        imported.push({
          id,
          originalName,
          storedFileName,
          size: stats.size,
        })
      } catch (err) {
        console.error('Failed to import audio file:', filePath, err)
      }
    }

    return imported
  })

  ipcMain.handle(
    'eternal:save-dropped-audio',
    async (_event, payload: { name: string; bytes: Uint8Array }) => {
      const songsDir = getSongsDir()
      const ext = path.extname(payload.name).toLowerCase() || '.mp3'
      const originalName = path.basename(payload.name, ext)
      const id = `custom-${crypto.randomBytes(6).toString('hex')}`
      const storedFileName = `${id}${ext}`
      const destPath = path.join(songsDir, storedFileName)
      fs.writeFileSync(destPath, Buffer.from(payload.bytes))
      return {
        id,
        originalName,
        storedFileName,
        size: payload.bytes.byteLength,
      }
    },
  )

  ipcMain.handle('eternal:read-audio', async (_event, storedFileName: string) => {
    const safeName = path.basename(storedFileName)
    const targetPath = path.join(getSongsDir(), safeName)
    if (!fs.existsSync(targetPath)) {
      throw new Error(`Audio file not found: ${safeName}`)
    }
    const buf = fs.readFileSync(targetPath)
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  })

  ipcMain.handle('eternal:delete-audio', async (_event, storedFileName: string) => {
    const safeName = path.basename(storedFileName)
    const targetPath = path.join(getSongsDir(), safeName)
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath)
    }
    return true
  })

  ipcMain.handle('eternal:load-store', async () => {
    const storePath = getStorePath()
    if (!fs.existsSync(storePath)) {
      return null
    }
    try {
      const raw = fs.readFileSync(storePath, 'utf-8')
      return JSON.parse(raw)
    } catch {
      return null
    }
  })

  ipcMain.handle('eternal:save-store', async (_event, data: unknown) => {
    const storePath = getStorePath()
    fs.writeFileSync(storePath, JSON.stringify(data, null, 2), 'utf-8')
    return true
  })

  ipcMain.handle('eternal:toggle-fullscreen', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return false
    const next = !win.isFullScreen()
    win.setFullScreen(next)
    return next
  })
}

app.whenReady().then(() => {
  configureYoutubeEmbedHeaders()
  registerIpcHandlers()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
