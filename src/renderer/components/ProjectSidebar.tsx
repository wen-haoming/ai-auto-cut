import { useProjectStore } from '../store/useProjectStore'
import { useTaskStore } from '../store/useTaskStore'
import { formatDuration } from '@shared/utils/timecode'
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
  Video
} from 'lucide-react'
import { Dropdown, Tooltip } from 'antd'
import type { ProjectFileNode, ProjectNodeType } from '@shared/types/settings'
import { useCallback, useRef } from 'react'

function getNodeIcon(type: ProjectNodeType, className = 'w-3.5 h-3.5') {
  switch (type) {
    case 'video':
      return <Video className={`${className} text-brand-blue`} />
    case 'clip':
      return <Scissors className={`${className} text-functional-success`} />
    case 'summary':
      return <Zap className={`${className} text-brand-orange`} />
    case 'subtitle':
      return <FileText className={`${className} text-functional-warning`} />
    case 'folder':
      return <FolderOpen className={`${className} text-text-muted`} />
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

function FileTreeNode({ node, depth = 0 }: { node: ProjectFileNode; depth?: number }) {
  const { selectedNodeId, setSelectedNodeId, expandedIds, toggleExpanded, removeNode } =
    useProjectStore()
  const isSelected = selectedNodeId === node.id
  const isExpanded = expandedIds.has(node.id)
  const hasChildren = node.children && node.children.length > 0
  const isVideo = node.type === 'video'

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
          if (hasChildren || isVideo) toggleExpanded(node.id)
        }}
      >
        {(hasChildren || isVideo) ? (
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
          <span className="text-xs text-text-dim shrink-0">{formatDuration(node.duration)}</span>
        )}

        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              { key: 'play', icon: <Play className="w-3.5 h-3.5" />, label: '预览' },
              { type: 'divider' },
              { key: 'delete', icon: <Trash2 className="w-3.5 h-3.5" />, label: '移除', danger: true, onClick: () => removeNode(node.id) }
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
            <FileTreeNode key={child.id} node={child} depth={depth + 1} />
          ))}
        </div>
      )}

      {isExpanded && isVideo && !hasChildren && (
        <div
          className="h-6 flex items-center text-xs text-text-dim italic"
          style={{ paddingLeft: `${(depth + 1) * 14 + 6}px` }}
        >
          暂无生成内容
        </div>
      )}
    </div>
  )
}

export function ProjectSidebar() {
  const { sidebarOpen, projectFiles, addVideo } = useProjectStore()
  const fileInputRef = useRef<HTMLInputElement>(null)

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

  if (!sidebarOpen) return null

  return (
    <div
      className="w-48 border-r border-surface-700 bg-surface-850 flex flex-col shrink-0 h-full"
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
    </div>
  )
}
