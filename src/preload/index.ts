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

  // 进度监听
  onTaskProgress: (callback: (taskId: string, progress: TaskProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, taskId: string, progress: TaskProgress) =>
      callback(taskId, progress)
    ipcRenderer.on(IPC_CHANNELS.TASK_PROGRESS, handler)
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

  // 设置同步到主进程
  syncSettings: (settings: any) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SET, settings)
}

contextBridge.exposeInMainWorld('electronAPI', api)

// 类型声明
export type ElectronAPI = typeof api
