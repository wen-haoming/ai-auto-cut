import { useState, useCallback } from 'react'
import { useTaskStore } from '../store/useTaskStore'
import { useProjectStore } from '../modules/filesystem'
import { formatDuration, formatFileSize } from '@shared/utils/timecode'
import { Film, Scissors, Zap, Play, Plus, FolderOpen, Trash2, Search, Video } from 'lucide-react'
import { message, Modal, Empty, Input, Tooltip } from 'antd'
import type { Task } from '@shared/types/task'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

/** 视频任务卡片 */
function TaskCard({ task, onOpen, onDelete, onOpenFolder }: {
  task: Task
  onOpen: (task: Task) => void
  onDelete: (taskId: string) => void
  onOpenFolder: (task: Task) => void
}) {
  const clipCount = task.result?.clips?.length || 0
  const selectedCount = task.result?.clips?.filter((c) => c.selected).length || 0
  const summaryCount = task.result?.summary?.length || 0

  return (
    <div
      className="group panel-card p-0 overflow-hidden cursor-pointer transition-all duration-200 hover:border-brand-blue/40 hover:shadow-[0_0_12px_rgba(41,204,255,0.1)]"
      onClick={() => onOpen(task)}
    >
      {/* 缩略图区域 */}
      <div className="relative w-full h-32 bg-surface-900 flex items-center justify-center overflow-hidden">
        <Film className="w-10 h-10 text-text-dim opacity-20" />

        {/* 悬浮播放按钮 */}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/30">
          <div className="w-10 h-10 rounded-full bg-brand-blue/90 flex items-center justify-center shadow-lg">
            <Play className="w-5 h-5 text-white ml-0.5" />
          </div>
        </div>

        {/* 时长标签 */}
        <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-2xs text-white font-mono">
          {formatDuration(task.videoMeta?.duration || 0)}
        </div>

        {/* 状态标签 */}
        <div className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-2xs font-medium ${
          task.status === 'exported'
            ? 'bg-functional-success/20 text-functional-success'
            : task.status === 'review'
              ? 'bg-brand-blue/20 text-brand-blue'
              : 'bg-surface-700 text-text-muted'
        }`}>
          {task.status === 'exported' ? '已导出' : task.status === 'review' ? '待审阅' : task.status}
        </div>
      </div>

      {/* 信息区域 */}
      <div className="p-3 space-y-2">
        {/* 标题 */}
        <h3 className="text-sm font-medium text-text-primary truncate m-0" title={task.videoMeta?.fileName}>
          {task.videoMeta?.fileName?.replace(/\.[^.]+$/, '') || '未知视频'}
        </h3>

        {/* 统计信息 */}
        <div className="flex items-center gap-3 text-2xs text-text-dim">
          {clipCount > 0 && (
            <span className="flex items-center gap-1">
              <Scissors className="w-3 h-3 text-functional-success" />
              {selectedCount}/{clipCount} 切片
            </span>
          )}
          {summaryCount > 0 && (
            <span className="flex items-center gap-1">
              <Zap className="w-3 h-3 text-brand-orange" />
              {summaryCount} 段精华
            </span>
          )}
        </div>

        {/* 文件信息 */}
        <div className="flex items-center justify-between text-2xs text-text-dim">
          <span>{task.videoMeta?.width}×{task.videoMeta?.height}</span>
          <span>{formatFileSize(task.videoMeta?.fileSize || 0)}</span>
        </div>

        {/* 操作按钮 */}
        <div className="flex items-center gap-1.5 pt-1 border-t border-surface-700">
          <button
            onClick={(e) => { e.stopPropagation(); onOpen(task) }}
            className="flex-1 btn-primary py-1.5 text-xs flex items-center justify-center gap-1"
          >
            <Play className="w-3 h-3" />
            打开编辑
          </button>
          <Tooltip title="打开文件夹" mouseEnterDelay={0.3}>
            <button
              onClick={(e) => { e.stopPropagation(); onOpenFolder(task) }}
              className="btn-secondary p-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <Tooltip title="删除" mouseEnterDelay={0.3}>
            <button
              onClick={(e) => { e.stopPropagation(); onDelete(task.id) }}
              className="btn-secondary p-1.5 hover:text-functional-error hover:border-functional-error/30"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  )
}

export function HomePage() {
  const {
    taskHistory,
    setCurrentTask,
    setCurrentPage,
    setVideoPath,
    removeTaskFromHistory
  } = useTaskStore()
  const { addVideo, projectFiles } = useProjectStore()

  const [searchText, setSearchText] = useState('')

  // 只展示已完成的任务（review 或 exported）
  const completedTasks = taskHistory.filter(
    (t) => (t.status === 'review' || t.status === 'exported') && t.result
  )

  // 搜索过滤
  const filteredTasks = searchText.trim()
    ? completedTasks.filter((t) =>
        t.videoMeta?.fileName?.toLowerCase().includes(searchText.toLowerCase())
      )
    : completedTasks

  const handleOpenTask = useCallback((task: Task) => {
    setCurrentTask(task)
    setCurrentPage('results')
  }, [setCurrentTask, setCurrentPage])

  const handleDeleteTask = useCallback((taskId: string) => {
    const task = taskHistory.find((t) => t.id === taskId)
    Modal.confirm({
      title: '删除任务记录',
      content: `确定要删除「${task?.videoMeta?.fileName || '未知'}」的分析记录吗？此操作不会删除原始视频文件。`,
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

  const handleOpenFolder = useCallback(async (task: Task) => {
    if (task.outputDir && electronAPI?.showInFolder) {
      await electronAPI.showInFolder(task.outputDir)
    } else if (task.videoMeta?.filePath && electronAPI?.showInFolder) {
      await electronAPI.showInFolder(task.videoMeta.filePath)
    } else {
      message.info('文件路径不可用')
    }
  }, [])

  const handleAddVideo = useCallback(async () => {
    if (typeof window.electronAPI !== 'undefined') {
      const path = await window.electronAPI.selectVideo()
      if (path) {
        const meta = await window.electronAPI.getVideoMeta(path)
        // 添加到媒体列表
        const alreadyExists = projectFiles.some((f) => f.path === path)
        if (!alreadyExists) {
          addVideo({
            id: `video-${Date.now()}`,
            name: meta.fileName,
            type: 'video',
            path,
            duration: meta.duration,
            children: [],
            createdAt: Date.now()
          })
        }
        // 跳转到导入配置页
        setVideoPath(path)
        setCurrentPage('import')
      }
    }
  }, [addVideo, projectFiles, setVideoPath, setCurrentPage])

  return (
    <div className="h-full flex flex-col overflow-hidden bg-surface-900">
      {/* 顶部操作栏 */}
      <div className="flex items-center justify-between px-6 py-4 shrink-0">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold text-text-primary m-0">我的项目</h1>
          <span className="text-xs text-text-dim bg-surface-800 px-2 py-0.5 rounded-full">
            {completedTasks.length} 个视频
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* 搜索框 */}
          {completedTasks.length > 0 && (
            <Input
              prefix={<Search className="w-3.5 h-3.5 text-text-dim" />}
              placeholder="搜索视频..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              allowClear
              size="small"
              className="w-48"
            />
          )}

          {/* 添加视频按钮 */}
          <button
            onClick={handleAddVideo}
            className="btn-primary px-3 py-1.5 flex items-center gap-1.5 text-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            添加视频
          </button>
        </div>
      </div>

      {/* 卡片网格 */}
      <div className="flex-1 overflow-y-auto px-6 pb-6">
        {filteredTasks.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full">
            {completedTasks.length === 0 ? (
              <>
                <div className="w-20 h-20 rounded-2xl bg-surface-800 flex items-center justify-center mb-5">
                  <Video className="w-9 h-9 text-text-dim opacity-30" />
                </div>
                <p className="text-sm text-text-muted mb-1">还没有已完成的视频</p>
                <p className="text-xs text-text-dim mb-5">添加视频并开始 AI 分析，完成后会在这里展示</p>
                <button
                  onClick={handleAddVideo}
                  className="btn-primary px-5 py-2.5 flex items-center gap-2 text-sm"
                >
                  <Plus className="w-4 h-4" />
                  添加第一个视频
                </button>
              </>
            ) : (
              <Empty
                description={<span className="text-text-dim">没有匹配的视频</span>}
                image={Empty.PRESENTED_IMAGE_SIMPLE}
              />
            )}
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
            {filteredTasks.map((task) => (
              <TaskCard
                key={task.id}
                task={task}
                onOpen={handleOpenTask}
                onDelete={handleDeleteTask}
                onOpenFolder={handleOpenFolder}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
