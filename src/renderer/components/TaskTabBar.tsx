import { useRef, useState, useEffect } from 'react'
import { useTaskStore, type TaskTab } from '../store/useTaskStore'
import { X, Plus, Loader2, Film } from 'lucide-react'
import { Modal, message } from 'antd'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

export function TaskTabBar() {
  const {
    openTabs,
    activeTabId,
    switchTab,
    closeTab,
    openTab,
    currentTask,
    runningTasks
  } = useTaskStore()

  const scrollRef = useRef<HTMLDivElement>(null)
  const [hoverTabId, setHoverTabId] = useState<string | null>(null)

  // 当 tabs 变化时自动滚动到激活的 tab
  useEffect(() => {
    if (scrollRef.current) {
      const activeEl = scrollRef.current.querySelector(`[data-tab-id="${activeTabId}"]`)
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
      }
    }
  }, [activeTabId, openTabs.length])

  /** 判断 tab 关联的任务是否正在运行 */
  const isTabRunning = (tab: TaskTab): boolean => {
    if (!tab.taskId) return false
    // 优先查 runningTasks Map（后台任务实时状态）
    const running = runningTasks.get(tab.taskId)
    if (running) {
      return running.status === 'running' || running.status === 'queued'
    }
    // 当前活动 tab 的任务直接看 currentTask
    if (tab.id === activeTabId && currentTask?.id === tab.taskId) {
      return currentTask.status === 'running' || currentTask.status === 'queued'
    }
    // fallback: 看 tab 的 page 字段
    return tab.page === 'processing'
  }

  const handleCloseTab = (e: React.MouseEvent, tab: TaskTab) => {
    e.stopPropagation()

    if (isTabRunning(tab)) {
      Modal.confirm({
        title: '确认关闭',
        content: `任务「${tab.label}」正在处理中，关闭将取消该任务。确定要关闭吗？`,
        okText: '确定关闭',
        cancelText: '取消',
        okButtonProps: { danger: true },
        centered: true,
        onOk: async () => {
          if (tab.taskId && electronAPI?.cancelTask) {
            try {
              await electronAPI.cancelTask(tab.taskId)
            } catch {
              // ignore
            }
          }
          closeTab(tab.id)
          message.info('任务已取消并关闭')
        }
      })
    } else {
      closeTab(tab.id)
    }
  }

  const handleNewTab = () => {
    const newTab: TaskTab = {
      id: `new-import-${Date.now()}`,
      label: '导入',
      page: 'import',
      taskId: null,
      videoPath: null
    }
    openTab(newTab)
  }

  const getTabIcon = (tab: TaskTab) => {
    if (isTabRunning(tab)) {
      return <Loader2 className="w-3 h-3 text-brand-blue animate-spin shrink-0" />
    }
    if (tab.taskId) {
      return <Film className="w-3 h-3 text-text-dim shrink-0" />
    }
    return null
  }

  const getTabLabel = (tab: TaskTab) => {
    const label = tab.label || '导入'
    const name = label.replace(/\.[^.]+$/, '')
    if (name.length > 16) {
      return name.slice(0, 14) + '…'
    }
    return name
  }

  return (
    <div className="flex items-center h-[30px] bg-surface-880 shrink-0 overflow-hidden select-none">
      {/* Tab 滚动区 */}
      <div
        ref={scrollRef}
        className="flex-1 flex items-stretch overflow-x-auto scrollbar-none"
        style={{ scrollbarWidth: 'none' }}
      >
        {openTabs.map((tab) => {
          const isActive = tab.id === activeTabId
          const isHover = hoverTabId === tab.id
          const running = isTabRunning(tab)

          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              onClick={() => switchTab(tab.id)}
              onMouseEnter={() => setHoverTabId(tab.id)}
              onMouseLeave={() => setHoverTabId(null)}
              className={`
                group relative flex items-center gap-1.5 px-3 h-full cursor-pointer
                border-r border-[#1a1a1a] transition-colors min-w-0 shrink-0
                ${isActive
                  ? 'bg-surface-850 text-text-primary'
                  : 'bg-surface-880 text-text-muted hover:bg-surface-850/60 hover:text-text-secondary'
                }
              `}
              style={{ maxWidth: 200 }}
            >
              {/* 活动指示条 */}
              {isActive && (
                <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-brand-blue" />
              )}

              {/* 运行中指示点（非活动 tab） */}
              {running && !isActive && (
                <div className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-brand-blue animate-pulse" />
              )}

              {getTabIcon(tab)}

              <span className="text-xs truncate whitespace-nowrap">
                {getTabLabel(tab)}
              </span>

              {/* 关闭按钮 */}
              <button
                onClick={(e) => handleCloseTab(e, tab)}
                className={`
                  p-0.5 rounded-sm transition-all shrink-0
                  bg-transparent border-none cursor-pointer
                  ${isActive || isHover
                    ? 'opacity-100 text-text-muted hover:text-text-primary hover:bg-surface-700'
                    : 'opacity-0 group-hover:opacity-100 text-text-dim hover:text-text-primary hover:bg-surface-700'
                  }
                `}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )
        })}
      </div>

      {/* 新建 Tab 按钮 */}
      <button
        onClick={handleNewTab}
        className="flex items-center justify-center w-7 h-full bg-transparent border-none
          text-text-dim hover:text-text-secondary hover:bg-surface-850/60
          cursor-pointer transition-colors shrink-0"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  )
}
