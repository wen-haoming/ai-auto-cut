import { useEffect } from 'react'
import { useTaskStore } from './store/useTaskStore'
import { useSettingsStore } from './store/useSettingsStore'
import { useProjectStore } from './store/useProjectStore'
import { AppShell } from './layouts/AppShell'
import { ImportPage } from './pages/ImportPage'
import { ProcessingPage } from './pages/ProcessingPage'
import { ResultsPage } from './pages/ResultsPage'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

export default function App() {
  const { currentPage, currentTask, updateProgress } = useTaskStore()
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

  // 应用启动时，清理可能存在的重复视频节点（历史数据修复）
  useEffect(() => {
    const seen = new Map<string, boolean>()
    let hasDup = false
    for (const f of projectFiles) {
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
      console.log('[App] Detected duplicate video nodes, deduplicating...')
      const deduped: typeof projectFiles = []
      const seenNames = new Set<string>()
      for (const f of projectFiles) {
        if (f.type === 'video') {
          const baseName = f.name.replace(/\.[^.]+$/, '')
          if (seenNames.has(baseName)) {
            // 合并 children 到第一个出现的节点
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
            continue // 跳过重复节点
          }
          seenNames.add(baseName)
        }
        deduped.push(f)
      }
      setProjectFiles(deduped)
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
          }

          // 检查该 video 下是否已有 folderPath 对应的 folder 节点
          const folderId = `folder-disk-${dateStr}-${videoName}`
          const existingFolder = videoNode.children?.find(
            (c: any) => c.path === folderPath || c.id === folderId
          )
          if (existingFolder) continue // 已存在，跳过

          // 构建 folder 子节点
          const folderChildren: any[] = []

          // 添加 clips
          for (const clip of clips) {
            // 从文件名提取标题：如 "01_巴菲特收购汽车经销商集团.mp4"
            const title = clip.name
              .replace(/^\d+_/, '')
              .replace(/\.mp4$/, '')
            folderChildren.push({
              id: `disk-clip-${dateStr}-${videoName}-${clip.name}`,
              name: title || clip.name,
              type: 'clip',
              path: clip.path,
              status: 'done',
              createdAt: Date.now()
            })
          }

          // 添加 summaries
          if (summaries.length > 0) {
            folderChildren.push({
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
            folderChildren.push({
              id: `disk-transcript-${dateStr}-${videoName}`,
              name: '转写文本',
              type: 'subtitle',
              path: transcriptPath,
              status: 'done',
              createdAt: Date.now()
            })
          }

          // 格式化时间显示
          const timeStr = dateStr // 如 "2026-03-12"

          addChildToVideo(videoNode.id, {
            id: folderId,
            name: timeStr,
            type: 'folder',
            path: folderPath,
            children: folderChildren,
            status: 'done',
            createdAt: Date.now()
          })
        }
      } catch (err) {
        console.error('[App] Failed to scan disk history:', err)
      }
    }

    syncDiskHistory()
  }, []) // 仅在 mount 时执行一次

  // 目录树构建已由 ProcessingPage.finishWithTask 统一处理（含 folder 嵌套），此处不再需要

  // 监听 Electron 任务进度 — 仅更新进度状态，不自动跳转
  // 跳转逻辑由 ProcessingPage 统一控制，避免重复跳转
  useEffect(() => {
    if (typeof window.electronAPI === 'undefined') return

    console.log('[App] Registering global onTaskProgress listener, currentTask:', currentTask?.id)
    const cleanup = window.electronAPI.onTaskProgress((_taskId: string, progress: any) => {
      console.log('[App] >>> onTaskProgress received:', _taskId, progress?.stage, progress?.stageIndex, progress?.stageProgress)
      updateProgress(progress)
    })

    return cleanup
  }, [currentTask?.id])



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
