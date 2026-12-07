import type { RouteRecordRaw } from 'vue-router'
import App from '@/pages/app.vue'
import { preferenceCategories } from '@/prefComponents/categories'

const parseSettingsPage = (type: string | null | undefined): string => {
  const category = type?.split('/')[1]
  return `/preference/${preferenceCategories.find(item => item.id === category)?.id ?? 'general'}`
}

const routes = (type: string | null | undefined): RouteRecordRaw[] => [
  {
    path: '/',
    redirect: type === 'editor' ? '/editor' : parseSettingsPage(type)
  },
  { path: '/editor', component: App },
  {
    path: '/preference',
    component: () => import('@/pages/preference.vue'),
    children: [
      { path: '', redirect: '/preference/general' },
      ...preferenceCategories.map(category => ({
        path: category.id,
        name: category.id,
        component: () => import('@/prefComponents/categoryPage.vue'),
        props: { category: category.id }
      })),
      { path: ':pathMatch(.*)*', redirect: '/preference/general' }
    ]
  }
]

export default routes
