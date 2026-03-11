/** LLM 提供商（当前仅支持 MiniMax） */
export type LLMProvider = 'minimax'

/** MiniMax Coding Plan 支持的模型 */
export const MINIMAX_MODELS = [
  { value: 'MiniMax-M2.5', label: 'MiniMax M2.5', desc: '最新模型，更强推理与代码能力' },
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

/** 应用设置 */
export interface AppSettings {
  llm: LLMConfig
  outputDir: string
  language: 'zh' | 'en'
}

/** 默认设置 */
export const DEFAULT_SETTINGS: AppSettings = {
  llm: {
    provider: 'minimax',
    apiKey: '',
    model: 'MiniMax-M2.5'
  },
  outputDir: '',
  language: 'zh'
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
  /** 缩略图路径 */
  thumbnail?: string
  /** 创建时间 */
  createdAt: number
  /** 状态标记 */
  status?: 'pending' | 'processing' | 'done' | 'error'
}
