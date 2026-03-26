/** 处理模式 */
export type ProcessMode = 'clip' | 'summary' | 'subtitle_cn' | 'subtitle_bilingual'

/** 字幕语言模式 */
export type SubtitleMode = 'cn' | 'bilingual'

/** 导出格式 */
export type ExportFormat = 'video' | 'srt' | 'json' | 'txt'

/** 任务状态 */
export type TaskStatus = 'queued' | 'running' | 'review' | 'exported' | 'failed' | 'cancelled'

/** 处理阶段 */
export type ProcessingStage =
  | 'uploading'
  | 'extracting_audio'
  | 'transcribing'
  | 'analyzing'
  | 'generating_clips'
  | 'generating_summary'
  | 'generating_subtitles'
  | 'ready'

/** 视频元数据 */
export interface VideoMeta {
  filePath: string
  fileName: string
  duration: number
  width: number
  height: number
  fps: number
  codec: string
  fileSize: number
  thumbnailPath?: string
}

/** 切片粒度等级 */
export type ClipGranularity = 'coarse' | 'medium' | 'fine'

/** 任务配置 */
export interface TaskConfig {
  modes: ProcessMode[]
  targetDuration?: number // 精华版目标时长（秒）
  subtitleMode: SubtitleMode
  exportFormats: ExportFormat[]
  /** 切片粒度：coarse=粗粒度(大段主题), medium=中粒度(默认), fine=细粒度(小段话题) */
  clipGranularity?: ClipGranularity
}

/** 切片候选 */
export interface ClipCandidate {
  id: string
  title: string
  startTime: number
  endTime: number
  duration: number
  summary: string
  reason: string
  score: number
  selected: boolean
  /** 导出后的视频文件路径 */
  filePath?: string
}

/** 精华版片段 */
export interface SummarySegment {
  id: string
  startTime: number
  endTime: number
  duration: number
  reason: string
  locked: boolean
  /** 导出后的视频文件路径 */
  filePath?: string
}

/** 字幕条目 */
export interface SubtitleEntry {
  id: string
  index: number
  startTime: number
  endTime: number
  text: string
  translatedText?: string
}

/** 任务进度 */
export interface TaskProgress {
  stage: ProcessingStage
  stageIndex: number
  totalStages: number
  stageProgress: number // 0-100
  message: string
  elapsedMs: number
}

/** AI 分析日志条目 */
export interface AILogEntry {
  id: string
  content: string
  timestamp: number
  stageIndex: number
  isAgentStep?: boolean
  agentStep?: number
  agentStepTitle?: string
  isError?: boolean
  isToolCall?: boolean
  toolName?: string
  toolStatus?: 'start' | 'end' | 'error'
  toolDetail?: string
}

/** 任务结果 */
export interface TaskResult {
  clips: ClipCandidate[]
  summary: SummarySegment[]
  subtitles: SubtitleEntry[]
  transcript: string
}

/** 完整任务 */
export interface Task {
  id: string
  videoMeta: VideoMeta
  config: TaskConfig
  status: TaskStatus
  progress: TaskProgress
  result?: TaskResult
  /** AI 分析日志 */
  aiLogs?: AILogEntry[]
  /** 转写产物文件路径 */
  transcriptPaths?: { txt: string; json: string }
  createdAt: number
  updatedAt: number
  outputDir?: string
}

/** IPC 通道名 */
export const IPC_CHANNELS = {
  // 任务管理
  TASK_CREATE: 'task:create',
  TASK_START: 'task:start',
  TASK_CANCEL: 'task:cancel',
  TASK_GET: 'task:get',
  TASK_LIST: 'task:list',
  TASK_EXPORT: 'task:export',
  TASK_EXPORT_CLIPS: 'task:export-clips',
  TASK_TRIM_EXPORT: 'task:trim-export',

  // 进度事件
  TASK_PROGRESS: 'task:progress',
  TASK_COMPLETE: 'task:complete',
  TASK_ERROR: 'task:error',
  TASK_LOG: 'task:log',

  // 文件操作
  FILE_SELECT_VIDEO: 'file:select-video',
  FILE_SELECT_OUTPUT_DIR: 'file:select-output-dir',
  FILE_GET_VIDEO_META: 'file:get-video-meta',
  FILE_OPEN: 'file:open',
  FILE_SHOW_IN_FOLDER: 'file:show-in-folder',
  FILE_READ_TEXT: 'file:read-text',
  FILE_SCAN_OUTPUT: 'file:scan-output',
  FILE_DELETE: 'file:delete',

  // 设置
  SETTINGS_GET: 'settings:get',
  SETTINGS_SET: 'settings:set',

  // API 测试
  API_TEST: 'api:test',

  // 视频下载
  DOWNLOAD_START: 'download:start',
  DOWNLOAD_GET_INFO: 'download:get-info',
  DOWNLOAD_PROGRESS: 'download:progress',
  DOWNLOAD_COMPLETE: 'download:complete',
  DOWNLOAD_ERROR: 'download:error',

  // Whisper 模型管理
  WHISPER_MODEL_LIST: 'whisper:model-list',
  WHISPER_MODEL_DOWNLOAD: 'whisper:model-download',
  WHISPER_MODEL_DOWNLOAD_PROGRESS: 'whisper:model-download-progress',

  // AI Chat 对话
  AI_CHAT_SEND: 'ai-chat:send',
  AI_CHAT_STREAM: 'ai-chat:stream',
  AI_CHAT_STREAM_END: 'ai-chat:stream-end',
  AI_CHAT_STREAM_ERROR: 'ai-chat:stream-error'
} as const
