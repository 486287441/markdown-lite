import { ipcMain, type BrowserWindow, type Menu } from 'electron'
import { COMMANDS } from '../../commands'
import type { CommandManager } from '../../commands'
import { requireMenuItem } from '../lookup'

type Win = BrowserWindow | null | undefined

const toggleTypeMode = (win: Win, type: string): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::toggle-view-mode-entry', type)
  }
}

const toggleLayout = (win: Win, type: string): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::toggle-view-layout-entry', type)
  }
}

export const debugToggleDevTools = (win: Win): void => {
  if (win && global.MARKDOWN_LITE_DEBUG) {
    win.webContents.toggleDevTools()
  }
}

export const debugReloadWindow = (win: Win): void => {
  if (win && global.MARKDOWN_LITE_DEBUG) {
    ipcMain.emit('window-reload-by-id', win.id)
  }
}

export const showCommandPalette = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::show-command-palette')
  }
}

export const toggleFocusMode = (win: Win): void => {
  toggleTypeMode(win, 'focus')
}

export const toggleSourceCodeMode = (win: Win): void => {
  toggleTypeMode(win, 'sourceCode')
}

export const toggleSidebar = (win: Win): void => {
  toggleLayout(win, 'showSideBar')
}

export const toggleTabBar = (win: Win): void => {
  toggleLayout(win, 'showTabBar')
}

export const showTableOfContents = (win: Win): void => {
  toggleLayout(win, 'showToc')
}

export const toggleTypewriterMode = (win: Win): void => {
  toggleTypeMode(win, 'typewriter')
}

export const reloadImageCache = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::invalidate-image-cache')
  }
}


export const loadViewCommands = (commandManager: CommandManager): void => {
  commandManager.add(COMMANDS.VIEW_COMMAND_PALETTE, showCommandPalette)
  commandManager.add(COMMANDS.VIEW_FOCUS_MODE, toggleFocusMode)
  commandManager.add(COMMANDS.VIEW_FORCE_RELOAD_IMAGES, reloadImageCache)
  commandManager.add(COMMANDS.VIEW_SOURCE_CODE_MODE, toggleSourceCodeMode)
  commandManager.add(COMMANDS.VIEW_TOGGLE_SIDEBAR, toggleSidebar)
  commandManager.add(COMMANDS.VIEW_TOGGLE_TABBAR, toggleTabBar)
  commandManager.add(COMMANDS.VIEW_TOGGLE_TOC, showTableOfContents)
  for (const id of [COMMANDS.VIEW_OUTLINE_COLLAPSE_ALL, COMMANDS.VIEW_OUTLINE_EXPAND_ALL]) {
    commandManager.add(id, (win: Win) => win?.webContents.send('mt::execute-command-by-id', id))
  }
  commandManager.add(COMMANDS.VIEW_TYPEWRITER_MODE, toggleTypewriterMode)

  commandManager.add(COMMANDS.VIEW_DEV_RELOAD, debugReloadWindow)
  commandManager.add(COMMANDS.VIEW_TOGGLE_DEV_TOOLS, debugToggleDevTools)
}


// NOTE: Don't use static `getMenuItemById` here, instead request the menu by
//       window id from `AppMenu` manager.

export const viewLayoutChanged = (
  applicationMenu: Menu,
  changes: Record<string, unknown>
): void => {
  if ('showToc' in changes) {
    requireMenuItem(applicationMenu, 'tocMenuItem').checked = !!changes.showToc
  }
}
