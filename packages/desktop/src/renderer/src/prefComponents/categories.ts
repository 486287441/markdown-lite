import { Setting, Brush } from '@element-plus/icons-vue'

export const preferenceCategories = [
  { id: 'general', icon: Setting },
  { id: 'appearance', icon: Brush }
] as const
export type PreferenceCategoryId = (typeof preferenceCategories)[number]['id']

export const generalGroups: Partial<Record<PreferenceCategoryId, readonly string[]>> = {
  general: ['language', 'opening', 'windowOpening', 'navigation'],
  appearance: ['windowAppearance']
}
export const editorGroups: Partial<Record<PreferenceCategoryId, readonly string[]>> = {
  appearance: ['typography']
}
