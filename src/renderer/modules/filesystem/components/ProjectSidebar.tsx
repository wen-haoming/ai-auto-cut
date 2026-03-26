import { useProjectStore } from '../store/useProjectStore'
import { useTaskStore } from '../../../store/useTaskStore'
import { formatDuration, formatFileSize } from '@shared/utils/timecode'
import {
  Film,
  Scissors,
  Zap,
  Plus,
  Trash2,
  Play,
  Video,
  Link,
  X,
  Loader2,
  Clock
} from 'lucide-react'
import { Tooltip, message, Modal, Progress } from 'antd'
import { useCallback, useRef, useState, useEffect } from 'react'
import type { Task } from '@shared/types/task'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

/** 视频卡片组件 */
function VideoCard({ task, isActive, onOpen, onDelete }: {
  task: Task
  isActive: boolean
  onOpen: (task: Task) => void
  onDelete: (taskId: string) => void
}) {
  const clipCount = task.result?.clips?.length || 0
  const selectedCount = task.result?.clips?.filter((c) => c.selected).length || 0
  const summaryCount = task.result?.summary?.length || 0
  const fileName = task.videoMeta?.fileName?.replace(/\.[^.]+$/, '') || '未知视频'

  return (
    <div
      className={`
        group relative rounded-lg overflow-hidden cursor-pointer transition-all duration-150
        border
        ${isActive
          ? 'border-brand-blue/50 bg-brand-blue/8 shadow-[0_0_8px_rgba(41,204,255,0.1)]'
          : 'border-surface-700 bg-surface-800 hover:border-surface-600 hover:bg-surface-750'
        }
      `}
      onClick={() => onOpen(task)}
    >
      {/* 缩略图区域 */}
      <div className="relative w-full h-20 bg-surface-900 flex items-center justify-center overflow-hidden">
        <Film className="w-7 h-7 text-text-dim opacity-15" />

        {/* 悬浮播放按钮 */}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/30">
          <div className="w-8 h-8 rounded-full bg-brand-blue/90 flex items-center justify-center">
            <Play className="w-4 h-4 text-white ml-0.5" />
          </div>
        </div>

        {/* 时长标签 */}
        <div className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/70 text-[10px] text-white font-mono leading-none">
          {formatDuration(task.videoMeta?.duration || 0)}
        </div>

        {/* 状态标签 */}
        <div className={`absolute top-1 left-1 px-1 py-0.5 rounded text-[10px] font-medium leading-none ${
          task.status === 'exported'
            ? 'bg-functional-success/20 text-functional-success'
            : task.status === 'review'
              ? 'bg-brand-blue/20 text-brand-blue'
              : 'bg-surface-700 text-text-muted'
        }`}>
          {task.status === 'exported' ? '已导出' : task.status === 'review' ? '待审阅' : task.status}
        </div>

        {/* 活动指示器 */}
        {isActive && (
          <div className="absolute top-1 right-1 w-2 h-2 rounded-full bg-brand-blue shadow-[0_0_4px_rgba(41,204,255,0.6)]" />
        )}

        {/* 删除按钮 */}
        <Tooltip title="删除" mouseEnterDelay={0.5}>
          <button
            onClick={(e) => { e.stopPropagation(); onDelete(task.id) }}
            className="absolute top-1 right-1 p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity bg-black/50 hover:bg-functional-error/80 text-white/70 hover:text-white border-none cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </Tooltip>
      </div>

      {/* 信息区域 */}
      <div className="px-2 py-1.5 space-y-1">
        {/* 标题 */}
        <h4 className="text-xs font-medium text-text-primary truncate m-0" title={task.videoMeta?.fileName}>
          {fileName}
        </h4>

        {/* 统计信息 */}
        <div className="flex items-center gap-2 text-[10px] text-text-dim">
          {clipCount > 0 && (
            <span className="flex items-center gap-0.5">
              <Scissors className="w-2.5 h-2.5 text-functional-success" />
              {selectedCount}/{clipCount}
            </span>
          )}
          {summaryCount > 0 && (
            <span className="flex items-center gap-0.5">
              <Zap className="w-2.5 h-2.5 text-brand-orange" />
              {summaryCount}段
            </span>
          )}
          <span className="ml-auto">
            {formatFileSize(task.videoMeta?.fileSize || 0)}
          </span>
        </div>
      </div>
    </div>
  )
}

export function ProjectSidebar() {
  const { addVideo } = useProjectStore()
  const {
    taskHistory,
    currentTask,
    setCurrentTask,
    setCurrentPage,
    removeTaskFromHistory
  } = useTaskStore()

  const fileInputRef = useRef<HTMLInputElement>(null)
  const sidebarRef = useRef<HTMLDivElement>(null)

  // URL 下载状态
  const [showUrlInput, setShowUrlInput] = useState(false)
  const [urlValue, setUrlValue] = useState('')
  const [downloading, setDownloading] = useState(false)
  const [downloadProgress, setDownloadProgress] = useState(0)
  const [downloadMsg, setDownloadMsg] = useState('')
  const urlInputRef = useRef<HTMLInputElement>(null)

  // 只展示已完成的任务
  const completedTasks = taskHistory.filter(
    (t) => (t.status === 'review' || t.status === 'exported') && t.result
  )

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
        // 直接跳转到导入配置页
        useTaskStore.getState().setVideoPath(path)
        setCurrentPage('import')
      }
    } else {
      fileInputRef.current?.click()
    }
  }, [addVideo, setCurrentPage])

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

  const handleOpenTask = useCallback((task: Task) => {
    setCurrentTask(task)
    setCurrentPage('results')
  }, [setCurrentTask, setCurrentPage])

  const handleDeleteTask = useCallback((taskId: string) => {
    const task = taskHistory.find((t) => t.id === taskId)
    Modal.confirm({
      title: '删除任务记录',
      content: `确定要删除「${task?.videoMeta?.fileName || '未知'}」的分析记录吗？`,
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      centered: true,
      onOk: () => {
        removeTaskFromHistory(taskId)
        message.success('已删除')
      }
    })
  }, [taskHistory, removeTaskFromHistory])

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

          {!downloading && !urlValue && (
            <p className="text-2xs text-text-dim px-0.5 m-0">
              支持 bilibili.com · youtube.com
            </p>
          )}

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

      {/* 视频卡片列表 */}
      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {completedTasks.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full px-4 py-8">
            <Film className="w-6 h-6 text-text-dim mb-2" />
            <p className="text-xs text-text-dim mb-0.5">暂无已完成视频</p>
            <p className="text-xs text-text-dim mb-3">添加视频并开始分析</p>
            <button
              onClick={handleAddVideo}
              className="text-xs text-brand-blue hover:text-brand-blue/80 cursor-pointer bg-transparent border-none flex items-center gap-1"
            >
              <Plus className="w-3 h-3" />
              添加视频
            </button>
          </div>
        ) : (
          completedTasks.map((task) => (
            <VideoCard
              key={task.id}
              task={task}
              isActive={currentTask?.id === task.id}
              onOpen={handleOpenTask}
              onDelete={handleDeleteTask}
            />
          ))
        )}
      </div>

      {/* 底部计数 */}
      {completedTasks.length > 0 && (
        <div className="px-3 h-6 border-t border-surface-700 flex items-center justify-between text-xs text-text-dim shrink-0">
          <span>{completedTasks.length} 个视频</span>
          <span>
            {completedTasks.reduce((sum, t) => sum + (t.result?.clips?.filter(c => c.selected).length || 0), 0)} 个切片
          </span>
        </div>
      )}

      <input ref={fileInputRef} type="file" accept="video/*" multiple className="hidden" onChange={handleFileChange} />
    </div>
  )
}
