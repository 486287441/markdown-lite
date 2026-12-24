import { shell, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { checkUpdates } from '../actions/markdown-lite'
import { t } from '../../i18n'
import { isUpdaterSupported } from '../../updater/support'

export default function(): MenuItemConstructorOptions {
  const submenu: MenuItemConstructorOptions[] = [
    {
      label: t('menu.help.markdownReference'),
      click() {
        shell.openExternal(
          'https://commonmark.org/help/'
        )
      }
    },
    {
      label: t('menu.help.changelog'),
      click() {
        shell.openExternal('https://github.com/486287441/markdown-lite/releases')
      }
    },
    { type: 'separator' },
    {
      label: t('menu.help.askQuestion'),
      click() {
        shell.openExternal('https://github.com/486287441/markdown-lite/discussions')
      }
    },
    {
      label: t('menu.help.reportBug'),
      click() {
        shell.openExternal('https://github.com/486287441/markdown-lite/issues')
      }
    },
    {
      label: t('menu.help.viewSource'),
      click() {
        shell.openExternal('https://github.com/486287441/markdown-lite')
      }
    },
    {
      type: 'separator'
    },
    {
      label: t('menu.help.license'),
      click() {
        shell.openExternal('https://github.com/486287441/markdown-lite/blob/main/LICENSE')
      }
    }
  ]

  const helpMenu: MenuItemConstructorOptions = {
    label: t('menu.help.help'),
    role: 'help',
    submenu
  }

  if (isUpdaterSupported()) {
    submenu.push(
      {
        type: 'separator'
      },
      {
        label: t('menu.help.checkUpdates'),
        click(_menuItem, browserWindow) {
          checkUpdates((browserWindow as BrowserWindow | undefined) ?? null)
        }
      }
    )
  }

  return helpMenu
}
