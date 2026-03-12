import { useProjectStore } from '../store/useProjectStore'
import { useTaskStore } from '../store/useTaskStore'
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
  Clock
} from 'lucide-react'
import { Dropdown, Tooltip, message, Modal } from 'antd'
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

function FileTreeNode({ node, depth = 0, parentFolderId }: { node: ProjectFileNode; depth?: number; parentFolderId?: string }) {
  const { selectedNodeId, setSelectedNodeId, expandedIds, toggleExpanded, removeNode } =
    useProjectStore()
  const { setCurrentPage, setPreviewTime, setPreviewClipRange, setCurrentTask, loadTaskFromHistory } = useTaskStore()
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
          // 点击 video 节点时：跳转到 import 页面，自动加载该视频
          if (node.type === 'video') {
            setCurrentPage('import')
          }
          // 点击 folder 节点（历史记录）时：恢复历史任务并跳转到结果页
          if (node.type === 'folder') {
            // folder id 格式: folder-{taskId}
            const taskId = node.id.replace('folder-', '')
            const historyTask = loadTaskFromHistory(taskId)
            if (historyTask) {
              setCurrentTask(historyTask)
              setCurrentPage('results')
            }
          }
          // 点击切片/精华版时跳转到 results 页并设置播放范围
          if (node.type === 'clip' || node.type === 'summary') {
            // 有 startTime 的切片（来自历史任务）：播放原始视频的对应片段
            if (node.startTime !== undefined) {
              // 先恢复父级 folder 对应的历史任务
              const folderId = parentFolderId || node.parentId
              if (folderId) {
                const taskId = folderId.replace('folder-', '')
                const historyTask = loadTaskFromHistory(taskId)
                if (historyTask) {
                  setCurrentTask(historyTask)
                }
              }
              setPreviewTime(node.startTime)
              if (node.endTime !== undefined) {
                setPreviewClipRange({ start: node.startTime, end: node.endTime })
              } else {
                setPreviewClipRange(null)
              }
              setCurrentPage('results')
            } else if (node.path) {
              // 没有 startTime 的切片（磁盘扫描来的已导出视频）：直接播放切片文件
              // 先恢复父级 folder 对应的历史任务（如果有的话）
              const folderId = parentFolderId || node.parentId
              if (folderId) {
                const taskId = folderId.replace('folder-', '')
                const historyTask = loadTaskFromHistory(taskId)
                if (historyTask) {
                  setCurrentTask(historyTask)
                }
              }
              setPreviewClipRange(null)
              setPreviewTime(0)
              setCurrentPage('results')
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
                if (node.path && electronAPI?.showInFolder) {
                  await electronAPI.showInFolder(node.path)
                } else if (electronAPI?.showInFolder) {
                  // 尝试获取任务的输出目录
                  const task = useTaskStore.getState().currentTask
                  if (task?.outputDir) {
                    await electronAPI.showInFolder(task.outputDir)
                  } else {
                    message.info('文件尚未导出')
                  }
                }
              }},
              { key: 'open-file', icon: <ExternalLink className="w-3.5 h-3.5" />, label: '用默认程序打开', onClick: async () => {
                if (node.path && electronAPI?.openFile) {
                  await electronAPI.openFile(node.path)
                } else {
                  message.info('文件尚未导出')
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
  const { sidebarOpen, projectFiles, addVideo } = useProjectStore()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const sidebarRef = useRef<HTMLDivElement>(null)
  const [sidebarWidth, setSidebarWidth] = useState(192) // 默认 w-48 = 192px
  const isResizingRef = useRef(false)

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

  // 拖拽调整宽度
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    isResizingRef.current = true
    const startX = e.clientX
    const startWidth = sidebarWidth

    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizingRef.current) return
      const delta = e.clientX - startX
      const newWidth = Math.max(160, Math.min(400, startWidth + delta))
      setSidebarWidth(newWidth)
    }

    const handleMouseUp = () => {
      isResizingRef.current = false
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }, [sidebarWidth])

  if (!sidebarOpen) return null

  return (
    <div
      ref={sidebarRef}
      className="border-r border-surface-700 bg-surface-850 flex flex-col shrink-0 h-full relative"
      style={{ width: `${sidebarWidth}px` }}
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation() }}
      onDrop={handleDrop}
    >
      {/* 标题 */}
      <div className="flex items-center justify-between px-3 h-9 border-b border-surface-700 shrink-0">
        <span className="text-xs font-medium text-text-muted uppercase tracking-wider">媒体</span>
        <Tooltip title="添加视频" mouseEnterDelay={0.5}>
          <button
            onClick={handleAddVideo}
            className="p-1 rounded-sm hover:bg-surface-700 text-text-muted hover:text-text-secondary cursor-pointer bg-transparent border-none"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
      </div>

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

      {/* 右侧拖拽手柄 */}
      <div
        className="absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-brand-blue/40 active:bg-brand-blue/60 transition-colors z-10"
        onMouseDown={handleMouseDown}
      />
    </div>
  )
}
