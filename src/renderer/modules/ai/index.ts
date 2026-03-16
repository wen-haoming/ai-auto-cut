// ========================================
// AI 模块 (AI Module)
// ========================================
// 负责：AI 聊天面板、AI 助手日志、LLM 设置、设置状态管理

// Components
export { AIChatPanel } from './components/AIChatPanel'
export { AIAssistantPanel } from './components/AIAssistantPanel'
export type { AIMessage } from './components/AIAssistantPanel'
export { SettingsModal } from './components/SettingsModal'

// Store
export { useSettingsStore } from './store/useSettingsStore'
