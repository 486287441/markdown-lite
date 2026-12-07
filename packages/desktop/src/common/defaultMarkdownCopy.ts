export const defaultMarkdownCopy = (language: string) => language.startsWith('zh') ? {
  title: '设为默认 Markdown 应用？',
  description: '以后双击 Markdown 文件，即可直接使用 Markdown Lite 打开。',
  action: '设为默认应用',
  cancel: '暂不设置',
  setting: '默认 Markdown 应用',
  success: 'Markdown Lite 已设为 .md 和 .markdown 的默认应用。',
  failed: '未能确认默认应用。请在系统设置中检查 .md 和 .markdown 的打开方式。'
} : {
  title: 'Make Markdown Lite the default Markdown app?',
  description: 'Double-click a Markdown file to open it in Markdown Lite.',
  action: 'Set as default',
  cancel: 'Not now',
  setting: 'Default Markdown app',
  success: 'Markdown Lite is the default app for .md and .markdown files.',
  failed: 'The default app could not be confirmed. Check the associations for .md and .markdown in system settings.'
}
