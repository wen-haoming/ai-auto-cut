import { useState, useRef, useEffect, useCallback } from 'react'
import { Tabs, Button, message, Progress } from 'antd'
import { RefreshCw, Download, MessageSquare, FileText, Sparkles, Loader2, Brain, X,
  Upload, Music, Scissors, Zap, Languages, FolderOpen, AlertCircle, CheckCircle2, ChevronRight, Wrench
} from 'lucide-react'
import { AIChatPanel } from '../../ai/components/AIChatPanel'
import { useTaskStore } from '../../../store/useTaskStore'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

/** 7 个分析阶段 */
const ANALYSIS_STAGES = [
  { key: 'uploading', title: '读取视频文件', icon: Upload, description: '加载并解析视频文件' },
  { key: 'extracting_audio', title: '提取音频轨道', icon: Music, description: '从视频中分离音频数据' },
  { key: 'transcribing', title: '语音转写', icon: FileText, description: 'AI 语音识别生成文字' },
  { key: 'analyzing', title: '语义分段分析', icon: Brain, description: 'Agent Step 1: 分析内容结构与语义' },
  { key: 'generating_clips', title: '生成切片候选', icon: Scissors, description: 'Agent Step 2: 识别精彩片段并评分' },
  { key: 'generating_summary', title: '生成精华版', icon: Zap, description: 'Agent Step 3: 压缩为核心内容' },
  { key: 'generating_subtitles', title: '生成字幕', icon: Languages, description: 'Agent Step 4: 生成多语言字幕' }
]

/** 日志消息类型 */
export interface LogMsg {
  id: string
  content: string
  timestamp: number
  stageIndex: number
  isAgentStep?: boolean
  agentStep?: number
  agentStepTitle?: string
  isError?: boolean
  isToolCall?: boolean
  toolName?: string
  toolStatus?: 'start' | 'end' | 'error'
  toolDetail?: string
}

interface RightPanelProps {
  /** AI 分析面板渲染函数 */
  aiAnalysisPanel: React.ReactNode
  /** 导出按钮点击回调 */
  onExportClick: () => void
  /** 是否正在分析中 */
  isAnalyzing?: boolean
  /** 分析进度：当前阶段索引 */
  currentStageIndex?: number
  /** 分析进度：当前阶段进度百分比 */
  stageProgress?: number
  /** 分析日志消息 */
  logMessages?: LogMsg[]
  /** 流式文本输出 */
  streamingText?: string
  /** 取消分析回调 */
  onCancelAnalysis?: () => void
}

export function RightPanel({
  aiAnalysisPanel,
  onExportClick,
  isAnalyzing = false,
  currentStageIndex = -1,
  stageProgress = 0,
  logMessages = [],
  streamingText = '',
  onCancelAnalysis
}: RightPanelProps) {
  const { currentTask } = useTaskStore()
  const [activeTab, setActiveTab] = useState('chat')
  const aiLogScrollRef = useRef<HTMLDivElement>(null)

  // 分析中时自动切换到分析 tab
  useEffect(() => {
    if (isAnalyzing) {
      setActiveTab('analysis')
    }
  }, [isAnalyzing])

  // AI 日志自动滚动到底部
  useEffect(() => {
    if (aiLogScrollRef.current) {
      requestAnimationFrame(() => {
        aiLogScrollRef.current!.scrollTop = aiLogScrollRef.current!.scrollHeight
      })
    }
  }, [logMessages.length, streamingText])

  const handleReanalyze = async () => {
    if (!currentTask) return
    const store = useTaskStore.getState()
    const config = currentTask.config || store.taskConfig
    const videoPath = currentTask.videoMeta?.filePath
    if (!videoPath) {
      message.error('视频路径不可用，无法重新分析')
      return
    }
    try {
      message.loading({ content: '正在创建分析任务...', key: 'reanalyze', duration: 0 })
      const newTask = await electronAPI.createTask(videoPath, config)
      if (!newTask || !newTask.id) {
        message.error({ content: '创建任务失败：返回结果为空', key: 'reanalyze' })
        return
      }
      message.destroy('reanalyze')
      store.setCurrentTask(newTask)
      store.setCurrentPage('results')
    } catch (err: any) {
      message.error({ content: `重新分析失败: ${err.message}`, key: 'reanalyze' })
    }
  }

  const overallProgress = currentStageIndex >= 0
    ? Math.round(((currentStageIndex + (stageProgress / 100)) / ANALYSIS_STAGES.length) * 100)
    : 0

  const currentStage = currentStageIndex >= 0 ? ANALYSIS_STAGES[currentStageIndex] : null

  // 分析中的实时面板
  const analysisLivePanel = (
    <div className="flex flex-col flex-1 overflow-hidden">
      {/* 进度概览 */}
      <div className="px-4 py-3 border-b border-[#2a2a2a] shrink-0">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-text-primary">分析进度</span>
          <span className="text-xs font-medium text-brand-blue">{overallProgress}%</span>
        </div>
        <Progress
          percent={overallProgress}
          showInfo={false}
          strokeColor={{ '0%': '#29CCFF', '100%': '#1FB8E8' }}
          trailColor="var(--color-surface-700)"
          size={['100%', 4]}
        />
        {currentStage && (
          <p className="text-2xs text-text-muted mt-1.5">
            {currentStageIndex + 1}/{ANALYSIS_STAGES.length} — {currentStage.title}
          </p>
        )}
      </div>

      {/* 当前阶段标题 */}
      {currentStage && (
        <div className="px-4 py-2 border-b border-[#2a2a2a] shrink-0 bg-surface-800/50">
          <div className="flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 text-brand-blue animate-spin shrink-0" />
            <span className="text-xs font-medium text-text-primary">{currentStage.title}</span>
          </div>
          <p className="text-2xs text-text-muted mt-1 ml-5.5">{currentStage.description}</p>
        </div>
      )}

      {/* 实时日志 */}
      <div ref={aiLogScrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-1.5">
        {logMessages.filter(m => m.stageIndex === currentStageIndex || m.isAgentStep).length === 0 && !streamingText && (
          <div className="flex flex-col items-center justify-center py-8 text-text-dim">
            <p className="text-2xs">等待 AI 分析开始...</p>
          </div>
        )}

        {logMessages
          .filter(m => m.stageIndex === currentStageIndex)
          .map((msg) => (
            <div
              key={msg.id}
              className={`text-2xs leading-relaxed ${
                msg.isError ? 'text-functional-error' :
                msg.isAgentStep ? 'text-brand-blue font-medium' :
                msg.isToolCall ? 'text-text-muted' :
                'text-text-secondary'
              }`}
            >
              {msg.isToolCall ? (
                <div className="flex items-center gap-1.5 py-0.5">
                  <span className="shrink-0">
                    {msg.toolStatus === 'start' ? '⏳' : msg.toolStatus === 'end' ? '✅' : '❌'}
                  </span>
                  <span className="font-mono">{msg.toolName}</span>
                  {msg.toolDetail && <span className="text-text-dim">· {msg.toolDetail}</span>}
                </div>
              ) : msg.isAgentStep ? (
                <div className="flex items-center gap-2 py-1 mt-1 mb-0.5">
                  <div className="w-4 h-4 rounded-full bg-brand-blue/15 flex items-center justify-center shrink-0">
                    <span className="text-[10px] font-bold text-brand-blue">{msg.agentStep}</span>
                  </div>
                  <span className="text-xs font-medium text-brand-blue">{msg.agentStepTitle}</span>
                </div>
              ) : (
                <span>{msg.content.replace(/\*\*/g, '').replace(/[🤖⚡📝🎬🔧✅❌🎯📊🔍💡]/g, '').trim()}</span>
              )}
            </div>
          ))
        }

        {/* 流式文本输出 */}
        {streamingText && (
          <div className="mt-2 p-2.5 rounded-md bg-surface-800/60 border border-[#2a2a2a]">
            <pre className="text-2xs text-text-secondary whitespace-pre-wrap break-words leading-relaxed font-sans m-0 max-h-[60vh] overflow-y-auto">
              {streamingText.length > 800
                ? '...' + streamingText.slice(-800)
                : streamingText}
              <span className="inline-block w-1 h-3 bg-brand-blue ml-0.5 animate-pulse" />
            </pre>
          </div>
        )}
      </div>
    </div>
  )

  const tabItems = [
    {
      key: 'chat',
      label: (
        <span className="flex items-center gap-1">
          <MessageSquare className="w-3 h-3" />
          AI Chat
        </span>
      ),
      children: <AIChatPanel />
    },
    {
      key: 'analysis',
      label: (
        <span className="flex items-center gap-1">
          <FileText className="w-3 h-3" />
          {isAnalyzing ? '分析进度' : '分析日志'}
        </span>
      ),
      children: isAnalyzing ? analysisLivePanel : aiAnalysisPanel
    }
  ]

  return (
    <div className="flex flex-col h-full overflow-hidden bg-surface-850 rounded-lg">
      {/* 顶部操作栏 */}
      <div className="flex items-center justify-between px-3 h-8 shrink-0 border-b border-surface-800">
        <div className="flex items-center gap-2">
          {isAnalyzing && (
            <>
              <div className="w-5 h-5 rounded-md bg-brand-gradient flex items-center justify-center">
                <Sparkles className="w-3 h-3 text-white" />
              </div>
              <span className="text-xs font-medium text-text-primary">AI Agent</span>
              <Loader2 className="w-3 h-3 text-brand-blue animate-spin" />
              <span className="text-2xs text-brand-blue">分析中</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {isAnalyzing ? (
            <Button
              type="text"
              danger
              size="small"
              icon={<X className="w-3 h-3" />}
              onClick={onCancelAnalysis}
            >
              取消
            </Button>
          ) : (
            <>
              <Button
                size="small"
                icon={<RefreshCw className="w-3 h-3" />}
                className="flex items-center gap-1 text-2xs"
                onClick={handleReanalyze}
              >
                重新分析
              </Button>
              <button
                onClick={onExportClick}
                className="btn-primary px-3 py-1 flex items-center gap-1 text-xs"
              >
                <Download className="w-3 h-3" />
                导出
              </button>
            </>
          )}
        </div>
      </div>

      {/* Tab 内容 */}
      <div className="flex-1 overflow-hidden">
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={tabItems}
          size="small"
          className="h-full [&_.ant-tabs-content]:h-full [&_.ant-tabs-tabpane]:h-full [&_.ant-tabs-tabpane]:overflow-hidden [&_.ant-tabs-nav]:px-3"
        />
      </div>
    </div>
  )
}
