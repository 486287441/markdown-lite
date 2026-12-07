import { type MenuItemConstructorOptions } from 'electron'
import edit from './edit'
import prefEdit from './prefEdit'
import file from './file'
import help from './help'
import markdownLite from './markdown-lite'
import view from './view'
import window from './window'
import type Keybindings from '../../keyboard/shortcutHandler'
import type Preference from '../../preferences'

export { default as dockMenu } from './dock'

export const configSettingMenu = (keybindings: Keybindings): MenuItemConstructorOptions[] => {
  return [
    ...(process.platform === 'darwin' ? [markdownLite(keybindings)] : []),
    prefEdit(keybindings),
    help()
  ]
}

export default function(
  keybindings: Keybindings,
  preferences: Preference,
  recentlyUsedFiles: string[] = []
): MenuItemConstructorOptions[] {
  return [
    ...(process.platform === 'darwin' ? [markdownLite(keybindings)] : []),
    file(keybindings, preferences, recentlyUsedFiles),
    edit(keybindings),
    window(keybindings),
    view(keybindings),
    help()
  ]
}
