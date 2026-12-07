const removedCommands = new Set([
  'edit.find-in-folder',
  'edit.screenshot',
  'file.add-folder',
  'file.close-tab',
  'file.export-file',
  'file.export-file.pdf',
  'file.import-file',
  'file.new-tab',
  'file.open-folder',
  'file.print',
  'view.toggle-sidebar',
  'view.toggle-tabbar',
  'view.typewriter-mode',
  'window.change-theme'
])

export const isMinimalEditorCommand = (id: string): boolean =>
  !removedCommands.has(id) && !/^(format|paragraph|spellchecker|tabs)\./.test(id)
