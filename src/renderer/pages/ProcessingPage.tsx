import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { useTaskStore } from '../store/useTaskStore'
import { useProjectStore } from '../store/useProjectStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { Button, message, Progress, Tag, Steps } from 'antd'
import { ThoughtChain, Bubble } from '@ant-design/x'
import type { ThoughtChainItem } from '@ant-design/x'
import {
  ArrowLeft, X, Film, AlertCircle, Clock,
  Upload, Music, FileText, Brain, Scissors, Zap, Languages,
  Sparkles, Loader2, Wrench, CheckCircle2, XCircle
} from 'lucide-react'
import { formatDuration, formatFileSize } from '@shared/utils/timecode'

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
// Markdown / JSON 渲染辅助
// ============================================================

/** 简单的 JSON 高亮渲染 */
function highlightJSON(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"([^"]+)"(?=\s*:)/g, '<span class="json-key">"$1"</span>')
    .replace(/:\s*"([^"]*?)"/g, ': <span class="json-string">"$1"</span>')
    .replace(/:\s*(-?\d+\.?\d*)/g, ': <span class="json-number">$1</span>')
    .replace(/:\s*(true|false)/g, ': <span class="json-boolean">$1</span>')
    .replace(/:\s*(null)/g, ': <span class="json-null">$1</span>')
    .replace(/([[\]{}])/g, '<span class="json-bracket">$1</span>')
}

/** 检测文本中是否包含 JSON 片段 */
function detectAndRenderJSON(text: string): { hasJSON: boolean; before: string; json: string; after: string } {
  const firstBrace = text.search(/[\[{]/)
  if (firstBrace === -1) return { hasJSON: false, before: text, json: '', after: '' }

  const openChar = text[firstBrace]
  const closeChar = openChar === '{' ? '}' : ']'
  let depth = 0
  let lastClose = -1

  for (let i = firstBrace; i < text.length; i++) {
    if (text[i] === openChar) depth++
    else if (text[i] === closeChar) {
      depth--
      if (depth === 0) { lastClose = i; break }
    }
  }

  if (lastClose === -1) {
    const jsonPart = text.slice(firstBrace)
    if (jsonPart.length > 50 && (jsonPart.includes('"') && jsonPart.includes(':'))) {
      return { hasJSON: true, before: text.slice(0, firstBrace), json: jsonPart, after: '' }
    }
    return { hasJSON: false, before: text, json: '', after: '' }
  }

  const jsonStr = text.slice(firstBrace, lastClose + 1)
  if (jsonStr.length > 20 && jsonStr.includes(':')) {
    return { hasJSON: true, before: text.slice(0, firstBrace), json: jsonStr, after: text.slice(lastClose + 1) }
  }
  return { hasJSON: false, before: text, json: '', after: '' }
}

// ============================================================
// 工具调用渲染组件
// ============================================================

/** 工具调用条目 */
function ToolCallItem({ name, status, detail }: { name: string; status: 'start' | 'end' | 'error'; detail?: string }) {
  return (
    <div className="flex items-center gap-2 py-1 px-2 rounded-md bg-surface-750/50 my-1">
      <div className="shrink-0">
        {status === 'start' && <Loader2 className="w-3 h-3 text-brand-blue animate-spin" />}
        {status === 'end' && <CheckCircle2 className="w-3 h-3 text-functional-success" />}
        {status === 'error' && <XCircle className="w-3 h-3 text-functional-error" />}
      </div>
      <Wrench className="w-3 h-3 text-text-dim shrink-0" />
      <span className="text-2xs font-medium text-text-secondary">{name}</span>
      {detail && <span className="text-2xs text-text-dim ml-auto truncate max-w-[150px]">{detail}</span>}
    </div>
  )
}

/** LLM 流式输出 Bubble 渲染 */
function LLMStreamBubble({ text, isStreaming }: { text: string; isStreaming: boolean }) {
  const { hasJSON, before, json, after } = detectAndRenderJSON(text)

  if (!hasJSON) {
    return (
      <div className="text-xs text-text-secondary leading-relaxed whitespace-pre-wrap break-words">
        {text}
        {isStreaming && <span className="inline-block w-1.5 h-3 bg-brand-blue ml-0.5 animate-blink-cursor" />}
      </div>
    )
  }

  let formattedJSON = json
  try {
    const parsed = JSON.parse(json)
    formattedJSON = JSON.stringify(parsed, null, 2)
  } catch {
    // 保持原样
  }

  return (
    <div className="space-y-1.5">
      {before.trim() && (
        <p className="text-xs text-text-secondary leading-relaxed whitespace-pre-wrap break-words">
          {before.trim()}
        </p>
      )}
      <div className="code-block-wrapper">
        <div className="code-block-header"><span>JSON</span></div>
        <div className="code-block-content" dangerouslySetInnerHTML={{ __html: highlightJSON(formattedJSON) }} />
      </div>
      {after.trim() && (
        <p className="text-xs text-text-secondary leading-relaxed whitespace-pre-wrap break-words">
          {after.trim()}
        </p>
      )}
      {isStreaming && <span className="inline-block w-1.5 h-3 bg-brand-blue ml-0.5 animate-blink-cursor" />}
    </div>
  )
}

// ============================================================
// 主组件
// ============================================================

export function ProcessingPage() {
  const { currentTask, setCurrentPage, updateTask, addTaskToHistory } = useTaskStore()
  const { addChildToVideo, projectFiles } = useProjectStore()
  const { settings } = useSettingsStore()

  const [logMessages, setLogMessages] = useState<LogMsg[]>([])
  const [streamingText, setStreamingText] = useState<string | undefined>(undefined)
  const [analyzing, setAnalyzing] = useState(false)
  const [currentStageIndex, setCurrentStageIndex] = useState(-1)
  const [elapsedTime, setElapsedTime] = useState(0)
  const [stageProgress, setStageProgress] = useState(0)
  const startTimeRef = useRef<number>(Date.now())
  const timerRef = useRef<ReturnType<typeof setInterval>>()
  const startedRef = useRef(false)
  const finishedRef = useRef(false)
  const treeBuiltRef = useRef(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  const msgIdRef = useRef(0)
  const genMsgId = () => `msg-${++msgIdRef.current}`
  const currentStageIndexRef = useRef(-1)

  const addLogMessage = useCallback((content: string, extra?: Partial<LogMsg>) => {
    const msg: LogMsg = {
      id: genMsgId(),
      content,
      timestamp: Date.now(),
      stageIndex: currentStageIndexRef.current,
      ...extra
    }
    setLogMessages((prev) => [...prev, msg])
    return msg.id
  }, [])

  // 自动滚动到底部
  useEffect(() => {
    if (scrollRef.current) {
      requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop = scrollRef.current.scrollHeight
        }
      })
    }
  }, [logMessages.length, streamingText])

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

  // 监听 IPC 进度 & 启动任务
  useEffect(() => {
    if (!currentTask) return

    if (!electronAPI) {
      addLogMessage('❌ Electron API 不可用，请确保在 Electron 环境中运行。', { isError: true })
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
        setStreamingText(undefined)
        addLogMessage('🎉 AI Agent 分析全部完成！正在导出视频切片...')
      }
    }

    const finishWithTask = (task: any) => {
      if (!task || treeBuiltRef.current) return
      treeBuiltRef.current = true

      updateTask(task)
      addTaskToHistory(task)

      if (task.result && task.videoMeta) {
        const videoNode = projectFiles.find(
          (f: any) => f.path === task.videoMeta.filePath
        )
        if (videoNode) {
          const now = Date.now()
          const timeStr = new Date(now).toLocaleString('zh-CN', {
            month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit'
          })
          const folderChildren: any[] = []

          if (task.result.clips) {
            task.result.clips.forEach((clip: any) => {
              folderChildren.push({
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
            folderChildren.push({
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
            folderChildren.push({
              id: `transcript-${task.id}`,
              name: '转写文本',
              type: 'subtitle',
              path: task.transcriptPaths.txt,
              status: 'done',
              createdAt: now
            })
          }

          addChildToVideo(videoNode.id, {
            id: `folder-${task.id}`,
            name: timeStr,
            type: 'folder',
            path: task.outputDir || '',
            children: folderChildren,
            status: 'done',
            createdAt: now
          })
        }
      }

      addLogMessage('📂 视频切片导出完成！即将跳转到结果页面...')
      setTimeout(() => setCurrentPage('results'), 1500)
    }

    // IPC 监听器
    const unsubProgress = electronAPI.onTaskProgress((taskId: string, progress: any) => {
      if (taskId !== currentTask.id) return
      handleProgressUpdate(progress)
      if (progress.stageProgress >= 100 && progress.stageIndex < ANALYSIS_STAGES.length) {
        addLogMessage(`✅ ${ANALYSIS_STAGES[progress.stageIndex]?.title || '阶段'} — ${progress.message}`)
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
        addLogMessage(`❌ ${errorMsg}`, { isError: true })
        setAnalyzing(false)
        setStreamingText(undefined)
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

    let unsubStream: (() => void) | undefined
    if (electronAPI.onTaskLogStream) {
      unsubStream = electronAPI.onTaskLogStream((taskId: string, _chunk: string, fullText: string) => {
        if (taskId !== currentTask.id) return
        setStreamingText(fullText)
      })
    }

    // 启动任务
    if (!startedRef.current) {
      startedRef.current = true
      addLogMessage('🤖 AI Agent 开始处理视频，依次执行：语义分析 → 智能切片 → 精华编排 → 字幕生成')

      const startPipeline = async () => {
        try {
          if (electronAPI.syncSettings) {
            await electronAPI.syncSettings(settings)
          }
          await electronAPI.startTask(currentTask.id)
          addLogMessage('🚀 任务已提交到 Agent 处理引擎')
        } catch (err: any) {
          addLogMessage(`❌ 启动失败: ${err.message}`, { isError: true })
          setAnalyzing(false)
        }
      }
      startPipeline()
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
          const hasFiles = task.result.clips?.some((c: any) => c.filePath) || false
          if (hasFiles || task.status === 'review' || task.status === 'exported') {
            console.log('[ProcessingPage] Poll fallback: building tree...')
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
      if (unsubStream) unsubStream()
      clearInterval(pollIntervalRef)
    }
  }, [currentTask?.id])

  const handleCancel = async () => {
    if (currentTask && electronAPI) {
      await electronAPI.cancelTask(currentTask.id)
    }
    updateTask({ status: 'cancelled' })
    setCurrentPage('import')
    message.info('任务已取消')
  }

  // ============================================================
  // 将日志消息组织为 ThoughtChain items
  // ============================================================
  const thoughtChainItems = useMemo((): ThoughtChainItem[] => {
    const items: ThoughtChainItem[] = []

    // 按 Agent Step 分组
    type StepGroup = {
      step: number
      title: string
      logs: LogMsg[]
      toolCalls: LogMsg[]
      hasError: boolean
      isActive: boolean
    }

    const steps: StepGroup[] = []
    let currentStep: StepGroup | null = null
    const preLogs: LogMsg[] = [] // Agent Step 之前的日志

    for (const log of logMessages) {
      if (log.isAgentStep && log.agentStep) {
        // 新的 Agent Step 开始
        currentStep = {
          step: log.agentStep,
          title: log.agentStepTitle || `步骤 ${log.agentStep}`,
          logs: [],
          toolCalls: [],
          hasError: false,
          isActive: false
        }
        steps.push(currentStep)
      } else if (currentStep) {
        if (log.isToolCall) {
          currentStep.toolCalls.push(log)
        } else {
          currentStep.logs.push(log)
          if (log.isError) currentStep.hasError = true
        }
      } else {
        preLogs.push(log)
      }
    }

    // 标记最后一个 step 为 active
    if (steps.length > 0 && analyzing) {
      steps[steps.length - 1].isActive = true
    }

    // 预处理日志（Agent 之前的系统消息）
    if (preLogs.length > 0) {
      items.push({
        key: 'init',
        title: (
          <span className="text-xs font-medium text-text-primary">
            🤖 Agent 初始化
          </span>
        ),
        status: steps.length > 0 ? 'success' : (analyzing ? 'pending' : 'success'),
        icon: steps.length > 0
          ? <CheckCircle2 className="w-4 h-4 text-functional-success" />
          : (analyzing ? <Loader2 className="w-4 h-4 text-brand-blue animate-spin" /> : <CheckCircle2 className="w-4 h-4 text-functional-success" />),
        content: (
          <div className="space-y-0.5 mt-1">
            {preLogs.map((log) => (
              <div key={log.id} className="text-2xs text-text-muted leading-relaxed">
                {log.isError ? (
                  <span className="text-functional-error">{log.content}</span>
                ) : (
                  log.content
                )}
              </div>
            ))}
          </div>
        )
      })
    }

    // Agent Steps
    for (const sg of steps) {
      const isLast = sg === steps[steps.length - 1]
      const isCompleted = !sg.isActive || !analyzing
      const hasStreamingInThisStep = isLast && analyzing && streamingText !== undefined

      // 工具调用对 — 合并 start/end
      const toolPairs: { name: string; status: 'start' | 'end' | 'error'; detail?: string }[] = []
      const toolMap = new Map<string, { startDetail?: string; endDetail?: string; status: 'start' | 'end' | 'error' }>()

      for (const tc of sg.toolCalls) {
        const name = tc.toolName || ''
        const existing = toolMap.get(name)
        if (tc.toolStatus === 'start') {
          toolMap.set(name, { startDetail: tc.toolDetail, status: 'start' })
        } else if (tc.toolStatus === 'end') {
          if (existing) {
            existing.status = 'end'
            existing.endDetail = tc.toolDetail
          } else {
            toolMap.set(name, { endDetail: tc.toolDetail, status: 'end' })
          }
        } else if (tc.toolStatus === 'error') {
          if (existing) {
            existing.status = 'error'
          } else {
            toolMap.set(name, { status: 'error' })
          }
        }
      }

      toolMap.forEach((val, name) => {
        toolPairs.push({
          name,
          status: val.status,
          detail: val.status === 'end' ? val.endDetail : val.startDetail
        })
      })

      // 确定状态
      let status: ThoughtChainItem['status'] = 'pending'
      if (sg.hasError) {
        status = 'error'
      } else if (isCompleted) {
        status = 'success'
      }

      // 图标
      let icon: React.ReactNode
      if (sg.hasError) {
        icon = <XCircle className="w-4 h-4 text-functional-error" />
      } else if (isCompleted) {
        icon = <CheckCircle2 className="w-4 h-4 text-functional-success" />
      } else {
        icon = <Loader2 className="w-4 h-4 text-brand-blue animate-spin" />
      }

      items.push({
        key: `step-${sg.step}`,
        title: (
          <div className="flex items-center gap-2">
            <Tag
              color="blue"
              className="m-0"
              style={{ fontSize: 10, lineHeight: '16px', padding: '0 6px' }}
            >
              Step {sg.step}
            </Tag>
            <span className="text-xs font-medium text-text-primary">
              {sg.title}
            </span>
          </div>
        ),
        status,
        icon,
        description: sg.isActive && analyzing ? (
          <span className="text-2xs text-brand-blue">执行中...</span>
        ) : undefined,
        content: (
          <div className="space-y-1 mt-1">
            {/* 工具调用列表 */}
            {toolPairs.map((tp, i) => (
              <ToolCallItem key={`tool-${i}`} name={tp.name} status={tp.status} detail={tp.detail} />
            ))}

            {/* 普通日志 */}
            {sg.logs.filter(l => !l.content.includes('━━━')).map((log) => (
              <div key={log.id} className="text-2xs leading-relaxed pl-1">
                {log.isError ? (
                  <span className="text-functional-error">{log.content}</span>
                ) : (
                  <span className="text-text-muted">{log.content}</span>
                )}
              </div>
            ))}

            {/* LLM 流式输出（仅当前活跃步骤） */}
            {hasStreamingInThisStep && streamingText && (
              <div className="mt-2 rounded-lg overflow-hidden border border-surface-700 bg-surface-800">
                <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-surface-700 bg-surface-750">
                  <Loader2 className="w-3 h-3 text-brand-blue animate-spin" />
                  <span className="text-2xs text-brand-blue font-medium">LLM 推理中</span>
                </div>
                <div className="px-3 py-2 max-h-[300px] overflow-y-auto">
                  <Bubble
                    content={streamingText.length > 2000 ? '...' + streamingText.slice(-2000) : streamingText}
                    variant="borderless"
                    messageRender={(content) => (
                      <LLMStreamBubble text={content as string} isStreaming={true} />
                    )}
                  />
                </div>
              </div>
            )}
          </div>
        )
      })
    }

    return items
  }, [logMessages, streamingText, analyzing])

  if (!currentTask) {
    setCurrentPage('import')
    return null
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
    <div className="flex h-full">
      {/* 左侧：进度面板 */}
      <div className="flex-1 flex flex-col overflow-hidden bg-surface-900">
        {/* 顶部操作栏 */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-surface-700 shrink-0">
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

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* API Key 警告 */}
          {!settings.llm.apiKey.trim() && (
            <div className="flex items-center gap-3 px-4 py-3 rounded-lg bg-functional-warning/6 border border-functional-warning/15">
              <AlertCircle className="w-4 h-4 text-functional-warning shrink-0" />
              <span className="text-sm text-functional-warning">
                未配置 API Key — 请在设置中配置 MiniMax API Key 以启用 AI 分析
              </span>
            </div>
          )}

          {/* 视频信息卡片 */}
          <div className="rounded-lg p-4 flex items-center gap-4 bg-surface-800 border border-surface-700">
            <div className="w-16 h-10 rounded-md flex items-center justify-center bg-surface-750 border border-surface-650">
              <Film className="w-5 h-5 text-text-muted" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-text-primary truncate">{videoMeta.fileName}</p>
              <div className="flex items-center gap-4 mt-1">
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
          <div className="rounded-lg p-4 bg-surface-800 border border-surface-700">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-text-primary">Agent 总体进度</span>
              <span className="text-sm font-medium text-brand-blue">{analyzing ? `${overallProgress}%` : '100%'}</span>
            </div>
            <Progress
              percent={analyzing ? overallProgress : 100}
              showInfo={false}
              strokeColor={{
                '0%': '#1677FF',
                '100%': '#7B61FF'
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

          {/* 阶段步骤条 — 使用 Ant Design Steps */}
          <div className="rounded-lg p-4 bg-surface-800 border border-surface-700">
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

      {/* 右侧：AI Agent ThoughtChain 面板 */}
      <div className="w-[420px] border-l border-surface-700 flex flex-col bg-surface-850">
        {/* 面板头部 */}
        <div className="flex items-center justify-between px-4 h-10 border-b border-surface-700 shrink-0">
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
          <div className="px-4 py-2.5 border-b border-surface-700 shrink-0 bg-surface-800">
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

        {/* ThoughtChain 内容区 */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3">
          {thoughtChainItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full">
              <div className="w-10 h-10 rounded-lg bg-brand-gradient flex items-center justify-center mb-3">
                <Sparkles className="w-5 h-5 text-white" />
              </div>
              <p className="text-sm text-text-dim">等待 Agent 开始工作...</p>
            </div>
          ) : (
            <ThoughtChain
              items={thoughtChainItems}
              collapsible
              size="small"
              style={{ width: '100%' }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
