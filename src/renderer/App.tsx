import { useEffect } from 'react'
import { useTaskStore } from './store/useTaskStore'
import { useSettingsStore } from './modules/ai'
import { useProjectStore } from './modules/filesystem'
import { AppShell } from './layouts/AppShell'
import { HomePage } from './pages/HomePage'
import { ImportPage } from './pages/ImportPage'
import { ResultsPage } from './pages/ResultsPage'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

export default function App() {
  const { currentPage, currentTask, updateProgress, updateRunningTaskProgress, runningTasks } = useTaskStore()
  const { settings } = useSettingsStore()
const { projectFiles, addVideo, addChildToVideo, setProjectFiles } = useProjectStore()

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

  // 应用启动时，清理历史数据：去重 + 移除旧的 folder 子节点（扁平化）
  useEffect(() => {
    let needUpdate = false
    let files = [...projectFiles]

    // 1. 清理视频节点下旧的 folder 类型子节点，将 folder 下的 clips 提升到视频下
    files = files.map((f) => {
      if (f.type !== 'video' || !f.children) return f
      const hasFolder = f.children.some((c) => c.type === 'folder')
      if (!hasFolder) return f
      needUpdate = true
      const newChildren: typeof f.children = []
      for (const child of f.children) {
        if (child.type === 'folder' && child.children) {
          // 将 folder 的子节点提升到视频下
          newChildren.push(...child.children)
        } else if (child.type !== 'folder') {
          newChildren.push(child)
        }
      }
      return { ...f, children: newChildren }
    })

    // 2. 去重视频节点
    const seen = new Map<string, boolean>()
    let hasDup = false
    for (const f of files) {
      if (f.type === 'video') {
        const baseName = f.name.replace(/\.[^.]+$/, '')
        if (seen.has(baseName)) {
          hasDup = true
          break
        }
        seen.set(baseName, true)
      }
    }
    if (hasDup) {
      needUpdate = true
      console.log('[App] Detected duplicate video nodes, deduplicating...')
      const deduped: typeof files = []
      const seenNames = new Set<string>()
      for (const f of files) {
        if (f.type === 'video') {
          const baseName = f.name.replace(/\.[^.]+$/, '')
          if (seenNames.has(baseName)) {
            const existing = deduped.find(
              (d) => d.type === 'video' && d.name.replace(/\.[^.]+$/, '') === baseName
            )
            if (existing && f.children) {
              const existingChildIds = new Set((existing.children || []).map((c) => c.id))
              for (const child of f.children) {
                if (!existingChildIds.has(child.id)) {
                  existing.children = [...(existing.children || []), child]
                }
              }
            }
            continue
          }
          seenNames.add(baseName)
        }
        deduped.push(f)
      }
      files = deduped
    }

    // 3. 清理根级别的 folder 节点（上次修改遗留的）
    const beforeLen = files.length
    files = files.filter((f) => f.type !== 'folder')
    if (files.length !== beforeLen) needUpdate = true

    // 4. 清理非容器节点（clip/summary/subtitle）的 children，这些节点不应该有子项
    files = files.map((f) => {
      if (f.type !== 'video' || !f.children) return f
      const newChildren = f.children.map((child) => {
        // clip、summary、subtitle 类型节点不应该有 children
        if (['clip', 'summary', 'subtitle'].includes(child.type) && child.children) {
          return { ...child, children: undefined }
        }
        return child
      })
      // 检查是否有变化
      if (JSON.stringify(newChildren) !== JSON.stringify(f.children)) {
        needUpdate = true
      }
      return { ...f, children: newChildren }
    })

    // 5. 子节点数量过多时（>30），折叠为汇总节点，避免侧边栏被淹没
    files = files.map((f) => {
      if (f.type !== 'video' || !f.children) return f
      const clipChildren = f.children.filter((c) => c.type === 'clip')
      if (clipChildren.length > 30) {
        needUpdate = true
        const nonClipChildren = f.children.filter((c) => c.type !== 'clip')
        const summaryNode = {
          id: `bulk-clips-${f.id}`,
          name: `切片集 (${clipChildren.length}段)`,
          type: 'clip' as const,
          path: clipChildren[0]?.path || '',
          status: 'done' as const,
          createdAt: Date.now()
        }
        return { ...f, children: [summaryNode, ...nonClipChildren] }
      }
      return f
    })

    if (needUpdate) {
      console.log('[App] Cleaned up legacy data')
      setProjectFiles(files)
    }
  }, []) // 仅 mount 时执行一次

  // 应用启动时，扫描磁盘输出目录，将已有的历史结果同步到左侧文件树
  useEffect(() => {
    if (!electronAPI?.scanOutputDir) return

    const syncDiskHistory = async () => {
      try {
        const diskResults = await electronAPI.scanOutputDir()
        if (!diskResults || diskResults.length === 0) return

        console.log('[App] Disk scan found:', diskResults.length, 'history entries')

        // 使用 Map 追踪本次同步中已处理的 video 节点，避免因闭包旧 state 导致重复创建
        const videoNodeMap = new Map<string, { id: string; children?: any[] }>()
        // 预填充已有的 projectFiles
        for (const f of projectFiles) {
          if (f.type === 'video') {
            const baseName = f.name.replace(/\.[^.]+$/, '')
            videoNodeMap.set(baseName, f)
          }
        }

        for (const entry of diskResults) {
          const { videoName, dateStr, folderPath, clips, summaries, transcriptPath } = entry

          // 从 Map 中查找（包含本次循环中刚添加的节点）
          let videoNode = videoNodeMap.get(videoName)

          // 如果没有找到 video 节点，创建一个占位的 video 节点
          if (!videoNode) {
            const videoId = `video-${videoName}-${Date.now()}`
            const newVideoNode = {
              id: videoId,
              name: videoName,
              type: 'video' as const,
              path: '', // 没有原始视频路径，留空
              createdAt: Date.now(),
              status: 'done' as const,
              children: [] as any[]
            }
            addVideo(newVideoNode)
            videoNode = newVideoNode
            videoNodeMap.set(videoName, newVideoNode)
          } else if (videoNode.children && videoNode.children.length > 0) {
            // 如果视频节点已有 children（之前已同步过或用户管理过），跳过磁盘同步
            // 避免用户手动删除节点后，重启又被磁盘扫描重新添加回来
            continue
          }

          // 直接将子节点添加到视频下，不再创建时间文件夹
          // 添加 clips（如果数量超过 30 个，只添加一个汇总节点，避免侧边栏被淹没）
          if (clips.length > 30) {
            addChildToVideo(videoNode.id, {
              id: `disk-clips-${dateStr}-${videoName}`,
              name: `切片集 (${clips.length}段)`,
              type: 'clip',
              path: folderPath,
              status: 'done',
              createdAt: Date.now()
            })
          } else {
            for (const clip of clips) {
              // 从文件名提取标题：如 "01_巴菲特收购汽车经销商集团.mp4"
              const title = clip.name
                .replace(/^\d+_/, '')
                .replace(/\.mp4$/, '')
              addChildToVideo(videoNode.id, {
                id: `disk-clip-${dateStr}-${videoName}-${clip.name}`,
                name: title || clip.name,
                type: 'clip',
                path: clip.path,
                status: 'done',
                createdAt: Date.now()
              })
            }
          }

          // 添加 summaries
          if (summaries.length > 0) {
            addChildToVideo(videoNode.id, {
              id: `disk-summary-${dateStr}-${videoName}`,
              name: `精华版 (${summaries.length}段)`,
              type: 'summary',
              path: summaries[0].path,
              status: 'done',
              createdAt: Date.now()
            })
          }

          // 添加转写文本
          if (transcriptPath) {
            addChildToVideo(videoNode.id, {
              id: `disk-transcript-${dateStr}-${videoName}`,
              name: '转写文本',
              type: 'subtitle',
              path: transcriptPath,
              status: 'done',
              createdAt: Date.now()
            })
          }
        }
      } catch (err) {
        console.error('[App] Failed to scan disk history:', err)
      }
    }

    syncDiskHistory()
  }, []) // 仅在 mount 时执行一次

  // 目录树构建已由 ProcessingPage.finishWithTask 统一处理（含 folder 嵌套），此处不再需要

  // 监听 Electron 任务进度 — 全局监听，按 taskId 分发到 runningTasks
  // 无论用户在哪个 Tab，后台任务的进度都会被持续更新
  useEffect(() => {
    if (typeof window.electronAPI === 'undefined') return

    console.log('[App] Registering global onTaskProgress listener')
    const cleanup = window.electronAPI.onTaskProgress((_taskId: string, progress: any) => {
      console.log('[App] >>> onTaskProgress received:', _taskId, progress?.stage, progress?.stageIndex, progress?.stageProgress)
      // 更新 runningTasks Map（后台任务）
      const state = useTaskStore.getState()
      if (state.runningTasks.has(_taskId)) {
        updateRunningTaskProgress(_taskId, progress)
      }
      // 同时更新 currentTask（如果是当前活动 tab 的任务）
      if (state.currentTask?.id === _taskId) {
        updateProgress(progress)
      }
    })

    return cleanup
  }, []) // 只注册一次，不随 currentTask 变化



  const renderPage = () => {
    switch (currentPage) {
      case 'home':
        return <HomePage />
      case 'import':
        return <ImportPage />
      case 'processing':
        return <ResultsPage key={currentTask?.id || 'no-task'} />
      case 'results':
        return <ResultsPage />
      default:
        return <HomePage />
    }
  }

  return <AppShell>{renderPage()}</AppShell>
}
