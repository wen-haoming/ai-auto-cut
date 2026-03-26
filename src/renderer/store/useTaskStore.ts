import { create } from 'zustand'
import type { Task, TaskConfig, TaskProgress, VideoMeta, ClipCandidate } from '@shared/types/task'

export type AppPage = 'home' | 'import' | 'processing' | 'results'

const TASK_STORAGE_KEY = 'ai-cut-tasks'
const TABS_STORAGE_KEY = 'ai-cut-tabs'

/** Tab 数据结构 */
export interface TaskTab {
  id: string            // tab 唯一 ID
  label: string         // 显示名称
  page: AppPage         // 该 tab 当前停留的页面
  taskId: string | null // 关联的任务 ID（null 代表空白导入 tab）
  /** 该 tab 选中的视频路径 */
  videoPath: string | null
}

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

/** 从 localStorage 加载 Tabs 数据 */
function loadTabs(): { tabs: TaskTab[]; activeTabId: string } {
  try {
    const raw = localStorage.getItem(TABS_STORAGE_KEY)
    if (raw) {
      const data = JSON.parse(raw)
      if (data.tabs?.length > 0) {
        return { tabs: data.tabs, activeTabId: data.activeTabId || data.tabs[0].id }
      }
    }
  } catch {
    // ignore
  }
  const defaultTab: TaskTab = { id: 'new-home', label: '首页', page: 'home', taskId: null, videoPath: null }
  return { tabs: [defaultTab], activeTabId: 'new-import' }
}

/** 保存 Tabs 数据 */
function saveTabs(tabs: TaskTab[], activeTabId: string) {
  try {
    localStorage.setItem(TABS_STORAGE_KEY, JSON.stringify({ tabs, activeTabId }))
  } catch {
    // ignore
  }
}

const storedTabs = loadTabs()
const storedTaskHistory = loadTaskHistory()

/**
 * 应用启动时恢复 tab 状态：
 * 1. processing tab 无法在重启后继续（后台任务已丢失），需降级
 * 2. 从 taskHistory 恢复活动 tab 关联的 currentTask/videoMeta/videoPath
 */
function initTabState(tabs: TaskTab[], activeTabId: string, taskHistory: Task[]) {
  // 修复 processing tab：重启后运行中的任务已丢失
  const taskIdsToRemove: string[] = []
  const fixedTabs = tabs.map((tab) => {
    if (tab.page === 'processing' && tab.taskId) {
      // 如果任务在历史中且已完成，降级到 results
      const hist = taskHistory.find((t) => t.id === tab.taskId)
      if (hist && (hist.status === 'review' || hist.status === 'exported')) {
        return { ...tab, page: 'results' as AppPage }
      }
      // 否则降级到 home（运行中任务重启后已丢失），同时清除关联的 taskId
      if (tab.taskId) taskIdsToRemove.push(tab.taskId)
      return { ...tab, page: 'home' as AppPage, taskId: null }
    }
    return tab
  })

  // 清除未完成任务的历史记录
  let cleanedHistory = taskHistory
  if (taskIdsToRemove.length > 0) {
    cleanedHistory = taskHistory.filter((t) => !taskIdsToRemove.includes(t.id))
    saveTaskHistory(cleanedHistory)
  }

  // 恢复活动 tab 的任务数据
  const activeTab = fixedTabs.find((t) => t.id === activeTabId) || fixedTabs[0]
  const task = activeTab?.taskId
    ? cleanedHistory.find((t) => t.id === activeTab.taskId) || null
    : null

  // 如果 fixedTabs 有变化，同步到 localStorage
  if (JSON.stringify(fixedTabs) !== JSON.stringify(tabs)) {
    saveTabs(fixedTabs, activeTabId)
  }

  return {
    tabs: fixedTabs,
    activeTabId,
    currentPage: activeTab?.page || 'home',
    currentTask: task,
    videoMeta: task?.videoMeta || null,
    videoPath: activeTab?.videoPath || task?.videoMeta?.filePath || null,
    taskHistory: cleanedHistory
  }
}

const initState = initTabState(storedTabs.tabs, storedTabs.activeTabId, storedTaskHistory)

interface TaskStore {
  // ---- Tab 系统 ----
  openTabs: TaskTab[]
  activeTabId: string
  switchTab: (tabId: string) => void
  closeTab: (tabId: string) => void
  openTab: (tab: TaskTab) => void
  updateActiveTab: (partial: Partial<TaskTab>) => void
  /** 更新指定 tab 的字段（不限于活动 tab） */
  updateTab: (tabId: string, partial: Partial<TaskTab>) => void

  // ---- 后台运行任务 Map ----
  /** key = taskId, value = Task — 后台运行中的任务，不受 Tab 切换影响 */
  runningTasks: Map<string, Task>
  /** 添加/更新一个后台运行任务 */
  setRunningTask: (task: Task) => void
  /** 移除一个后台任务（完成/取消时） */
  removeRunningTask: (taskId: string) => void
  /** 按 taskId 更新后台任务的进度 */
  updateRunningTaskProgress: (taskId: string, progress: TaskProgress) => void
  /** 按 taskId 更新后台任务的字段 */
  updateRunningTask: (taskId: string, partial: Partial<Task>) => void

  // 当前页面（当前活动 Tab 的页面）
  currentPage: AppPage
  setCurrentPage: (page: AppPage) => void

  // 当前任务（当前活动 Tab 关联的任务）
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

  // 更新进度（当前活动 tab 的 currentTask）
  updateProgress: (progress: TaskProgress) => void

  // 更新任务（当前活动 tab 的 currentTask）
  updateTask: (task: Partial<Task>) => void

  // 预览时间
  previewTime: number
  setPreviewTime: (time: number) => void

  // 切片播放范围
  previewClipRange: { start: number; end: number; _ts: number } | null
  setPreviewClipRange: (range: { start: number; end: number } | null) => void

  // ---- Timeline 编辑状态 ----
  /** 当前选中/高亮的切片 ID */
  activeClipId: string | null
  setActiveClipId: (id: string | null) => void

  /** 轨道编辑器游标时间（秒） */
  editorCursorTime: number
  setEditorCursorTime: (time: number) => void

  /** 编辑器中的切片数据（从 currentTask.result.clips 初始化，独立管理编辑状态） */
  editorClips: ClipCandidate[]
  setEditorClips: (clips: ClipCandidate[]) => void

  /** 更新单个切片的时间范围 */
  updateClipTimeRange: (clipId: string, startTime: number, endTime: number) => void

  /** 切换切片选中状态 */
  toggleClipSelection: (clipId: string) => void

  // 重置
  reset: () => void
}

const defaultConfig: TaskConfig = {
  modes: ['clip'],
  targetDuration: 600,
  subtitleMode: 'cn',
  exportFormats: ['video', 'srt'],
  clipGranularity: 'medium'
}

/** 从 Tab 和任务历史中恢复 currentTask */
function resolveTaskForTab(
  tab: TaskTab | undefined,
  taskHistory: Task[],
  runningTasks: Map<string, Task>
): Task | null {
  if (!tab?.taskId) return null
  // 优先从 runningTasks（实时数据）中获取
  const running = runningTasks.get(tab.taskId)
  if (running) return running
  // 否则从历史中获取
  return taskHistory.find((t) => t.id === tab.taskId) || null
}

export const useTaskStore = create<TaskStore>((set, get) => ({
  // ---- Tab 系统 ----
  openTabs: initState.tabs,
  activeTabId: initState.activeTabId,

  switchTab: (tabId) => {
    const state = get()
    const tab = state.openTabs.find((t) => t.id === tabId)
    if (!tab || tabId === state.activeTabId) return

    // 保存当前 tab 的页面状态和视频路径
    const updatedTabs = state.openTabs.map((t) =>
      t.id === state.activeTabId
        ? { ...t, page: state.currentPage, videoPath: state.videoPath }
        : t
    )

    // 如果当前活动 tab 有 currentTask 且处于 processing/running 状态，
    // 确保它在 runningTasks 中，这样切换回来时能恢复
    const newRunning = new Map(state.runningTasks)
    let newHistory = state.taskHistory
    if (state.currentTask) {
      const ct = state.currentTask
      if (ct.status === 'running' || ct.status === 'queued') {
        if (!newRunning.has(ct.id)) {
          newRunning.set(ct.id, ct)
        }
      }
      // 对于已完成（review/exported）的任务，确保在 taskHistory 中
      if (ct.status === 'review' || ct.status === 'exported') {
        const inHistory = newHistory.some((t) => t.id === ct.id)
        if (!inHistory) {
          newHistory = [ct, ...newHistory]
          saveTaskHistory(newHistory)
        }
      }
    }

    // 恢复目标 tab 的任务状态
    const task = resolveTaskForTab(tab, newHistory, newRunning)

    saveTabs(updatedTabs, tabId)
    set({
      openTabs: updatedTabs,
      activeTabId: tabId,
      currentPage: tab.page,
      currentTask: task,
      videoMeta: task?.videoMeta || null,
      videoPath: tab.videoPath || task?.videoMeta?.filePath || null,
      runningTasks: newRunning,
      taskHistory: newHistory
    })
  },

  closeTab: (tabId) => {
    const state = get()
    const tabIndex = state.openTabs.findIndex((t) => t.id === tabId)
    if (tabIndex === -1) return

    const closingTab = state.openTabs[tabIndex]
    const newTabs = state.openTabs.filter((t) => t.id !== tabId)

    if (newTabs.length === 0) {
      const freshTab: TaskTab = {
        id: `new-import-${Date.now()}`,
        label: '导入',
        page: 'import',
        taskId: null,
        videoPath: null
      }
      newTabs.push(freshTab)
    }

    let newActiveId = state.activeTabId
    if (tabId === state.activeTabId) {
      const nextIndex = Math.min(tabIndex, newTabs.length - 1)
      newActiveId = newTabs[nextIndex].id
    }

    // 如果关闭的 tab 有正在运行的任务，从 runningTasks 中也移除
    const newRunning = new Map(state.runningTasks)
    if (closingTab.taskId && newRunning.has(closingTab.taskId)) {
      newRunning.delete(closingTab.taskId)
    }

    const activeTab = newTabs.find((t) => t.id === newActiveId)!
    const task = resolveTaskForTab(activeTab, state.taskHistory, newRunning)

    saveTabs(newTabs, newActiveId)
    set({
      openTabs: newTabs,
      activeTabId: newActiveId,
      currentPage: activeTab.page,
      currentTask: task,
      videoMeta: task?.videoMeta || null,
      videoPath: activeTab.videoPath || task?.videoMeta?.filePath || null,
      runningTasks: newRunning
    })
  },

  openTab: (tab) => {
    const state = get()

    // 如果已有同任务的 tab，直接激活
    if (tab.taskId) {
      const existing = state.openTabs.find((t) => t.taskId === tab.taskId)
      if (existing) {
        get().switchTab(existing.id)
        return
      }
    }

    // 保存当前 tab 的页面状态
    const updatedTabs = state.openTabs.map((t) =>
      t.id === state.activeTabId
        ? { ...t, page: state.currentPage, videoPath: state.videoPath }
        : t
    )

    const newTabs = [...updatedTabs, tab]
    saveTabs(newTabs, tab.id)

    const task = resolveTaskForTab(tab, state.taskHistory, state.runningTasks)

    set({
      openTabs: newTabs,
      activeTabId: tab.id,
      currentPage: tab.page,
      currentTask: task,
      videoMeta: task?.videoMeta || null,
      videoPath: tab.videoPath || task?.videoMeta?.filePath || null
    })
  },

  updateActiveTab: (partial) =>
    set((state) => {
      const newTabs = state.openTabs.map((t) =>
        t.id === state.activeTabId ? { ...t, ...partial } : t
      )
      saveTabs(newTabs, state.activeTabId)
      return { openTabs: newTabs }
    }),

  updateTab: (tabId, partial) =>
    set((state) => {
      const newTabs = state.openTabs.map((t) =>
        t.id === tabId ? { ...t, ...partial } : t
      )
      saveTabs(newTabs, state.activeTabId)
      return { openTabs: newTabs }
    }),

  // ---- 后台运行任务 Map ----
  runningTasks: new Map(),

  setRunningTask: (task) =>
    set((state) => {
      const newMap = new Map(state.runningTasks)
      newMap.set(task.id, task)
      return { runningTasks: newMap }
    }),

  removeRunningTask: (taskId) =>
    set((state) => {
      const newMap = new Map(state.runningTasks)
      newMap.delete(taskId)
      return { runningTasks: newMap }
    }),

  updateRunningTaskProgress: (taskId, progress) =>
    set((state) => {
      const existing = state.runningTasks.get(taskId)
      if (!existing) return state

      const updated = { ...existing, progress, updatedAt: Date.now() }
      const newMap = new Map(state.runningTasks)
      newMap.set(taskId, updated)

      // 如果这个 taskId 就是当前活动 tab 的任务，同步 currentTask
      const patch: any = { runningTasks: newMap }
      if (state.currentTask?.id === taskId) {
        patch.currentTask = updated
      }
      return patch
    }),

  updateRunningTask: (taskId, partial) =>
    set((state) => {
      const existing = state.runningTasks.get(taskId)
      if (!existing) return state

      const updated = { ...existing, ...partial, updatedAt: Date.now() }
      const newMap = new Map(state.runningTasks)
      newMap.set(taskId, updated)

      const patch: any = { runningTasks: newMap }
      if (state.currentTask?.id === taskId) {
        patch.currentTask = updated
      }

      // 任务完成时，同步到历史 & 更新 tab 的 page
      if (partial.status === 'review' || partial.status === 'exported') {
        const newHistory = state.taskHistory.some((t) => t.id === updated.id)
          ? state.taskHistory.map((t) => (t.id === updated.id ? updated : t))
          : [updated, ...state.taskHistory]
        saveTaskHistory(newHistory)
        patch.taskHistory = newHistory

        // 找到对应的 tab，更新 page 为 results
        const newTabs = state.openTabs.map((t) =>
          t.taskId === taskId ? { ...t, page: 'results' as AppPage } : t
        )
        saveTabs(newTabs, state.activeTabId)
        patch.openTabs = newTabs

        // 如果是当前活动 tab 的任务，也更新 currentPage
        const activeTab = state.openTabs.find((t) => t.id === state.activeTabId)
        if (activeTab?.taskId === taskId) {
          patch.currentPage = 'results'
        }

        // 从 runningTasks 中移除（任务已完成）
        newMap.delete(taskId)
      }

      return patch
    }),

  // ---- 页面状态 ----
  currentPage: initState.currentPage,
  setCurrentPage: (page) =>
    set((state) => {
      const newTabs = state.openTabs.map((t) =>
        t.id === state.activeTabId ? { ...t, page } : t
      )
      saveTabs(newTabs, state.activeTabId)
      return { currentPage: page, openTabs: newTabs }
    }),

  currentTask: initState.currentTask,
  setCurrentTask: (task) =>
    set((state) => {
      if (task) {
        const newTabs = state.openTabs.map((t) =>
          t.id === state.activeTabId
            ? { ...t, taskId: task.id, label: task.videoMeta?.fileName || t.label }
            : t
        )
        saveTabs(newTabs, state.activeTabId)
        return {
          currentTask: task,
          openTabs: newTabs,
          videoMeta: task.videoMeta || null,
          videoPath: task.videoMeta?.filePath || state.videoPath
        }
      }
      return { currentTask: task }
    }),

  // 历史任务
  taskHistory: initState.taskHistory || storedTaskHistory,
  addTaskToHistory: (task) =>
    set((s) => {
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

  videoMeta: initState.videoMeta,
  setVideoMeta: (meta) => set({ videoMeta: meta }),

  videoPath: initState.videoPath,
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

  // ---- Timeline 编辑状态 ----
  activeClipId: null,
  setActiveClipId: (id) => set({ activeClipId: id }),

  editorCursorTime: 0,
  setEditorCursorTime: (time) => set({ editorCursorTime: time }),

  editorClips: [],
  setEditorClips: (clips) => set({ editorClips: clips }),

  updateClipTimeRange: (clipId, startTime, endTime) =>
    set((state) => ({
      editorClips: state.editorClips.map((c) =>
        c.id === clipId
          ? { ...c, startTime, endTime, duration: endTime - startTime }
          : c
      )
    })),

  toggleClipSelection: (clipId) =>
    set((state) => ({
      editorClips: state.editorClips.map((c) =>
        c.id === clipId ? { ...c, selected: !c.selected } : c
      )
    })),

  reset: () =>
    set({
      currentPage: 'home',
      currentTask: null,
      videoMeta: null,
      videoPath: null,
      taskConfig: { ...defaultConfig },
      activeClipId: null,
      editorCursorTime: 0,
      editorClips: []
    })
}))
