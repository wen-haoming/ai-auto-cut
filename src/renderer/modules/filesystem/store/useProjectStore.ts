import { create } from 'zustand'
import type { ProjectFileNode } from '@shared/types/settings'

const STORAGE_KEY = 'ai-cut-project'

/** 从 localStorage 加载项目数据 */
function loadFromStorage(): { projectFiles: ProjectFileNode[]; expandedIds: string[] } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const data = JSON.parse(raw)
      return {
        projectFiles: data.projectFiles || [],
        expandedIds: data.expandedIds || []
      }
    }
  } catch {
    // ignore
  }
  return { projectFiles: [], expandedIds: [] }
}

/** 保存项目数据到 localStorage */
function saveToStorage(projectFiles: ProjectFileNode[], expandedIds: Set<string>) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        projectFiles,
        expandedIds: Array.from(expandedIds)
      })
    )
  } catch {
    // ignore
  }
}

interface ProjectStore {
  /** 侧边栏是否展开 */
  sidebarOpen: boolean
  toggleSidebar: () => void
  setSidebarOpen: (open: boolean) => void

  /** 项目根节点列表 — 每个 video 是一个根，其下挂 clips/summary */
  projectFiles: ProjectFileNode[]
  setProjectFiles: (files: ProjectFileNode[]) => void

  /** 添加一个视频到项目 */
  addVideo: (node: ProjectFileNode) => void

  /** 给某个视频添加子节点（切片/浓缩版） */
  addChildToVideo: (videoId: string, child: ProjectFileNode) => void

  /** 清除视频的所有子节点（重新分析前调用） */
  clearVideoChildren: (videoId: string) => void

  /** 移除节点 */
  removeNode: (nodeId: string) => void

  /** 当前选中节点 */
  selectedNodeId: string | null
  setSelectedNodeId: (id: string | null) => void

  /** 展开的节点 */
  expandedIds: Set<string>
  toggleExpanded: (id: string) => void
}

const stored = loadFromStorage()

export const useProjectStore = create<ProjectStore>((set) => ({
  sidebarOpen: true,
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  projectFiles: stored.projectFiles,
  setProjectFiles: (files) =>
    set((s) => {
      saveToStorage(files, s.expandedIds)
      return { projectFiles: files }
    }),

  addVideo: (node) =>
    set((s) => {
      // 去重：如果已存在相同 id 或相同 name（不含扩展名）的 video 节点则跳过
      const baseName = node.name.replace(/\.[^.]+$/, '')
      const dup = s.projectFiles.some(
        (f) => f.id === node.id || (f.type === 'video' && f.name.replace(/\.[^.]+$/, '') === baseName)
      )
      if (dup) return s
      const newFiles = [...s.projectFiles, node]
      const newExpanded = new Set([...s.expandedIds, node.id])
      saveToStorage(newFiles, newExpanded)
      return { projectFiles: newFiles, expandedIds: newExpanded }
    }),

  addChildToVideo: (videoId, child) =>
    set((s) => {
      const newFiles = s.projectFiles.map((f) => {
        if (f.id !== videoId) return f
        // 去重：如果已存在相同 id 的子节点则跳过
        const existing = (f.children || []).some((c) => c.id === child.id)
        if (existing) return f
        return { ...f, children: [...(f.children || []), child] }
      })
      const newExpanded = new Set([
        ...s.expandedIds,
        videoId,
        ...(child.type === 'folder' ? [child.id] : [])
      ])
      saveToStorage(newFiles, newExpanded)
      return { projectFiles: newFiles, expandedIds: newExpanded }
    }),

  clearVideoChildren: (videoId) =>
    set((s) => {
      const newFiles = s.projectFiles.map((f) => {
        if (f.id !== videoId) return f
        return { ...f, children: [] }
      })
      saveToStorage(newFiles, s.expandedIds)
      return { projectFiles: newFiles }
    }),

  removeNode: (nodeId) =>
    set((s) => {
      const newFiles = s.projectFiles
        .filter((f) => f.id !== nodeId)
        .map((f) => ({
          ...f,
          children: f.children?.filter((c) => c.id !== nodeId)
        }))
      saveToStorage(newFiles, s.expandedIds)
      return { projectFiles: newFiles }
    }),

  selectedNodeId: null,
  setSelectedNodeId: (id) => set({ selectedNodeId: id }),

  expandedIds: new Set<string>(stored.expandedIds),
  toggleExpanded: (id) =>
    set((s) => {
      const next = new Set(s.expandedIds)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      saveToStorage(s.projectFiles, next)
      return { expandedIds: next }
    })
}))
