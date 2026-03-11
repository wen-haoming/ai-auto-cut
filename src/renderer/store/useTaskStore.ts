import { create } from 'zustand'
import type { Task, TaskConfig, TaskProgress, VideoMeta } from '@shared/types/task'

export type AppPage = 'import' | 'processing' | 'results'

interface TaskStore {
  // 当前页面
  currentPage: AppPage
  setCurrentPage: (page: AppPage) => void

  // 当前任务
  currentTask: Task | null
  setCurrentTask: (task: Task | null) => void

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

  // 重置
  reset: () => void
}

const defaultConfig: TaskConfig = {
  modes: ['clip', 'summary', 'subtitle_cn'],
  targetDuration: 600, // 默认10分钟
  subtitleMode: 'cn',
  exportFormats: ['video', 'srt']
}

export const useTaskStore = create<TaskStore>((set) => ({
  currentPage: 'import',
  setCurrentPage: (page) => set({ currentPage: page }),

  currentTask: null,
  setCurrentTask: (task) => set({ currentTask: task }),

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
      return {
        currentTask: {
          ...state.currentTask,
          ...partial,
          updatedAt: Date.now()
        }
      }
    }),

  reset: () =>
    set({
      currentPage: 'import',
      currentTask: null,
      videoMeta: null,
      videoPath: null,
      taskConfig: { ...defaultConfig }
    })
}))
