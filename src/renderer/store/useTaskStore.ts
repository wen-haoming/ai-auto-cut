import { create } from 'zustand'
import type { Task, TaskConfig, TaskProgress, VideoMeta } from '@shared/types/task'

export type AppPage = 'import' | 'processing' | 'results'

const TASK_STORAGE_KEY = 'ai-cut-tasks'

/** 从 localStorage 加载历史任务 */
function loadTaskHistory(): Task[] {
  try {
    const raw = localStorage.getItem(TASK_STORAGE_KEY)
    if (raw) {
      return JSON.parse(raw) || []
    }
  } catch {
    // ignore
  }
  return []
}

/** 保存任务列表到 localStorage */
function saveTaskHistory(tasks: Task[]) {
  try {
    localStorage.setItem(TASK_STORAGE_KEY, JSON.stringify(tasks))
  } catch {
    // ignore
  }
}

interface TaskStore {
  // 当前页面
  currentPage: AppPage
  setCurrentPage: (page: AppPage) => void

  // 当前任务
  currentTask: Task | null
  setCurrentTask: (task: Task | null) => void

  // 历史任务列表
  taskHistory: Task[]
  addTaskToHistory: (task: Task) => void
  updateTaskInHistory: (taskId: string, partial: Partial<Task>) => void
  removeTaskFromHistory: (taskId: string) => void
  loadTaskFromHistory: (taskId: string) => Task | undefined

  // 视频元数据
  videoMeta: VideoMeta | null
  setVideoMeta: (meta: VideoMeta | null) => void

  // 选择的视频路径
  videoPath: string | null
  setVideoPath: (path: string | null) => void

  // 任务配置
  taskConfig: TaskConfig
  setTaskConfig: (config: Partial<TaskConfig>) => void

  // 更新进度
  updateProgress: (progress: TaskProgress) => void

  // 更新任务
  updateTask: (task: Partial<Task>) => void

  // 预览时间（侧边栏点击切片跳转用）
  previewTime: number
  setPreviewTime: (time: number) => void

  // 切片播放范围（点击侧边栏切片时限定播放区间, _ts 保证每次点击都能触发更新）
  previewClipRange: { start: number; end: number; _ts: number } | null
  setPreviewClipRange: (range: { start: number; end: number } | null) => void

  // 重置
  reset: () => void
}

const defaultConfig: TaskConfig = {
  modes: ['clip', 'summary', 'subtitle_cn'],
  targetDuration: 600, // 默认10分钟
  subtitleMode: 'cn',
  exportFormats: ['video', 'srt']
}

export const useTaskStore = create<TaskStore>((set, get) => ({
  currentPage: 'import',
  setCurrentPage: (page) => set({ currentPage: page }),

  currentTask: null,
  setCurrentTask: (task) => set({ currentTask: task }),

  // 历史任务
  taskHistory: loadTaskHistory(),
  addTaskToHistory: (task) =>
    set((s) => {
      // 去重
      const exists = s.taskHistory.some((t) => t.id === task.id)
      if (exists) {
        const newHistory = s.taskHistory.map((t) => (t.id === task.id ? task : t))
        saveTaskHistory(newHistory)
        return { taskHistory: newHistory }
      }
      const newHistory = [task, ...s.taskHistory]
      saveTaskHistory(newHistory)
      return { taskHistory: newHistory }
    }),
  updateTaskInHistory: (taskId, partial) =>
    set((s) => {
      const newHistory = s.taskHistory.map((t) =>
        t.id === taskId ? { ...t, ...partial, updatedAt: Date.now() } : t
      )
      saveTaskHistory(newHistory)
      return { taskHistory: newHistory }
    }),
  removeTaskFromHistory: (taskId) =>
    set((s) => {
      const newHistory = s.taskHistory.filter((t) => t.id !== taskId)
      saveTaskHistory(newHistory)
      return { taskHistory: newHistory }
    }),
  loadTaskFromHistory: (taskId) => {
    return get().taskHistory.find((t) => t.id === taskId)
  },

  videoMeta: null,
  setVideoMeta: (meta) => set({ videoMeta: meta }),

  videoPath: null,
  setVideoPath: (path) => set({ videoPath: path }),

  taskConfig: { ...defaultConfig },
  setTaskConfig: (config) =>
    set((state) => ({
      taskConfig: { ...state.taskConfig, ...config }
    })),

  updateProgress: (progress) =>
    set((state) => {
      if (!state.currentTask) return state
      return {
        currentTask: {
          ...state.currentTask,
          progress,
          updatedAt: Date.now()
        }
      }
    }),

  updateTask: (partial) =>
    set((state) => {
      if (!state.currentTask) return state
      const updatedTask = {
        ...state.currentTask,
        ...partial,
        updatedAt: Date.now()
      }
      // 任务完成时同步到历史
      if (partial.status === 'review' || partial.status === 'exported') {
        const newHistory = state.taskHistory.some((t) => t.id === updatedTask.id)
          ? state.taskHistory.map((t) => (t.id === updatedTask.id ? updatedTask : t))
          : [updatedTask, ...state.taskHistory]
        saveTaskHistory(newHistory)
        return { currentTask: updatedTask, taskHistory: newHistory }
      }
      return { currentTask: updatedTask }
    }),

  previewTime: 0,
  setPreviewTime: (time) => set({ previewTime: time }),

  previewClipRange: null,
  setPreviewClipRange: (range) => set({ previewClipRange: range ? { ...range, _ts: Date.now() } : null }),

  reset: () =>
    set({
      currentPage: 'import',
      currentTask: null,
      videoMeta: null,
      videoPath: null,
      taskConfig: { ...defaultConfig }
    })
}))
