import { useEffect, useState, useCallback, useRef } from 'react'
import { useTaskStore } from '../store/useTaskStore'
import { useProjectStore } from '../modules/filesystem'
import { useSettingsStore } from '../modules/ai'
import { Button, message, Progress, Tag, Steps } from 'antd'
import {
  ArrowLeft, X, Film, AlertCircle, Clock,
  Upload, Music, FileText, Brain, Scissors, Zap, Languages,
  Sparkles, Loader2
} from 'lucide-react'
import { formatDuration, formatFileSize } from '@shared/utils/timecode'
import { SplitPane } from '../components/SplitPane'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

/** 7 个分析阶段，key 对应后端 stage */
const ANALYSIS_STAGES = [
  { key: 'uploading', title: '读取视频文件', icon: <Upload className="w-4 h-4" />, description: '加载并解析视频文件' },
  { key: 'extracting_audio', title: '提取音频轨道', icon: <Music className="w-4 h-4" />, description: '从视频中分离音频数据' },
  { key: 'transcribing', title: '语音转写', icon: <FileText className="w-4 h-4" />, description: 'AI 语音识别生成文字' },
  { key: 'analyzing', title: '语义分段分析', icon: <Brain className="w-4 h-4" />, description: 'Agent Step 1: 分析内容结构与语义' },
  { key: 'generating_clips', title: '生成切片候选', icon: <Scissors className="w-4 h-4" />, description: 'Agent Step 2: 识别精彩片段并评分' },
  { key: 'generating_summary', title: '生成精华版', icon: <Zap className="w-4 h-4" />, description: 'Agent Step 3: 压缩为核心内容' },
  { key: 'generating_subtitles', title: '生成字幕', icon: <Languages className="w-4 h-4" />, description: 'Agent Step 4: 生成多语言字幕' }
]

/** 日志消息类型 */
interface LogMsg {
  id: string
  content: string
  timestamp: number
  stageIndex: number
  isAgentStep?: boolean
  agentStep?: number
  agentStepTitle?: string
  isError?: boolean
  // 工具调用标记
  isToolCall?: boolean
  toolName?: string
  toolStatus?: 'start' | 'end' | 'error'
  toolDetail?: string
}

// ============================================================
// 主组件
// ============================================================

export function ProcessingPage() {
  const { currentTask, setCurrentPage, updateTask, addTaskToHistory, setRunningTask, removeRunningTask } = useTaskStore()
const { addChildToVideo, clearVideoChildren, projectFiles } = useProjectStore()
  const { settings } = useSettingsStore()

  const [logMessages, setLogMessages] = useState<LogMsg[]>([])
  const [analyzing, setAnalyzing] = useState(false)
  const [currentStageIndex, setCurrentStageIndex] = useState(-1)
  const [elapsedTime, setElapsedTime] = useState(0)
  const [stageProgress, setStageProgress] = useState(0)
  const [streamingText, setStreamingText] = useState<string>('')
  const aiLogScrollRef = useRef<HTMLDivElement>(null)
  const startTimeRef = useRef<number>(Date.now())
  const timerRef = useRef<ReturnType<typeof setInterval>>()
  const startedRef = useRef(false)
  const finishedRef = useRef(false)
  const treeBuiltRef = useRef(false)

  const msgIdRef = useRef(0)
  const genMsgId = () => `msg-${++msgIdRef.current}`
  const currentStageIndexRef = useRef(-1)
  const logMessagesRef = useRef<LogMsg[]>([])

  const addLogMessage = useCallback((content: string, extra?: Partial<LogMsg>) => {
    // 去重：相同内容 + 相同 stageIndex 且时间差 < 500ms 视为重复
    const prev = logMessagesRef.current
    if (prev.length > 0) {
      const last = prev[prev.length - 1]
      if (last.content === content && last.stageIndex === currentStageIndexRef.current && Date.now() - last.timestamp < 500) {
        return last.id
      }
    }

    const msg: LogMsg = {
      id: genMsgId(),
      content,
      timestamp: Date.now(),
      stageIndex: currentStageIndexRef.current,
      ...extra
    }
    setLogMessages((prev) => {
      const next = [...prev, msg]
      logMessagesRef.current = next
      return next
    })
    return msg.id
  }, [])

  // 计时器
  useEffect(() => {
    if (analyzing) {
      startTimeRef.current = Date.now()
      timerRef.current = setInterval(() => {
        setElapsedTime(Math.floor((Date.now() - startTimeRef.current) / 1000))
      }, 1000)
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [analyzing])

  // AI 日志自动滚动到底部
  useEffect(() => {
    if (aiLogScrollRef.current) {
      requestAnimationFrame(() => {
        aiLogScrollRef.current!.scrollTop = aiLogScrollRef.current!.scrollHeight
      })
    }
  }, [logMessages.length, streamingText])

  // 监听 IPC 进度 & 启动任务
  useEffect(() => {
    if (!currentTask) return

    console.log('[ProcessingPage] useEffect triggered for task:', currentTask.id, 'status:', currentTask.status)

    // 每次 task id 变化时重置所有状态，确保重新分析能正确启动
    startedRef.current = false
    finishedRef.current = false
    treeBuiltRef.current = false
    currentStageIndexRef.current = -1
    msgIdRef.current = 0
    logMessagesRef.current = []
    setLogMessages([])
    setCurrentStageIndex(-1)
    setStageProgress(0)
    setElapsedTime(0)

    if (!electronAPI) {
      addLogMessage('Electron API 不可用，请确保在 Electron 环境中运行。', { isError: true })
      return
    }

    setAnalyzing(true)

    const handleProgressUpdate = (progress: any) => {
      const idx = progress.stageIndex
      const pct = progress.stageProgress

      setCurrentStageIndex(idx)
      currentStageIndexRef.current = idx
      setStageProgress(pct)

      if (progress.stage === 'ready' && !finishedRef.current) {
        finishedRef.current = true
        setAnalyzing(false)
        addLogMessage('AI Agent 分析全部完成！正在导出视频切片...')
      }
    }

    const finishWithTask = (task: any) => {
      if (!task || treeBuiltRef.current) return
      treeBuiltRef.current = true

      // 从 runningTasks Map 中移除（任务已完成）
      if (task.id) removeRunningTask(task.id)

      // 检测 AI 分析是否完全降级
      if (task.aiDegraded) {
        addLogMessage('🚨 AI 分析完全失败！生成的切片为降级结果（整个视频作为单一片段），请检查 API Key 和网络连接后重新分析。', { isError: true })
        message.warning({
          content: 'AI 分析失败：所有切片步骤均降级，请在设置中检查 API Key 是否有效',
          duration: 8
        })
      }

      // 将分析日志保存到 task，以便在 ResultsPage 中展示
      task.aiLogs = logMessagesRef.current.map((msg) => ({
        id: msg.id,
        content: msg.content,
        timestamp: msg.timestamp,
        stageIndex: msg.stageIndex,
        ...(msg.isAgentStep && { isAgentStep: msg.isAgentStep, agentStep: msg.agentStep, agentStepTitle: msg.agentStepTitle }),
        ...(msg.isError && { isError: msg.isError }),
        ...(msg.isToolCall && { isToolCall: msg.isToolCall, toolName: msg.toolName, toolStatus: msg.toolStatus, toolDetail: msg.toolDetail })
      }))

      updateTask(task)
      addTaskToHistory(task)

      if (task.result && task.videoMeta) {
        const videoNode = projectFiles.find(
          (f: any) => f.path === task.videoMeta.filePath
        )
        if (videoNode) {
          const now = Date.now()

          // 重新分析时先清除视频的旧子节点，避免重复
          clearVideoChildren(videoNode.id)

          // 直接将切片/精华版/转写文本添加为视频的子节点
          if (task.result.clips) {
            task.result.clips.forEach((clip: any) => {
              addChildToVideo(videoNode.id, {
                id: `clip-${clip.id}`,
                name: clip.title,
                type: 'clip',
                path: clip.filePath || '',
                duration: clip.duration,
                startTime: clip.startTime,
                endTime: clip.endTime,
                status: clip.filePath ? 'done' : 'pending',
                createdAt: now
              })
            })
          }
          if (task.result.summary && task.result.summary.length > 0) {
            const totalDuration = task.result.summary.reduce(
              (sum: number, s: any) => sum + s.duration,
              0
            )
            const firstSeg = task.result.summary[0]
            const lastSeg = task.result.summary[task.result.summary.length - 1]
            addChildToVideo(videoNode.id, {
              id: `summary-${task.id}`,
              name: `精华版 (${Math.round(totalDuration / 60)}分钟)`,
              type: 'summary',
              path: firstSeg.filePath || '',
              duration: totalDuration,
              startTime: firstSeg.startTime,
              endTime: lastSeg.endTime,
              status: firstSeg.filePath ? 'done' : 'pending',
              createdAt: now
            })
          }
          if (task.transcriptPaths?.txt) {
            addChildToVideo(videoNode.id, {
              id: `transcript-${task.id}`,
              name: '转写文本',
              type: 'subtitle',
              path: task.transcriptPaths.txt,
              status: 'done',
              createdAt: now
            })
          }
        }
      }

      addLogMessage('视频切片导出完成！即将跳转到结果页面...')
      setTimeout(() => setCurrentPage('results'), 1500)
    }

    // IPC 监听器
    const unsubProgress = electronAPI.onTaskProgress((taskId: string, progress: any) => {
      if (taskId !== currentTask.id) return
      handleProgressUpdate(progress)
      if (progress.stageProgress >= 100 && progress.stageIndex < ANALYSIS_STAGES.length) {
        addLogMessage(`${ANALYSIS_STAGES[progress.stageIndex]?.title || '阶段'} — ${progress.message}`)
      }
    })

    let unsubComplete: (() => void) | undefined
    if (electronAPI.onTaskComplete) {
      unsubComplete = electronAPI.onTaskComplete((taskId: string, task: any) => {
        if (taskId !== currentTask.id) return
        console.log('[ProcessingPage] TASK_COMPLETE received, building tree...')
        finishWithTask(task)
      })
    }

    let unsubError: (() => void) | undefined
    if (electronAPI.onTaskError) {
      unsubError = electronAPI.onTaskError((taskId: string, errorMsg: string) => {
        if (taskId !== currentTask.id) return
        addLogMessage(`${errorMsg}`, { isError: true })
        setAnalyzing(false)
      })
    }

    let unsubLog: (() => void) | undefined
    if (electronAPI.onTaskLog) {
      unsubLog = electronAPI.onTaskLog((taskId: string, msg: string) => {
        if (taskId !== currentTask.id) return

        // 解析 [TOOL:status] 格式的工具调用日志
        const toolMatch = msg.match(/^\[TOOL:(start|end|error)\]\s*(.+?)(?:\s*\|\s*(.+))?$/)
        if (toolMatch) {
          addLogMessage(msg, {
            isToolCall: true,
            toolStatus: toolMatch[1] as 'start' | 'end' | 'error',
            toolName: toolMatch[2].trim(),
            toolDetail: toolMatch[3]?.trim()
          })
          return
        }

        // 解析 Agent Step
        const stepMatch = msg.match(/Agent Step (\d)\/\d:\s*(.+?)(?:\*\*)?$/)
        if (stepMatch) {
          setStreamingText('') // 新步骤开始，清空上一步的流式文本
          addLogMessage(msg, {
            isAgentStep: true,
            agentStep: parseInt(stepMatch[1]),
            agentStepTitle: stepMatch[2].replace(/\*\*/g, '')
          })
        } else {
          addLogMessage(msg)
        }
      })
    }

    // 监听 AI 流式文本（实时 token）
    let unsubLogStream: (() => void) | undefined
    if (electronAPI.onTaskLogStream) {
      unsubLogStream = electronAPI.onTaskLogStream((taskId: string, _chunk: string, fullText: string) => {
        if (taskId !== currentTask.id) return
        setStreamingText(fullText)
      })
    }

    // 启动任务
    if (!startedRef.current) {
      startedRef.current = true
      console.log('[ProcessingPage] Starting task:', currentTask.id, 'status:', currentTask.status)
      addLogMessage('AI Agent 开始处理视频，依次执行：语义分析 → 智能切片 → 精华编排 → 字幕生成')

      // 注册到 runningTasks Map，让后台追踪
      setRunningTask(currentTask)

      const startPipeline = async () => {
        try {
          if (electronAPI.syncSettings) {
            console.log('[ProcessingPage] Syncing settings before start...')
            await electronAPI.syncSettings(settings)
          }
          console.log('[ProcessingPage] Calling startTask:', currentTask.id)
          const result = await electronAPI.startTask(currentTask.id)
          console.log('[ProcessingPage] startTask returned:', result?.id, result?.status)
          addLogMessage('任务已提交到 Agent 处理引擎')
        } catch (err: any) {
          console.error('[ProcessingPage] startTask FAILED:', err)
          addLogMessage(`启动失败: ${err.message}`, { isError: true })
          setAnalyzing(false)
        }
      }
      startPipeline()
    } else {
      console.warn('[ProcessingPage] Task already started, skipping. startedRef:', startedRef.current)
    }

    // 轮询后备
    const pollIntervalRef = setInterval(async () => {
      try {
        const task = electronAPI.pollTaskProgress
          ? await electronAPI.pollTaskProgress(currentTask.id)
          : await electronAPI.getTask(currentTask.id)
        if (!task || !task.progress) return
        handleProgressUpdate(task.progress)
        if (task.progress.stage === 'ready' && task.result && !treeBuiltRef.current) {
          // 放宽条件：只要有 result 就触发跳转，不必等文件全部导出
          const hasFiles = task.result.clips?.some((c: any) => c.filePath) || false
          if (hasFiles || task.status === 'review' || task.status === 'exported' || task.status === 'running') {
            console.log('[ProcessingPage] Poll fallback: building tree... status:', task.status, 'hasFiles:', hasFiles)
            finishWithTask(task)
          }
        }
      } catch (_err) {
        // ignore
      }
    }, 1000)

    return () => {
      if (unsubProgress) unsubProgress()
      if (unsubComplete) unsubComplete()
      if (unsubError) unsubError()
      if (unsubLog) unsubLog()
      if (unsubLogStream) unsubLogStream()
      clearInterval(pollIntervalRef)
    }
  }, [currentTask?.id])

  const handleCancel = async () => {
    if (currentTask && electronAPI) {
      await electronAPI.cancelTask(currentTask.id)
      removeRunningTask(currentTask.id)
    }
    updateTask({ status: 'cancelled' })
    setCurrentPage('import')
    message.info('任务已取消')
  }

  if (!currentTask) {
    return (
      <div className="h-full flex items-center justify-center bg-surface-850 rounded-lg">
        <div className="text-center">
          <Film className="w-8 h-8 text-text-dim mx-auto mb-3 opacity-40" />
          <p className="text-sm text-text-muted">任务数据加载中...</p>
          <button
            onClick={() => setCurrentPage('import')}
            className="mt-3 text-xs text-brand-blue hover:underline cursor-pointer bg-transparent border-none"
          >
            返回导入
          </button>
        </div>
      </div>
    )
  }

  const { videoMeta } = currentTask
  const overallProgress = currentStageIndex >= 0
    ? Math.round(((currentStageIndex + (stageProgress / 100)) / ANALYSIS_STAGES.length) * 100)
    : 0

  const formatElapsed = (seconds: number) => {
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return m > 0 ? `${m}分${s}秒` : `${s}秒`
  }

  const currentStage = currentStageIndex >= 0 ? ANALYSIS_STAGES[currentStageIndex] : null

  return (
    <SplitPane
      direction="horizontal"
      defaultSize={420}
      minSize={280}
      maxSize={600}
      gutterSize={7}
      reversed
      className="h-full bg-surface-900"
      first={
        /* 右侧：AI Agent 面板（常驻） */
        <div className="h-full flex flex-col bg-surface-850 rounded-lg">
          {/* 面板头部 */}
          <div className="flex items-center justify-between px-4 h-10 border-b border-[#2a2a2a] shrink-0">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-md bg-brand-gradient flex items-center justify-center">
                <Sparkles className="w-3 h-3 text-white" />
              </div>
              <span className="text-xs font-medium text-text-primary">AI Agent</span>
              <span className="text-2xs text-text-dim">
                {analyzing ? '分析中...' : '完成'}
              </span>
            </div>
            {analyzing && (
              <div className="flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 text-brand-blue animate-spin" />
                <span className="text-2xs text-brand-blue">Thinking</span>
              </div>
            )}
          </div>

          {/* 当前阶段标题 */}
          {currentStage && (
            <div className="px-4 py-2.5 border-b border-[#2a2a2a] shrink-0 bg-surface-800/50">
              <div className="flex items-center gap-2">
                {analyzing ? (
                  <Loader2 className="w-3.5 h-3.5 text-brand-blue animate-spin shrink-0" />
                ) : (
                  <div className="w-3.5 h-3.5 rounded-full bg-functional-success flex items-center justify-center shrink-0">
                    <svg className="w-2 h-2 text-white" viewBox="0 0 12 12" fill="none"><path d="M10 3L4.5 8.5L2 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
                  </div>
                )}
                <span className="text-xs font-medium text-text-primary">{currentStage.title}</span>
                <span className="text-2xs text-text-dim ml-auto">
                  {currentStageIndex + 1}/{ANALYSIS_STAGES.length}
                </span>
              </div>
              <p className="text-2xs text-text-muted mt-1 ml-5.5">{currentStage.description}</p>
            </div>
          )}

          {/* Agent 步骤时间线（简洁） */}
          <div className="px-4 py-3 shrink-0 border-b border-[#2a2a2a]">
            <Steps
              direction="vertical"
              size="small"
              current={currentStageIndex >= 3 ? currentStageIndex - 3 : -1}
              status={analyzing ? 'process' : 'finish'}
              items={[
                { key: 'step1', title: '语义理解与内容大纲', description: 'Agent Step 1' },
                { key: 'step2', title: '智能切片生成', description: 'Agent Step 2' },
                { key: 'step3', title: '精华版编排', description: 'Agent Step 3' },
                { key: 'step4', title: '字幕生成', description: 'Agent Step 4' }
              ].map((step, idx) => {
                const agentStageBase = 3 // Agent steps 从第 4 个阶段开始 (index 3)
                const isCompleted = (currentStageIndex > agentStageBase + idx) || (!analyzing && currentStageIndex >= agentStageBase)
                const isCurrent = currentStageIndex === agentStageBase + idx && analyzing

                return {
                  title: (
                    <span className={`text-xs ${
                      isCurrent ? 'text-text-primary font-medium' :
                      isCompleted ? 'text-text-secondary' : 'text-text-dim'
                    }`}>
                      {step.title}
                    </span>
                  ),
                  description: (
                    <span className={`text-2xs ${
                      isCurrent ? 'text-brand-blue' :
                      isCompleted ? 'text-functional-success' : 'text-text-dim'
                    }`}>
                      {isCompleted ? '完成' : isCurrent ? '执行中...' : step.description}
                    </span>
                  ),
                  icon: isCurrent ? (
                    <Loader2 className="w-3.5 h-3.5 text-brand-blue animate-spin" />
                  ) : undefined,
                  status: isCompleted ? 'finish' as const : isCurrent ? 'process' as const : 'wait' as const
                }
              })}
            />
          </div>

          {/* AI 分析实时日志 */}
          <div ref={aiLogScrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-1">
            {logMessages.filter(m => m.stageIndex >= 3 || m.isAgentStep).length === 0 && !streamingText && (
              <div className="flex flex-col items-center justify-center py-8 text-text-dim">
                <p className="text-2xs">等待 AI 分析开始...</p>
              </div>
            )}

            {logMessages
              .filter(m => m.stageIndex >= 3 || m.isAgentStep || m.isToolCall)
              .map((msg) => (
                <div
                  key={msg.id}
                  className={`text-2xs leading-relaxed ${
                    msg.isError ? 'text-functional-error' :
                    msg.isAgentStep ? 'text-brand-blue font-medium' :
                    msg.isToolCall ? 'text-text-dim' :
                    'text-text-muted'
                  }`}
                >
                  {msg.isToolCall ? (
                    <span>
                      {msg.toolStatus === 'start' ? '🔧' : msg.toolStatus === 'end' ? '✅' : '❌'}
                      {' '}{msg.toolName}{msg.toolDetail ? ` · ${msg.toolDetail}` : ''}
                    </span>
                  ) : (
                    <span>{msg.content.replace(/\*\*/g, '').replace(/[🤖⚡📝🎬🔧✅❌🎯📊🔍💡]/g, '').trim()}</span>
                  )}
                </div>
              ))
            }

            {/* 流式文本输出 */}
            {streamingText && analyzing && (
              <div className="mt-2 p-2.5 rounded-md bg-surface-800/60 border border-[#2a2a2a]">
                <pre className="text-2xs text-text-secondary whitespace-pre-wrap break-words leading-relaxed font-sans m-0 max-h-48 overflow-y-auto">
                  {streamingText.length > 500
                    ? '...' + streamingText.slice(-500)
                    : streamingText}
                  <span className="inline-block w-1 h-3 bg-brand-blue ml-0.5 animate-pulse" />
                </pre>
              </div>
            )}
          </div>
        </div>
      }
      second={
        /* 左侧：进度面板 */
        <div className="h-full flex flex-col overflow-hidden bg-surface-850 rounded-lg">
          {/* 顶部操作栏 */}
          <div className="flex items-center justify-between px-5 h-10 border-b border-[#2a2a2a] shrink-0">
            <button
              onClick={() => setCurrentPage('import')}
              className="flex items-center gap-2 text-sm text-text-muted hover:text-text-primary cursor-pointer bg-transparent border-none transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              返回
            </button>
            <div className="flex items-center gap-3">
              {analyzing && (
                <Tag color="processing" className="text-xs m-0">
                  Agent 分析中
                </Tag>
              )}
              <Button
                type="text"
                danger
                size="small"
                icon={<X className="w-4 h-4" />}
                onClick={handleCancel}
              >
                取消
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* API Key 警告 */}
            {!settings.llm.apiKey.trim() && (
              <div className="flex items-center gap-3 px-4 py-3 rounded-lg bg-functional-warning/6">
                <AlertCircle className="w-4 h-4 text-functional-warning shrink-0" />
                <span className="text-sm text-functional-warning">
                  未配置 API Key — 请在设置中配置 MiniMax API Key 以启用 AI 分析
                </span>
              </div>
            )}

            {/* 视频信息 */}
            <div className="flex items-center gap-4 pb-4 border-b border-[#2a2a2a]">
              <div className="w-14 h-9 rounded-md flex items-center justify-center bg-surface-800">
                <Film className="w-4 h-4 text-text-muted" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-text-primary truncate">{videoMeta.fileName}</p>
                <div className="flex items-center gap-4 mt-0.5">
                  <span className="text-xs text-text-muted">{formatDuration(videoMeta.duration)}</span>
                  <span className="text-xs text-text-muted">{videoMeta.width}×{videoMeta.height}</span>
                  <span className="text-xs text-text-muted">{formatFileSize(videoMeta.fileSize)}</span>
                </div>
              </div>
              {analyzing && (
                <div className="text-right shrink-0">
                  <div className="flex items-center gap-1.5 text-xs text-text-muted">
                    <Clock className="w-3.5 h-3.5" />
                    {formatElapsed(elapsedTime)}
                  </div>
                </div>
              )}
            </div>

            {/* 总进度条 */}
            <div className="pb-4 border-b border-[#2a2a2a]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-text-primary">Agent 总体进度</span>
                <span className="text-sm font-medium text-brand-blue">{analyzing ? `${overallProgress}%` : '100%'}</span>
              </div>
              <Progress
                percent={analyzing ? overallProgress : 100}
                showInfo={false}
                strokeColor={{
                  '0%': '#29CCFF',
                  '100%': '#1FB8E8'
                }}
                trailColor="var(--color-surface-700)"
                size={['100%', 6]}
              />
              <p className="text-xs text-text-muted mt-2">
                {analyzing
                  ? `${currentStageIndex + 1}/${ANALYSIS_STAGES.length} — ${ANALYSIS_STAGES[currentStageIndex]?.title || '准备中'}`
                  : '分析完成'
                }
              </p>
            </div>

            {/* 处理阶段 */}
            <div>
              <h4 className="text-sm font-medium text-text-primary mb-4">处理阶段</h4>
              <Steps
                direction="vertical"
                size="small"
                current={currentStageIndex}
                status={analyzing ? 'process' : 'finish'}
                items={ANALYSIS_STAGES.map((stage, idx) => {
                  const isCompleted = idx < currentStageIndex || (!analyzing && currentStageIndex >= 0)
                  const isCurrent = idx === currentStageIndex && analyzing

                  return {
                    title: (
                      <span className={`text-xs ${
                        isCurrent ? 'text-text-primary font-medium' :
                        isCompleted ? 'text-text-secondary' : 'text-text-dim'
                      }`}>
                        {stage.title}
                      </span>
                    ),
                    description: isCurrent ? (
                      <span className="text-2xs text-brand-blue">{stage.description}</span>
                    ) : isCompleted ? (
                      <span className="text-2xs text-functional-success">完成</span>
                    ) : undefined,
                    icon: isCurrent ? (
                      <Loader2 className="w-3.5 h-3.5 text-brand-blue animate-spin" />
                    ) : undefined,
                    status: isCompleted ? 'finish' as const : isCurrent ? 'process' as const : 'wait' as const
                  }
                })}
              />
            </div>
          </div>
        </div>
      }
    />
  )
}
