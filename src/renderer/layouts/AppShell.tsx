import type { ReactNode } from 'react'
import { useTaskStore } from '../store/useTaskStore'
import { useSettingsStore, SettingsModal } from '../modules/ai'
import { useProjectStore, ProjectSidebar } from '../modules/filesystem'
import { SplitPane } from '../components/SplitPane'
import { TaskTabBar } from '../components/TaskTabBar'
import { Scissors, Settings, PanelLeftOpen, PanelLeftClose } from 'lucide-react'
import { Tooltip } from 'antd'

interface AppShellProps {
  children: ReactNode
}

export function AppShell({ children }: AppShellProps) {
  const { currentPage, currentTask } = useTaskStore()
  const { openSettings } = useSettingsStore()
  const { sidebarOpen, toggleSidebar } = useProjectStore()

  const getPageTitle = () => {
    switch (currentPage) {
      case 'import':
        return '导入'
      case 'processing':
        return '分析'
      case 'results':
        return '工作台'
      default:
        return ''
    }
  }

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-surface-900 gap-0">
      {/* 顶部标题栏 — 36px 高度 */}
      <header className="drag-region flex items-center justify-between h-9 px-4 bg-surface-880 shrink-0">
        <div className="flex items-center gap-2.5 no-drag">
          <div className="w-[68px]" />
          <Scissors className="w-4 h-4 text-text-secondary" />
          <span className="text-sm font-medium text-text-secondary">AI Cut</span>
          <span className="text-xs text-text-muted mx-1">|</span>
          <span className="text-xs text-text-muted">{getPageTitle()}</span>
        </div>

        <div className="flex items-center gap-2 no-drag">
          <Tooltip title={sidebarOpen ? '收起侧栏' : '展开侧栏'} mouseEnterDelay={0.5}>
            <button
              onClick={toggleSidebar}
              className="p-1.5 rounded-sm hover:bg-surface-700 transition-colors text-text-muted hover:text-text-secondary cursor-pointer bg-transparent border-none"
            >
              {sidebarOpen ? (
                <PanelLeftClose className="w-4 h-4" />
              ) : (
                <PanelLeftOpen className="w-4 h-4" />
              )}
            </button>
          </Tooltip>
          <Tooltip title="设置" mouseEnterDelay={0.5}>
            <button
              onClick={openSettings}
              className="p-1.5 rounded-sm hover:bg-surface-700 transition-colors text-text-muted hover:text-text-secondary cursor-pointer bg-transparent border-none"
            >
              <Settings className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>
      </header>

      {/* Tab 栏 — 30px 高度 */}
      <TaskTabBar />

      {/* 主体 — 使用 SplitPane 实现左右分割，分割线居中 */}
      <div className="flex-1 overflow-hidden px-0 pb-0">
        <SplitPane
          direction="horizontal"
          defaultSize={192}
          minSize={160}
          maxSize={400}
          gutterSize={7}
          firstVisible={sidebarOpen}
          className="h-full"
          first={<ProjectSidebar />}
          second={<main className="h-full overflow-hidden">{children}</main>}
        />
      </div>

      {/* 底部状态栏 — 26px */}
      <footer className="flex items-center justify-between h-[26px] px-4 bg-surface-880 shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-dim">v0.1.0</span>
          {currentTask && (
            <>
              <span className="text-xs text-text-dim">·</span>
              <span className="text-xs text-text-muted">
                {currentTask.status === 'running'
                  ? '处理中'
                  : currentTask.status === 'review'
                    ? '待审阅'
                    : currentTask.status}
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-1.5 h-1.5 rounded-full bg-functional-success" />
          <span className="text-xs text-text-dim">就绪</span>
        </div>
      </footer>

      <SettingsModal />
    </div>
  )
}
