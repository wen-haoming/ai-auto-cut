import { create } from 'zustand'
import type { AppSettings, LLMConfig } from '@shared/types/settings'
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

  // 加载设置（从 localStorage 或主进程）
  loadSettings: () => void

  // 保存设置
  saveSettings: () => void

  // 重置设置
  resetSettings: () => void
}

const STORAGE_KEY = 'ai-cut-settings'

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

export const useSettingsStore = create<SettingsStore>((set, get) => ({
  settings: loadFromStorage(),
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
