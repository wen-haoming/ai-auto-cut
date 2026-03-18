import { useProjectStore } from '../store/useProjectStore'
import { useTaskStore } from '../../../store/useTaskStore'
import { formatDuration, formatTime } from '@shared/utils/timecode'
import {
  Film,
  Scissors,
  Zap,
  FileText,
  ChevronRight,
  ChevronDown,
  Plus,
  MoreHorizontal,
  Trash2,
  Play,
  FolderOpen,
  Video,
  ExternalLink,
  Captions,
  Download,
  Clock,
  Link,
  X,
  Loader2
} from 'lucide-react'
import { Dropdown, Tooltip, message, Modal, Progress } from 'antd'
import type { ProjectFileNode, ProjectNodeType } from '@shared/types/settings'
import { useCallback, useRef, useState, useEffect } from 'react'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

function getNodeIcon(type: ProjectNodeType, className = 'w-3.5 h-3.5') {
  switch (type) {
    case 'video':
      return <Video className={`${className} text-brand-blue`} />
    case 'clip':
      return <Scissors className={`${className} text-functional-success`} />
    case 'summary':
      return <Zap className={`${className} text-brand-orange`} />
    case 'subtitle':
      return <Captions className={`${className} text-functional-warning`} />
    case 'folder':
      return <Clock className={`${className} text-brand-purple`} />
    default:
      return <Film className={`${className} text-text-muted`} />
  }
}

function getStatusDot(status?: string) {
  if (!status) return null
  const colorMap: Record<string, string> = {
    pending: 'bg-text-muted',
    processing: 'bg-functional-warning',
    done: 'bg-functional-success',
    error: 'bg-functional-error'
  }
  return <div className={`w-1.5 h-1.5 rounded-full ${colorMap[status] || 'bg-text-muted'}`} />
}

function FileTreeNode({ node, depth = 0, parentFolderId, parentVideoPath }: { node: ProjectFileNode; depth?: number; parentFolderId?: string; parentVideoPath?: string }) {
  const { selectedNodeId, setSelectedNodeId, expandedIds, toggleExpanded, removeNode } =
    useProjectStore()
  const { setCurrentPage, setPreviewTime, setPreviewClipRange, setCurrentTask, loadTaskFromHistory, openTab, openTabs, activeTabId, currentPage: storePage, taskHistory } = useTaskStore()
  const isSelected = selectedNodeId === node.id
  const isExpanded = expandedIds.has(node.id)
  const hasChildren = node.children && node.children.length > 0
  const isVideo = node.type === 'video'
  const isFolder = node.type === 'folder'
  const isExpandable = hasChildren || isVideo || isFolder

  return (
    <div>
      <div
        className={`
          group flex items-center gap-1.5 h-7 px-1.5 rounded-sm cursor-pointer transition-colors duration-100
          ${isSelected ? 'bg-brand-blue/15 text-text-primary' : 'hover:bg-surface-700 text-text-secondary'}
        `}
        style={{ paddingLeft: `${depth * 14 + 6}px` }}
        onClick={() => {
          setSelectedNodeId(node.id)
          if (hasChildren || isVideo || isFolder) {
            toggleExpanded(node.id)
          }

          // 判断当前活动 tab 是否正在分析中
          const activeTab = openTabs.find((t) => t.id === activeTabId)
          const isActiveTabProcessing = activeTab?.page === 'processing' || storePage === 'processing'

          // 点击 video 节点时：跳转到 import 页面，自动加载该视频
          if (node.type === 'video') {
            if (isActiveTabProcessing) {
              // 当前 tab 正在分析，新开 tab
              openTab({
                id: `video-${node.id}-${Date.now()}`,
                label: node.name,
                page: 'import',
                taskId: null,
                videoPath: node.path || null
              })
            } else {
              setCurrentPage('import')
            }
          }
          // 点击 folder 节点（历史记录）时：恢复历史任务并跳转到结果页
          if (node.type === 'folder') {
            const taskId = node.id.replace('folder-', '')
            const historyTask = loadTaskFromHistory(taskId)
            if (historyTask) {
              if (isActiveTabProcessing) {
                openTab({
                  id: `result-${taskId}-${Date.now()}`,
                  label: historyTask.videoMeta?.fileName || node.name,
                  page: 'results',
                  taskId: historyTask.id,
                  videoPath: historyTask.videoMeta?.filePath || null
                })
              } else {
                setCurrentTask(historyTask)
                setCurrentPage('results')
              }
            }
          }
          // 点击切片/精华版时跳转到 results 页并设置播放范围
          if (node.type === 'clip' || node.type === 'summary') {
            if (node.startTime !== undefined) {
              const folderId = parentFolderId || node.parentId
              let historyTask = null as any
              if (folderId) {
                const taskId = folderId.replace('folder-', '')
                historyTask = loadTaskFromHistory(taskId)
              }
              // 如果通过 folderId 找不到历史任务，尝试通过父视频路径匹配
              // 使用 filter + sort 获取最新的匹配任务（而非 find 返回第一个）
              if (!historyTask && parentVideoPath) {
                const matched = taskHistory
                  .filter((t) => t.videoMeta?.filePath === parentVideoPath && (t.status === 'review' || t.status === 'exported'))
                  .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
                historyTask = matched[0] || taskHistory.find((t) => t.videoMeta?.filePath === parentVideoPath) || null
              }

              // 找不到历史任务时，fallback 到导入页面加载父视频
              if (!historyTask) {
                if (parentVideoPath) {
                  useTaskStore.getState().setVideoPath(parentVideoPath)
                  setCurrentPage('import')
                }
                return
              }

              if (isActiveTabProcessing && historyTask) {
                openTab({
                  id: `clip-${node.id}-${Date.now()}`,
                  label: historyTask.videoMeta?.fileName || node.name,
                  page: 'results',
                  taskId: historyTask.id,
                  videoPath: historyTask.videoMeta?.filePath || null
                })
                // 延迟一帧设置预览时间，等新 tab 激活后
                setTimeout(() => {
                  setPreviewTime(node.startTime!)
                  if (node.endTime !== undefined) {
                    setPreviewClipRange({ start: node.startTime!, end: node.endTime })
                  }
                }, 0)
              } else {
                setCurrentTask(historyTask)
                setPreviewTime(node.startTime)
                if (node.endTime !== undefined) {
                  setPreviewClipRange({ start: node.startTime, end: node.endTime })
                } else {
                  setPreviewClipRange(null)
                }
                setCurrentPage('results')
              }
            } else if (node.path) {
              const folderId = parentFolderId || node.parentId
              let historyTask = null as any
              if (folderId) {
                const taskId = folderId.replace('folder-', '')
                historyTask = loadTaskFromHistory(taskId)
              }
              // 如果通过 folderId 找不到历史任务，尝试通过父视频路径匹配
              // 使用 filter + sort 获取最新的匹配任务
              if (!historyTask && parentVideoPath) {
                const matched = taskHistory
                  .filter((t) => t.videoMeta?.filePath === parentVideoPath && (t.status === 'review' || t.status === 'exported'))
                  .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
                historyTask = matched[0] || taskHistory.find((t) => t.videoMeta?.filePath === parentVideoPath) || null
              }

              // 找不到历史任务时，fallback 到导入页面加载父视频
              if (!historyTask) {
                if (parentVideoPath) {
                  useTaskStore.getState().setVideoPath(parentVideoPath)
                  setCurrentPage('import')
                }
                return
              }

              if (isActiveTabProcessing) {
                openTab({
                  id: `clip-${node.id}-${Date.now()}`,
                  label: historyTask.videoMeta?.fileName || node.name,
                  page: 'results',
                  taskId: historyTask.id,
                  videoPath: historyTask.videoMeta?.filePath || null
                })
              } else {
                setCurrentTask(historyTask)
                setPreviewClipRange(null)
                setPreviewTime(0)
                setCurrentPage('results')
              }
            }
          }
          // 点击字幕节点时：如果有文件路径则打开，否则跳转到结果页字幕 Tab
          if (node.type === 'subtitle') {
            if (node.path && electronAPI?.openFile) {
              electronAPI.openFile(node.path)
            } else {
              setCurrentPage('results')
            }
          }
        }}
      >
        {isExpandable ? (
          <button
            className="w-3.5 h-3.5 flex items-center justify-center text-text-muted shrink-0 bg-transparent border-none cursor-pointer p-0"
            onClick={(e) => { e.stopPropagation(); toggleExpanded(node.id) }}
          >
            {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>
        ) : (
          <div className="w-3.5 shrink-0" />
        )}

        {getNodeIcon(node.type)}

        <span className="text-xs truncate flex-1" title={node.name}>
          {node.name}
        </span>

        {getStatusDot(node.status)}

        {node.duration !== undefined && (
          <span className="text-xs text-text-dim shrink-0">
            {node.startTime !== undefined && node.endTime !== undefined
              ? `${formatTime(node.startTime)}-${formatTime(node.endTime)}`
              : formatDuration(node.duration)
            }
          </span>
        )}

        {/* folder 类型节点显示导出按钮 */}
        {isFolder && (
          <Tooltip title="在 Finder 中打开" mouseEnterDelay={0.3}>
            <button
              className="p-0 opacity-0 group-hover:opacity-100 text-brand-blue hover:text-brand-blue/80 bg-transparent border-none cursor-pointer shrink-0"
              onClick={async (e) => {
                e.stopPropagation()
                if (node.path && electronAPI?.showInFolder) {
                  await electronAPI.showInFolder(node.path)
                } else {
                  // 尝试通过 task 获取输出目录
                  const task = useTaskStore.getState().currentTask
                  if (task?.outputDir && electronAPI?.showInFolder) {
                    await electronAPI.showInFolder(task.outputDir)
                  } else if (task?.id && electronAPI?.exportClips) {
                    // 触发导出切片
                    message.loading({ content: '正在导出视频切片...', key: 'export' })
                    try {
                      const result = await electronAPI.exportClips(task.id)
                      message.success({ content: `导出完成！共 ${result.results?.length || 0} 个文件`, key: 'export' })
                      if (result.outputDir && electronAPI.showInFolder) {
                        await electronAPI.showInFolder(result.outputDir)
                      }
                    } catch (err: any) {
                      message.error({ content: `导出失败: ${err.message}`, key: 'export' })
                    }
                  } else {
                    message.info('输出目录不可用')
                  }
                }
              }}
            >
              <Download className="w-3 h-3" />
            </button>
          </Tooltip>
        )}

        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              { key: 'play', icon: <Play className="w-3.5 h-3.5" />, label: '预览', onClick: () => {
                if ((node.type === 'clip' || node.type === 'summary') && node.startTime !== undefined) {
                  setPreviewTime(node.startTime)
                  if (node.endTime !== undefined) {
                    setPreviewClipRange({ start: node.startTime, end: node.endTime })
                  }
                  setCurrentPage('results')
                }
              }},
              { key: 'open-folder', icon: <FolderOpen className="w-3.5 h-3.5" />, label: '打开文件位置', onClick: async () => {
                if (!electronAPI?.showInFolder) return

                try {
                  // 1. 如果节点有文件路径，先尝试直接打开
                  if (node.path) {
                    const result = await electronAPI.showInFolder(node.path)
                    if (result?.success) return
                  }

                  // 2. fallback: 通过当前任务或历史任务获取 outputDir
                  const state = useTaskStore.getState()
                  let outputDir = state.currentTask?.outputDir

                  // 3. 从历史任务中通过父视频路径查找 outputDir
                  if (!outputDir && parentVideoPath) {
                    const matched = state.taskHistory
                      .filter((t: any) => t.videoMeta?.filePath === parentVideoPath && t.outputDir)
                      .sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0))
                    outputDir = matched[0]?.outputDir
                  }

                  // 4. 如果找到 outputDir，根据节点类型打开对应的子目录
                  if (outputDir) {
                    let targetDir = outputDir
                    if (node.type === 'clip') {
                      targetDir = outputDir + '/clips'
                    } else if (node.type === 'summary') {
                      targetDir = outputDir + '/summary'
                    }
                    const result = await electronAPI.showInFolder(targetDir)
                    if (result?.success) return
                    // 如果子目录不存在，尝试打开 outputDir 本身
                    await electronAPI.showInFolder(outputDir)
                    return
                  }

                  // 5. 最后的 fallback：通过父视频文件的同级目录推断输出目录
                  if (parentVideoPath) {
                    await electronAPI.showInFolder(parentVideoPath)
                    return
                  }

                  message.info('文件尚未导出，请先在结果页点击「导出」')
                } catch (err) {
                  console.error('打开文件位置失败:', err)
                  message.error('打开文件位置失败')
                }
              }},
              { key: 'open-file', icon: <ExternalLink className="w-3.5 h-3.5" />, label: '用默认程序打开', onClick: async () => {
                if (node.path && electronAPI?.openFile) {
                  const result = await electronAPI.openFile(node.path)
                  if (!result?.success) {
                    message.info('文件不存在或无法打开，可能尚未导出')
                  }
                } else {
                  message.info('文件尚未导出，请先在结果页点击「导出」')
                }
              }},
              { type: 'divider' },
              { key: 'delete', icon: <Trash2 className="w-3.5 h-3.5" />, label: '删除', danger: true, onClick: () => {
                // 收集该节点及其子节点的所有文件路径
                const collectPaths = (n: ProjectFileNode): string[] => {
                  const paths: string[] = []
                  if (n.path) paths.push(n.path)
                  if (n.children) {
                    for (const child of n.children) {
                      paths.push(...collectPaths(child))
                    }
                  }
                  return paths
                }

                const isVideoNode = node.type === 'video'
                const isFolderNode = node.type === 'folder'

                if (isVideoNode) {
                  // 视频节点 = 软删除：只从项目列表中移除，不删除原始视频文件
                  Modal.confirm({
                    title: '从项目中移除视频',
                    content: `将「${node.name}」从项目列表中移除，不会删除原始视频文件。`,
                    okText: '移除',
                    okType: 'danger',
                    cancelText: '取消',
                    centered: true,
                    onOk: () => {
                      removeNode(node.id)
                      message.success('已从项目中移除')
                    }
                  })
                } else if (isFolderNode) {
                  // 切片集（folder）= 硬删除：删除产出文件 + 从树中移除
                  Modal.confirm({
                    title: '删除切片集',
                    content: `将删除「${node.name}」及其所有产出文件（移到废纸篓），此操作不可撤销。`,
                    okText: '删除',
                    okType: 'danger',
                    cancelText: '取消',
                    centered: true,
                    onOk: async () => {
                      // 1. 删除整个文件夹
                      if (node.path && electronAPI?.deleteFile) {
                        try {
                          await electronAPI.deleteFile(node.path, true)
                        } catch (err: any) {
                          console.error('[Delete] folder error:', err)
                        }
                      } else if (electronAPI?.deleteFile) {
                        const pathsToDelete = collectPaths(node)
                        for (const p of pathsToDelete) {
                          try {
                            await electronAPI.deleteFile(p, true)
                          } catch (err: any) {
                            console.error('[Delete] file error:', err)
                          }
                        }
                      }
                      // 2. 从文件树中移除
                      removeNode(node.id)
                      message.success('切片集已删除')
                    }
                  })
                } else {
                  // 其他节点（单个切片/字幕等）= 硬删除
                  Modal.confirm({
                    title: '确认删除',
                    content: node.path
                      ? `将删除「${node.name}」的本地文件（移到废纸篓）`
                      : `确定要移除「${node.name}」吗？`,
                    okText: '删除',
                    okType: 'danger',
                    cancelText: '取消',
                    centered: true,
                    onOk: async () => {
                      if (node.path && electronAPI?.deleteFile) {
                        try {
                          await electronAPI.deleteFile(node.path, true)
                        } catch (err: any) {
                          console.error('[Delete] file error:', err)
                        }
                      }
                      removeNode(node.id)
                      message.success('已删除')
                    }
                  })
                }
              }}
            ]
          }}
        >
          <button
            className="p-0 opacity-0 group-hover:opacity-100 text-text-muted hover:text-text-secondary bg-transparent border-none cursor-pointer"
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
        </Dropdown>
      </div>

      {isExpanded && hasChildren && (
        <div>
          {node.children!.map((child) => (
            <FileTreeNode
              key={child.id}
              node={child}
              depth={depth + 1}
              parentFolderId={node.type === 'folder' ? node.id : parentFolderId}
              parentVideoPath={node.type === 'video' ? node.path : parentVideoPath}
            />
          ))}
        </div>
      )}

      {isExpanded && (isVideo || isFolder) && !hasChildren && (
        <div
          className="h-6 flex items-center text-xs text-text-dim italic"
          style={{ paddingLeft: `${(depth + 1) * 14 + 6}px` }}
        >
          {isFolder ? '暂无切片' : '暂无生成内容'}
        </div>
      )}
    </div>
  )
}

export function ProjectSidebar() {
  const { projectFiles, addVideo } = useProjectStore()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const sidebarRef = useRef<HTMLDivElement>(null)

  // URL 下载状态
  const [showUrlInput, setShowUrlInput] = useState(false)
  const [urlValue, setUrlValue] = useState('')
  const [downloading, setDownloading] = useState(false)
  const [downloadProgress, setDownloadProgress] = useState(0)
  const [downloadMsg, setDownloadMsg] = useState('')
  const urlInputRef = useRef<HTMLInputElement>(null)

  // 判断是否为支持的视频链接
  const isSupportedUrl = (url: string) => {
    if (!url) return false
    const t = url.trim()
    return (
      /bilibili\.com\/video\//i.test(t) ||
      /b23\.tv\//i.test(t) ||
      /youtube\.com\/watch/i.test(t) ||
      /youtu\.be\//i.test(t) ||
      /youtube\.com\/shorts\//i.test(t)
    )
  }

  // 监听下载进度/完成/错误
  useEffect(() => {
    if (!downloading) return
    let unsubProgress: (() => void) | undefined
    let unsubComplete: (() => void) | undefined
    let unsubError: (() => void) | undefined

    if (electronAPI.onDownloadProgress) {
      unsubProgress = electronAPI.onDownloadProgress((pct: number, msg: string) => {
        setDownloadProgress(pct)
        setDownloadMsg(msg)
      })
    }
    if (electronAPI.onDownloadComplete) {
      unsubComplete = electronAPI.onDownloadComplete((result: any) => {
        setDownloading(false)
        setDownloadProgress(100)
        setDownloadMsg('下载完成！')
        setShowUrlInput(false)
        setUrlValue('')

        // 自动添加到媒体列表
        if (result?.filePath) {
          addVideo({
            id: `video-${Date.now()}`,
            name: result.fileName || result.filePath.split('/').pop() || 'download.mp4',
            type: 'video',
            path: result.filePath,
            children: [],
            createdAt: Date.now()
          })
          message.success(`下载完成：${result.title || result.fileName}`)
        }
      })
    }
    if (electronAPI.onDownloadError) {
      unsubError = electronAPI.onDownloadError((errMsg: string) => {
        setDownloading(false)
        setDownloadProgress(0)
        setDownloadMsg('')
        message.error(`下载失败：${errMsg}`)
      })
    }

    return () => {
      unsubProgress?.()
      unsubComplete?.()
      unsubError?.()
    }
  }, [downloading, addVideo])

  // 提交下载
  const handleDownload = useCallback(async () => {
    const url = urlValue.trim()
    if (!url) return
    if (!isSupportedUrl(url)) {
      message.warning('请输入 B 站或 YouTube 视频链接')
      return
    }
    if (!electronAPI?.downloadStart) {
      message.error('下载功能不可用')
      return
    }

    setDownloading(true)
    setDownloadProgress(0)
    setDownloadMsg('正在启动下载...')

    try {
      const result = await electronAPI.downloadStart(url)
      if (!result.success) {
        setDownloading(false)
        message.error(result.error || '下载失败')
      }
      // 成功时由 onDownloadComplete 回调处理
    } catch (err: any) {
      setDownloading(false)
      message.error(`下载失败: ${err.message}`)
    }
  }, [urlValue])

  const handleAddVideo = useCallback(async () => {
    if (typeof window.electronAPI !== 'undefined') {
      const path = await window.electronAPI.selectVideo()
      if (path) {
        addVideo({
          id: `video-${Date.now()}`,
          name: path.split('/').pop() || 'unknown.mp4',
          type: 'video',
          path,
          children: [],
          createdAt: Date.now()
        })
      }
    } else {
      fileInputRef.current?.click()
    }
  }, [addVideo])

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      addVideo({
        id: `video-${Date.now()}`,
        name: file.name,
        type: 'video',
        path: file.name,
        duration: 0,
        children: [],
        createdAt: Date.now()
      })
    }
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const files = e.dataTransfer.files
      for (let i = 0; i < files.length; i++) {
        const file = files[i]
        if (file.type.startsWith('video/') || /\.(mp4|mkv|avi|mov|flv|wmv|webm|ts|m4v)$/i.test(file.name)) {
          const filePath = (file as any).path || file.name
          addVideo({
            id: `video-${Date.now()}-${i}`,
            name: file.name,
            type: 'video',
            path: filePath,
            children: [],
            createdAt: Date.now()
          })
        }
      }
    },
    [addVideo]
  )

  return (
    <div
      ref={sidebarRef}
      className="bg-surface-850 rounded-lg flex flex-col h-full w-full overflow-hidden"
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation() }}
      onDrop={handleDrop}
    >
      {/* 标题 */}
      <div className="flex items-center justify-between px-3 h-9 border-b border-surface-700 shrink-0">
        <span className="text-xs font-medium text-text-muted uppercase tracking-wider">媒体</span>
        <div className="flex items-center gap-0.5">
          <Tooltip title="从链接下载" mouseEnterDelay={0.5}>
            <button
              onClick={() => {
                setShowUrlInput(!showUrlInput)
                setTimeout(() => urlInputRef.current?.focus(), 100)
              }}
              className={`p-1 rounded-sm hover:bg-surface-700 cursor-pointer bg-transparent border-none ${
                showUrlInput ? 'text-brand-blue' : 'text-text-muted hover:text-text-secondary'
              }`}
            >
              <Link className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <Tooltip title="添加视频" mouseEnterDelay={0.5}>
            <button
              onClick={handleAddVideo}
              className="p-1 rounded-sm hover:bg-surface-700 text-text-muted hover:text-text-secondary cursor-pointer bg-transparent border-none"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* URL 下载输入区域 */}
      {showUrlInput && (
        <div className="px-2 py-2 border-b border-surface-700 shrink-0 space-y-1.5">
          <div className="flex items-center gap-1">
            <input
              ref={urlInputRef}
              type="text"
              value={urlValue}
              onChange={(e) => setUrlValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !downloading) handleDownload()
                if (e.key === 'Escape') { setShowUrlInput(false); setUrlValue('') }
              }}
              placeholder="粘贴 B站/YouTube 链接..."
              disabled={downloading}
              className="flex-1 h-7 px-2 text-xs bg-surface-800 border border-surface-600 rounded text-text-primary placeholder:text-text-dim focus:border-brand-blue focus:outline-none disabled:opacity-50"
            />
            {!downloading ? (
              <button
                onClick={handleDownload}
                disabled={!urlValue.trim()}
                className="h-7 px-2.5 rounded text-xs font-medium bg-brand-blue text-white hover:bg-brand-blue/80 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer border-none shrink-0"
              >
                下载
              </button>
            ) : (
              <button
                className="h-7 w-7 flex items-center justify-center rounded bg-transparent border border-surface-600 text-text-dim cursor-not-allowed shrink-0"
                disabled
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              </button>
            )}
            <button
              onClick={() => { if (!downloading) { setShowUrlInput(false); setUrlValue('') } }}
              className="h-7 w-7 flex items-center justify-center rounded bg-transparent border-none text-text-dim hover:text-text-secondary cursor-pointer shrink-0"
            >
              <X className="w-3 h-3" />
            </button>
          </div>

          {/* 支持的平台提示 */}
          {!downloading && !urlValue && (
            <p className="text-2xs text-text-dim px-0.5 m-0">
              支持 bilibili.com · youtube.com
            </p>
          )}

          {/* 下载进度 */}
          {downloading && (
            <div className="space-y-1">
              <Progress
                percent={Math.round(downloadProgress)}
                size="small"
                strokeColor="#3b82f6"
                trailColor="rgba(255,255,255,0.06)"
                showInfo={false}
                className="m-0"
              />
              <p className="text-2xs text-text-dim m-0 truncate">{downloadMsg}</p>
            </div>
          )}
        </div>
      )}

      {/* 文件树 */}
      <div className="flex-1 overflow-y-auto py-1 px-1">
        {projectFiles.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full px-4 py-8">
            <Film className="w-6 h-6 text-text-dim mb-2" />
            <p className="text-xs text-text-dim mb-0.5">暂无素材</p>
            <p className="text-xs text-text-dim mb-3">拖拽或点击添加</p>
            <button
              onClick={handleAddVideo}
              className="text-xs text-brand-blue hover:text-brand-blue/80 cursor-pointer bg-transparent border-none flex items-center gap-1"
            >
              <Plus className="w-3 h-3" />
              添加视频
            </button>
          </div>
        ) : (
          projectFiles.map((node) => <FileTreeNode key={node.id} node={node} />)
        )}
      </div>

      {/* 底部计数 */}
      {projectFiles.length > 0 && (
        <div className="px-3 h-6 border-t border-surface-700 flex items-center justify-between text-xs text-text-dim shrink-0">
          <span>{projectFiles.length} 个素材</span>
          <span>{projectFiles.reduce((sum, f) => sum + (f.children?.length || 0), 0)} 个片段</span>
        </div>
      )}

      <input ref={fileInputRef} type="file" accept="video/*" multiple className="hidden" onChange={handleFileChange} />
    </div>
  )
}
