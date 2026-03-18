import { create } from 'zustand'
import type { AppSettings, LLMConfig, ThemeMode } from '@shared/types/settings'
import { DEFAULT_SETTINGS } from '@shared/types/settings'

interface SettingsStore {
  settings: AppSettings
  isOpen: boolean
  openSettings: () => void
  closeSettings: () => void
  setLLMConfig: (config: Partial<LLMConfig>) => void
  setOutputDir: (dir: string) => void
  setTheme: (theme: ThemeMode) => void
  loadSettings: () => void
  saveSettings: () => void
  resetSettings: () => void
}

const STORAGE_KEY = 'ai-cut-settings'

function applyTheme(_theme: ThemeMode) {
  const root = document.documentElement
  root.classList.remove('dark', 'light')
  root.classList.add('dark')
  root.style.colorScheme = 'dark'
}

function loadFromStorage(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const saved = JSON.parse(raw)
      const merged = { ...DEFAULT_SETTINGS, ...saved }
      // 强制使用最新默认模型，忽略本地存储的旧模型值
      merged.llm = { ...merged.llm, model: DEFAULT_SETTINGS.llm.model }
      return merged
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_SETTINGS }
}

const initialSettings = loadFromStorage()
applyTheme(initialSettings.theme)

if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    const current = useSettingsStore.getState().settings.theme
    if (current === 'system') applyTheme('system')
  })
}

export const useSettingsStore = create<SettingsStore>((set, get) => ({
  settings: initialSettings,
  isOpen: false,
  openSettings: () => set({ isOpen: true }),
  closeSettings: () => set({ isOpen: false }),
  setLLMConfig: (config) => set((state) => ({ settings: { ...state.settings, llm: { ...state.settings.llm, ...config } } })),
  setOutputDir: (dir) => set((state) => ({ settings: { ...state.settings, outputDir: dir } })),
  setTheme: (theme) => {
    set((state) => ({ settings: { ...state.settings, theme } }))
    applyTheme(theme)
    const { settings } = get()
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...settings, theme })) } catch { /* ignore */ }
  },
  loadSettings: () => { set({ settings: loadFromStorage() }) },
  saveSettings: () => { const { settings } = get(); try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)) } catch { /* ignore */ } },
  resetSettings: () => { set({ settings: { ...DEFAULT_SETTINGS } }); try { localStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ } }
}))
