import { useEffect, useRef, useCallback } from 'react'
import { useTaskStore } from './store/useTaskStore'
import { useProjectStore } from './store/useProjectStore'
import { useSettingsStore } from './store/useSettingsStore'
import { AppShell } from './layouts/AppShell'
import { ImportPage } from './pages/ImportPage'
import { ProcessingPage } from './pages/ProcessingPage'
import { ResultsPage } from './pages/ResultsPage'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

export default function App() {
  const { currentPage, currentTask, updateProgress } = useTaskStore()
  const { addChildToVideo, projectFiles } = useProjectStore()
  const { settings } = useSettingsStore()

  // 应用启动时，立即将 localStorage 中的设置同步到主进程
  // 这样即使用户不再次打开设置，主进程也能拿到已保存的 API Key
  useEffect(() => {
    if (electronAPI?.syncSettings && settings?.llm?.apiKey) {
      console.log('[App] Auto-syncing settings to main process on startup:', {
        hasApiKey: !!settings.llm.apiKey,
        apiKeyLength: settings.llm.apiKey.length,
        model: settings.llm.model
      })
      electronAPI.syncSettings(settings)
    }
  }, []) // 仅在 mount 时执行一次

  // 防止重复同步结果
  const syncedTaskIdRef = useRef<string | null>(null)

  /** 将分析结果同步到项目文件树 */
  const syncResultsToProject = useCallback((task: any) => {
    if (!task?.result || !task?.videoMeta) return

    // 防止重复同步同一个 task
    if (syncedTaskIdRef.current === task.id) return
    syncedTaskIdRef.current = task.id

    // 找到对应的视频节点
    const videoNode = projectFiles.find(
      (f) => f.path === task.videoMeta.filePath
    )
    if (!videoNode) return

    // 同步切片
    if (task.result.clips) {
      task.result.clips.forEach((clip: any) => {
        addChildToVideo(videoNode.id, {
          id: `clip-${clip.id}`,
          name: clip.title,
          type: 'clip',
          path: '',
          duration: clip.duration,
          status: 'done',
          createdAt: Date.now()
        })
      })
    }

    // 同步精华版
    if (task.result.summary && task.result.summary.length > 0) {
      const totalDuration = task.result.summary.reduce(
        (sum: number, s: any) => sum + s.duration,
        0
      )
      addChildToVideo(videoNode.id, {
        id: `summary-${Date.now()}`,
        name: `精华版 (${Math.round(totalDuration / 60)}分钟)`,
        type: 'summary',
        path: '',
        duration: totalDuration,
        status: 'done',
        createdAt: Date.now()
      })
    }

    // 同步字幕
    if (task.result.subtitles && task.result.subtitles.length > 0) {
      addChildToVideo(videoNode.id, {
        id: `subtitle-${Date.now()}`,
        name: '字幕文件',
        type: 'subtitle',
        path: '',
        status: 'done',
        createdAt: Date.now()
      })
    }
  }, [projectFiles, addChildToVideo])

  // 监听 Electron 任务进度 — 仅更新进度状态，不自动跳转
  // 跳转逻辑由 ProcessingPage 统一控制，避免重复跳转
  useEffect(() => {
    if (typeof window.electronAPI === 'undefined') return

    const cleanup = window.electronAPI.onTaskProgress((_taskId, progress) => {
      updateProgress(progress)
    })

    return cleanup
  }, [currentTask?.id])

  // 非 Electron 环境下：当任务状态变为 review 且有 result 时，同步到文件树
  useEffect(() => {
    if (
      currentTask?.status === 'review' &&
      currentTask?.result &&
      currentTask?.videoMeta
    ) {
      syncResultsToProject(currentTask)
    }
  }, [currentTask?.status, currentTask?.result])

  const renderPage = () => {
    switch (currentPage) {
      case 'import':
        return <ImportPage />
      case 'processing':
        return <ProcessingPage />
      case 'results':
        return <ResultsPage />
      default:
        return <ImportPage />
    }
  }

  return <AppShell>{renderPage()}</AppShell>
}
