import { create } from 'zustand'
import type { AppSettings, LLMConfig, ThemeMode } from '@shared/types/settings'
import { DEFAULT_SETTINGS } from '@shared/types/settings'

interface SettingsStore {
  settings: AppSettings
  isOpen: boolean

  // 打开/关闭设置弹窗
  openSettings: () => void
  closeSettings: () => void

  // 更新 LLM 配置
  setLLMConfig: (config: Partial<LLMConfig>) => void

  // 更新输出目录
  setOutputDir: (dir: string) => void

  // 主题切换
  setTheme: (theme: ThemeMode) => void

  // 加载设置（从 localStorage 或主进程）
  loadSettings: () => void

  // 保存设置
  saveSettings: () => void

  // 重置设置
  resetSettings: () => void
}

const STORAGE_KEY = 'ai-cut-settings'

/** 应用主题到 DOM */
function applyTheme(theme: ThemeMode) {
  const root = document.documentElement
  let effectiveTheme: 'dark' | 'light' = 'dark'

  if (theme === 'system') {
    effectiveTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } else {
    effectiveTheme = theme
  }

  root.classList.remove('dark', 'light')
  root.classList.add(effectiveTheme)
  root.style.colorScheme = effectiveTheme
}

// 从 localStorage 加载设置
function loadFromStorage(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) }
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_SETTINGS }
}

const initialSettings = loadFromStorage()
// 启动时立即应用保存的主题
applyTheme(initialSettings.theme)

// 监听系统主题变化（仅 system 模式下生效）
if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    const current = useSettingsStore.getState().settings.theme
    if (current === 'system') {
      applyTheme('system')
    }
  })
}

export const useSettingsStore = create<SettingsStore>((set, get) => ({
  settings: initialSettings,
  isOpen: false,

  openSettings: () => set({ isOpen: true }),
  closeSettings: () => set({ isOpen: false }),

  setLLMConfig: (config) =>
    set((state) => ({
      settings: {
        ...state.settings,
        llm: { ...state.settings.llm, ...config }
      }
    })),

  setOutputDir: (dir) =>
    set((state) => ({
      settings: { ...state.settings, outputDir: dir }
    })),

  setTheme: (theme) => {
    set((state) => ({
      settings: { ...state.settings, theme }
    }))
    applyTheme(theme)
    // 自动保存
    const { settings } = get()
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...settings, theme }))
    } catch { /* ignore */ }
  },

  loadSettings: () => {
    set({ settings: loadFromStorage() })
  },

  saveSettings: () => {
    const { settings } = get()
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
    } catch {
      // ignore
    }
  },

  resetSettings: () => {
    set({ settings: { ...DEFAULT_SETTINGS } })
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      // ignore
    }
  }
}))
