import { readFile, writeFile } from 'node:fs/promises'
import { screen, type BrowserWindow, type Rectangle } from 'electron'

interface WindowState {
  bounds: Pick<Rectangle, 'width' | 'height'> & Partial<Pick<Rectangle, 'x' | 'y'>>
  maximized: boolean
}

const DEFAULT: WindowState = { bounds: { width: 1280, height: 820 }, maximized: false }

export async function loadWindowState(file: string): Promise<WindowState> {
  try {
    const saved = JSON.parse(await readFile(file, 'utf8')) as WindowState
    const { x, y, width, height } = saved.bounds
    if (typeof x === 'number' && typeof y === 'number') {
      // Ignore positions that are no longer on any display (monitor unplugged).
      const visible = screen.getAllDisplays().some((d) => {
        const b = d.workArea
        return x >= b.x - 20 && y >= b.y - 20 && x < b.x + b.width && y < b.y + b.height
      })
      if (!visible) return { ...DEFAULT, maximized: saved.maximized }
    }
    return { bounds: { width: Math.max(960, width), height: Math.max(640, height), x, y }, maximized: !!saved.maximized }
  } catch {
    return DEFAULT
  }
}

export function trackWindowState(win: BrowserWindow, file: string, maximized: boolean): void {
  if (maximized) win.maximize()
  let timer: NodeJS.Timeout | undefined
  const save = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (win.isDestroyed()) return
      const state: WindowState = { bounds: win.isMaximized() ? win.getNormalBounds() : win.getBounds(), maximized: win.isMaximized() }
      void writeFile(file, JSON.stringify(state)).catch(() => undefined)
    }, 400)
  }
  win.on('resize', save)
  win.on('move', save)
  win.on('close', save)
}
