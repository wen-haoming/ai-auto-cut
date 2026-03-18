/** LLM 提供商（当前仅支持 MiniMax） */
export type LLMProvider = 'minimax'

/** MiniMax Coding Plan 支持的模型 */
export const MINIMAX_MODELS = [
  { value: 'MiniMax-M2.7', label: 'MiniMax M2.7', desc: '最新旗舰模型，推荐使用' },
  { value: 'MiniMax-M2.5', label: 'MiniMax M2.5', desc: '上一代旗舰模型' },
  { value: 'MiniMax-M2.1', label: 'MiniMax M2.1', desc: '稳定版本' },
  { value: 'MiniMax-M2', label: 'MiniMax M2', desc: '基础版本' }
] as const

/** MiniMax Coding Plan 固定 Base URL（兼容 Anthropic API） */
export const MINIMAX_BASE_URL = 'https://api.minimaxi.com/anthropic'

/** LLM 配置 */
export interface LLMConfig {
  provider: LLMProvider
  apiKey: string
  model: string
}

/** 主题模式 */
export type ThemeMode = 'dark' | 'light' | 'system'

/** 应用设置 */
export interface AppSettings {
  llm: LLMConfig
  outputDir: string
  language: 'zh' | 'en'
  theme: ThemeMode
}

/** 默认设置 */
export const DEFAULT_SETTINGS: AppSettings = {
  llm: {
    provider: 'minimax',
    apiKey: 'sk-cp-W0IGtunYJVzL8w9ZKKlV0sA2GokM69NY4iTLhuj2sw0QKvrk984Z48nLNEaxjExnmnaRcQqp99QhK5N37jAVvfZgu5n0DSTSWVXAJtQpDvfwYsK0U8UKWR8',
    model: 'MiniMax-M2.7'
  },
  outputDir: '',
  language: 'zh',
  theme: 'dark'
}

/** 项目文件节点类型 */
export type ProjectNodeType = 'video' | 'clip' | 'summary' | 'subtitle' | 'folder'

/** 项目文件节点 */
export interface ProjectFileNode {
  id: string
  name: string
  type: ProjectNodeType
  path: string
  parentId?: string
  children?: ProjectFileNode[]
  /** 视频元信息，仅 video 类型有 */
  duration?: number
  /** 切片起始时间（秒），仅 clip/summary 类型有 */
  startTime?: number
  /** 切片结束时间（秒），仅 clip/summary 类型有 */
  endTime?: number
  /** 缩略图路径 */
  thumbnail?: string
  /** 创建时间 */
  createdAt: number
  /** 状态标记 */
  status?: 'pending' | 'processing' | 'done' | 'error'
}
