import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type TaskConfig, type TaskProgress } from '@shared/types/task'

/** 暴露给 renderer 的安全 API */
const api = {
  // 任务管理
  createTask: (videoPath: string, config: TaskConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.TASK_CREATE, videoPath, config),

  startTask: (taskId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TASK_START, taskId),

  cancelTask: (taskId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TASK_CANCEL, taskId),

  getTask: (taskId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TASK_GET, taskId),

  listTasks: () =>
    ipcRenderer.invoke(IPC_CHANNELS.TASK_LIST),

  exportTask: (taskId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TASK_EXPORT, taskId),

  exportClips: (taskId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TASK_EXPORT_CLIPS, taskId),

  // 裁切导出单个视频片段
  trimExport: (videoPath: string, startTime: number, endTime: number, outputFileName?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TASK_TRIM_EXPORT, videoPath, startTime, endTime, outputFileName),

  // 进度监听
  onTaskProgress: (callback: (taskId: string, progress: TaskProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, taskId: string, progress: TaskProgress) => {
      console.log('[preload] onTaskProgress handler called:', taskId, progress?.stage, progress?.stageIndex)
      callback(taskId, progress)
    }
    ipcRenderer.on(IPC_CHANNELS.TASK_PROGRESS, handler)
    console.log('[preload] Registered onTaskProgress listener on channel:', IPC_CHANNELS.TASK_PROGRESS)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.TASK_PROGRESS, handler)
  },

  // 任务完成监听
  onTaskComplete: (callback: (taskId: string, task: any) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, taskId: string, task: any) =>
      callback(taskId, task)
    ipcRenderer.on(IPC_CHANNELS.TASK_COMPLETE, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.TASK_COMPLETE, handler)
  },

  // 任务错误监听
  onTaskError: (callback: (taskId: string, errorMsg: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, taskId: string, errorMsg: string) =>
      callback(taskId, errorMsg)
    ipcRenderer.on(IPC_CHANNELS.TASK_ERROR, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.TASK_ERROR, handler)
  },

  // AI 日志监听
  onTaskLog: (callback: (taskId: string, message: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, taskId: string, message: string) =>
      callback(taskId, message)
    ipcRenderer.on(IPC_CHANNELS.TASK_LOG, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.TASK_LOG, handler)
  },

  // AI 流式输出监听
  onTaskLogStream: (callback: (taskId: string, chunk: string, fullText: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, taskId: string, chunk: string, fullText: string) =>
      callback(taskId, chunk, fullText)
    ipcRenderer.on(IPC_CHANNELS.TASK_LOG + ':stream', handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.TASK_LOG + ':stream', handler)
  },

  // 文件操作
  selectVideo: () =>
    ipcRenderer.invoke(IPC_CHANNELS.FILE_SELECT_VIDEO),

  selectOutputDir: () =>
    ipcRenderer.invoke(IPC_CHANNELS.FILE_SELECT_OUTPUT_DIR),

  getVideoMeta: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.FILE_GET_VIDEO_META, filePath),

  // 打开文件（用系统默认程序）
  openFile: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.FILE_OPEN, filePath),

  // 在 Finder 中显示文件
  showInFolder: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.FILE_SHOW_IN_FOLDER, filePath),

  // 读取文本文件内容
  readTextFile: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.FILE_READ_TEXT, filePath),

  // 扫描输出目录，获取磁盘上已有的历史记录
  scanOutputDir: () =>
    ipcRenderer.invoke(IPC_CHANNELS.FILE_SCAN_OUTPUT),

  // 删除文件或文件夹（默认移到废纸篓）
  deleteFile: (targetPath: string, useTrash: boolean = true) =>
    ipcRenderer.invoke(IPC_CHANNELS.FILE_DELETE, targetPath, useTrash),

  // 设置同步到主进程
  syncSettings: (settings: any) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SET, settings),

  // API 连接测试
  testApiConnection: (apiKey: string, model: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.API_TEST, apiKey, model),

  // 视频下载（yt-dlp）
  downloadGetInfo: (url: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_GET_INFO, url),

  downloadStart: (url: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_START, url),

  onDownloadProgress: (callback: (pct: number, msg: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, pct: number, msg: string) =>
      callback(pct, msg)
    ipcRenderer.on(IPC_CHANNELS.DOWNLOAD_PROGRESS, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.DOWNLOAD_PROGRESS, handler)
  },

  onDownloadComplete: (callback: (result: any) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, result: any) =>
      callback(result)
    ipcRenderer.on(IPC_CHANNELS.DOWNLOAD_COMPLETE, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.DOWNLOAD_COMPLETE, handler)
  },

  onDownloadError: (callback: (errorMsg: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, errorMsg: string) =>
      callback(errorMsg)
    ipcRenderer.on(IPC_CHANNELS.DOWNLOAD_ERROR, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.DOWNLOAD_ERROR, handler)
  },

  // 轮询任务状态（作为 ipcRenderer.on 的备用方案）
  pollTaskProgress: (taskId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TASK_GET, taskId),

  // Whisper 模型管理
  whisperModelList: () =>
    ipcRenderer.invoke(IPC_CHANNELS.WHISPER_MODEL_LIST),

  whisperModelDownload: (modelId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WHISPER_MODEL_DOWNLOAD, modelId),

  onWhisperModelDownloadProgress: (callback: (modelId: string, pct: number, msg: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, modelId: string, pct: number, msg: string) =>
      callback(modelId, pct, msg)
    ipcRenderer.on(IPC_CHANNELS.WHISPER_MODEL_DOWNLOAD_PROGRESS, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WHISPER_MODEL_DOWNLOAD_PROGRESS, handler)
  },

  // AI Chat 对话
  aiChatSend: (chatId: string, userMessage: string, context: any) =>
    ipcRenderer.invoke(IPC_CHANNELS.AI_CHAT_SEND, chatId, userMessage, context),

  onAIChatStream: (callback: (chatId: string, chunk: string, fullText: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, chatId: string, chunk: string, fullText: string) =>
      callback(chatId, chunk, fullText)
    ipcRenderer.on(IPC_CHANNELS.AI_CHAT_STREAM, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AI_CHAT_STREAM, handler)
  },

  onAIChatStreamEnd: (callback: (chatId: string, fullText: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, chatId: string, fullText: string) =>
      callback(chatId, fullText)
    ipcRenderer.on(IPC_CHANNELS.AI_CHAT_STREAM_END, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AI_CHAT_STREAM_END, handler)
  },

  onAIChatStreamError: (callback: (chatId: string, error: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, chatId: string, error: string) =>
      callback(chatId, error)
    ipcRenderer.on(IPC_CHANNELS.AI_CHAT_STREAM_ERROR, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AI_CHAT_STREAM_ERROR, handler)
  }
}

// 全局调试：直接在 preload 层监听 task:progress
ipcRenderer.on('task:progress', (_evt, taskId, progress) => {
  console.log('[preload:GLOBAL] task:progress received:', taskId, progress?.stage, progress?.stageIndex, progress?.stageProgress)
  // 只在第一次触发时弹窗确认
  if (progress?.stageIndex === 0 && progress?.stageProgress === 0) {
    console.warn('🔴🔴🔴 PRELOAD RECEIVED FIRST PROGRESS EVENT! taskId=' + taskId)
  }
})

contextBridge.exposeInMainWorld('electronAPI', api)

// 类型声明
export type ElectronAPI = typeof api
