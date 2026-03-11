import { create } from 'zustand'
import type { ProjectFileNode } from '@shared/types/settings'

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

  /** 移除节点 */
  removeNode: (nodeId: string) => void

  /** 当前选中节点 */
  selectedNodeId: string | null
  setSelectedNodeId: (id: string | null) => void

  /** 展开的节点 */
  expandedIds: Set<string>
  toggleExpanded: (id: string) => void
}

export const useProjectStore = create<ProjectStore>((set) => ({
  sidebarOpen: true,
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  projectFiles: [],
  setProjectFiles: (files) => set({ projectFiles: files }),

  addVideo: (node) =>
    set((s) => ({
      projectFiles: [...s.projectFiles, node],
      expandedIds: new Set([...s.expandedIds, node.id])
    })),

  addChildToVideo: (videoId, child) =>
    set((s) => ({
      projectFiles: s.projectFiles.map((f) =>
        f.id === videoId
          ? { ...f, children: [...(f.children || []), child] }
          : f
      )
    })),

  removeNode: (nodeId) =>
    set((s) => ({
      projectFiles: s.projectFiles
        .filter((f) => f.id !== nodeId)
        .map((f) => ({
          ...f,
          children: f.children?.filter((c) => c.id !== nodeId)
        }))
    })),

  selectedNodeId: null,
  setSelectedNodeId: (id) => set({ selectedNodeId: id }),

  expandedIds: new Set<string>(),
  toggleExpanded: (id) =>
    set((s) => {
      const next = new Set(s.expandedIds)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return { expandedIds: next }
    })
}))
