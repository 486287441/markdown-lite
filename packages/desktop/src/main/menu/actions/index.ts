import { loadEditCommands } from './edit'
import { loadFileCommands, type ManagedFileActionsProvider } from './file'
import { loadFormatCommands } from './format'
import { loadMarkdownLiteCommands } from './markdown-lite'
import { loadParagraphCommands } from './paragraph'
import { loadViewCommands } from './view'
import { loadWindowCommands } from './window'
import type { CommandManager } from '../../commands'

export const loadMenuCommands = (
  commandManager: CommandManager,
  getManagedActions?: ManagedFileActionsProvider
): void => {
  loadEditCommands(commandManager)
  loadFileCommands(commandManager, getManagedActions)
  loadFormatCommands(commandManager)
  loadMarkdownLiteCommands(commandManager)
  loadParagraphCommands(commandManager)
  loadViewCommands(commandManager)
  loadWindowCommands(commandManager)
}
