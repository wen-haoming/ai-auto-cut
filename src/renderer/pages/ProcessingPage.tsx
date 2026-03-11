import { useEffect, useState, useCallback, useRef } from 'react'
import { useTaskStore } from '../store/useTaskStore'
import { useProjectStore } from '../store/useProjectStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { AIAssistantPanel } from '../components/AIAssistantPanel'
import type { AIMessage } from '../components/AIAssistantPanel'
import { Button, message, Progress, Tag } from 'antd'
import {
  ArrowLeft, X, Film, AlertCircle, Clock,
  Upload, Music, FileText, Brain, Scissors, Zap, Languages, CheckCircle2
} from 'lucide-react'
import { formatDuration, formatFileSize } from '@shared/utils/timecode'
import type { ThoughtChainItem } from '@ant-design/x'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

/** 7 个分析阶段，key 对应后端 stage */
const ANALYSIS_STAGES = [
  { key: 'uploading', title: '读取视频文件', icon: <Upload className="w-4 h-4" />, description: '加载并解析视频文件' },
  { key: 'extracting_audio', title: '提取音频轨道', icon: <Music className="w-4 h-4" />, description: '从视频中分离音频数据' },
  { key: 'transcribing', title: '语音转写', icon: <FileText className="w-4 h-4" />, description: 'AI 语音识别生成文字' },
  { key: 'analyzing', title: '语义分段分析', icon: <Brain className="w-4 h-4" />, description: '分析内容结构与语义' },
  { key: 'generating_clips', title: '生成切片候选', icon: <Scissors className="w-4 h-4" />, description: '识别精彩片段并评分' },
  { key: 'generating_summary', title: '生成精华版', icon: <Zap className="w-4 h-4" />, description: '压缩为核心内容' },
  { key: 'generating_subtitles', title: '生成字幕', icon: <Languages className="w-4 h-4" />, description: '生成多语言字幕' }
]

/** stage key → index 映射 */
const STAGE_INDEX_MAP: Record<string, number> = {}
ANALYSIS_STAGES.forEach((s, i) => { STAGE_INDEX_MAP[s.key] = i })

export function ProcessingPage() {
  const { currentTask, setCurrentPage, updateTask } = useTaskStore()
  const { addChildToVideo, projectFiles } = useProjectStore()
  const { settings } = useSettingsStore()

  const [aiMessages, setAiMessages] = useState<AIMessage[]>([])
  const [streamingText, setStreamingText] = useState<string | undefined>(undefined)
  const [analyzing, setAnalyzing] = useState(false)
  const [thoughtChainItems, setThoughtChainItems] = useState<ThoughtChainItem[]>([])
  const [currentStageIndex, setCurrentStageIndex] = useState(-1)
  const [elapsedTime, setElapsedTime] = useState(0)
  const [stageProgress, setStageProgress] = useState(0)
  const startTimeRef = useRef<number>(Date.now())
  const timerRef = useRef<ReturnType<typeof setInterval>>()
  const startedRef = useRef(false)

  const msgIdRef = useRef(0)
  const genMsgId = () => `msg-${++msgIdRef.current}`

  const addMessage = useCallback((content: string, role: AIMessage['role'] = 'assistant') => {
    const msg: AIMessage = { id: genMsgId(), role, content, timestamp: Date.now() }
    setAiMessages((prev) => [...prev, msg])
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

  // 初始化思维链
  useEffect(() => {
    const items: ThoughtChainItem[] = ANALYSIS_STAGES.map((stage) => ({
      key: stage.key,
      title: stage.title,
      icon: stage.icon,
      status: undefined,
      description: '等待中'
    }))
    setThoughtChainItems(items)
  }, [])

  // 监听 IPC 进度 & 启动任务
  useEffect(() => {
    if (!currentTask || startedRef.current) return
    startedRef.current = true

    if (!electronAPI) {
      addMessage('❌ Electron API 不可用，请确保在 Electron 环境中运行。', 'system')
      return
    }

    setAnalyzing(true)
    addMessage('开始处理视频...', 'assistant')

    // 监听进度事件
    const unsubProgress = electronAPI.onTaskProgress((taskId: string, progress: any) => {
      if (taskId !== currentTask.id) return

      const idx = progress.stageIndex
      const pct = progress.stageProgress

      setCurrentStageIndex(idx)
      setStageProgress(pct)

      // 更新思维链
      setThoughtChainItems((prev) => {
        const items = [...prev]
        for (let i = 0; i < items.length; i++) {
          if (i < idx) {
            items[i] = { ...items[i], status: 'success', description: '已完成' }
          } else if (i === idx) {
            items[i] = {
              ...items[i],
              status: pct >= 100 ? 'success' : 'pending',
              description: progress.message || '处理中...'
            }
          } else {
            items[i] = { ...items[i], status: undefined, description: '等待中' }
          }
        }
        return items
      })

      // 阶段完成时添加消息
      if (pct >= 100 && idx < ANALYSIS_STAGES.length) {
        addMessage(`✅ ${ANALYSIS_STAGES[idx]?.title || '阶段'} — ${progress.message}`)
      }

      // 任务完成（stage = 'ready'）
      if (progress.stage === 'ready') {
        setThoughtChainItems((prev) =>
          prev.map((item) => ({ ...item, status: 'success' as const, description: '已完成' }))
        )
        setAnalyzing(false)
        setStreamingText(undefined)
        addMessage('🎉 分析全部完成！')

        // 获取最新任务数据，同步到项目树后跳转
        electronAPI.getTask(currentTask.id).then((task: any) => {
          if (task) {
            updateTask(task)

            // 同步结果到项目文件树
            if (task.result && task.videoMeta) {
              const videoNode = projectFiles.find(
                (f: any) => f.path === task.videoMeta.filePath
              )
              if (videoNode) {
                if (task.result.clips) {
                  task.result.clips.forEach((clip: any) => {
                    addChildToVideo(videoNode.id, {
                      id: `clip-${clip.id}`,
                      name: clip.title,
                      type: 'clip',
                      path: '',
                      duration: clip.duration,
                      status: 'done',
                      createdAt: Date.now()
                    })
                  })
                }
                if (task.result.summary && task.result.summary.length > 0) {
                  const totalDuration = task.result.summary.reduce(
                    (sum: number, s: any) => sum + s.duration,
                    0
                  )
                  addChildToVideo(videoNode.id, {
                    id: `summary-${Date.now()}`,
                    name: `精华版 (${Math.round(totalDuration / 60)}分钟)`,
                    type: 'summary',
                    path: '',
                    duration: totalDuration,
                    status: 'done',
                    createdAt: Date.now()
                  })
                }
              }
            }

            setTimeout(() => setCurrentPage('results'), 1500)
          }
        })
      }
    })

    // 监听任务错误
    let unsubError: (() => void) | undefined
    if (electronAPI.onTaskError) {
      unsubError = electronAPI.onTaskError((taskId: string, errorMsg: string) => {
        if (taskId !== currentTask.id) return
        addMessage(`❌ ${errorMsg}`, 'system')
        setAnalyzing(false)
        setStreamingText(undefined)
      })
    }

    // 监听 AI 日志消息
    let unsubLog: (() => void) | undefined
    if (electronAPI.onTaskLog) {
      unsubLog = electronAPI.onTaskLog((taskId: string, msg: string) => {
        if (taskId !== currentTask.id) return
        addMessage(msg, 'assistant')
      })
    }

    // 监听 AI 流式输出
    let unsubStream: (() => void) | undefined
    if (electronAPI.onTaskLogStream) {
      unsubStream = electronAPI.onTaskLogStream((taskId: string, _chunk: string, fullText: string) => {
        if (taskId !== currentTask.id) return
        setStreamingText(fullText)
      })
    }

    // 先同步设置到主进程，再启动任务
    const startPipeline = async () => {
      try {
        // 同步 LLM 设置到主进程
        if (electronAPI.syncSettings) {
          const settingsToSync = settings
          console.log('[ProcessingPage] Syncing settings to main process:', {
            hasApiKey: !!settingsToSync.llm?.apiKey,
            apiKeyLength: settingsToSync.llm?.apiKey?.length || 0,
            model: settingsToSync.llm?.model,
            provider: settingsToSync.llm?.provider
          })
          const syncResult = await electronAPI.syncSettings(settingsToSync)
          console.log('[ProcessingPage] syncSettings result:', syncResult)
        } else {
          console.warn('[ProcessingPage] ⚠️ electronAPI.syncSettings not available!')
        }
        // 启动任务
        console.log('[ProcessingPage] Starting task:', currentTask.id)
        await electronAPI.startTask(currentTask.id)
        addMessage('🚀 任务已提交到处理引擎')
      } catch (err: any) {
        console.error('[ProcessingPage] Pipeline start error:', err)
        addMessage(`❌ 启动失败: ${err.message}`, 'system')
        setAnalyzing(false)
      }
    }
    startPipeline()

    return () => {
      if (unsubProgress) unsubProgress()
      if (unsubError) unsubError()
      if (unsubLog) unsubLog()
      if (unsubStream) unsubStream()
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

  return (
    <div className="flex h-full">
      {/* 左侧：进度面板 */}
      <div className="flex-1 flex flex-col overflow-y-auto" style={{ background: '#161616' }}>
        {/* 顶部操作栏 */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-[#2A2A2A]">
          <button
            onClick={() => setCurrentPage('import')}
            className="flex items-center gap-2 text-sm text-gray-500 hover:text-gray-300 cursor-pointer bg-transparent border-none transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            返回
          </button>
          <div className="flex items-center gap-3">
            {analyzing && (
              <Tag color="processing" className="text-xs m-0">
                分析中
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

        <div className="flex-1 p-5 space-y-5">
          {/* API Key 警告 */}
          {!settings.llm.apiKey.trim() && (
            <div className="flex items-center gap-3 px-4 py-3 rounded-lg"
              style={{ background: 'rgba(245, 158, 11, 0.06)', border: '1px solid rgba(245, 158, 11, 0.15)' }}
            >
              <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="text-sm text-amber-400">
                未配置 API Key — 请在设置中配置 MiniMax API Key 以启用 AI 分析
              </span>
            </div>
          )}

          {/* 视频信息卡片 */}
          <div className="rounded-lg p-4 flex items-center gap-4"
            style={{ background: '#1E1E1E', border: '1px solid #2A2A2A' }}
          >
            <div className="w-16 h-10 rounded-md flex items-center justify-center"
              style={{ background: '#252525', border: '1px solid #333' }}
            >
              <Film className="w-5 h-5 text-gray-500" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-200 truncate">{videoMeta.fileName}</p>
              <div className="flex items-center gap-4 mt-1">
                <span className="text-xs text-gray-500">{formatDuration(videoMeta.duration)}</span>
                <span className="text-xs text-gray-500">{videoMeta.width}×{videoMeta.height}</span>
                <span className="text-xs text-gray-500">{formatFileSize(videoMeta.fileSize)}</span>
              </div>
            </div>
            {analyzing && (
              <div className="text-right shrink-0">
                <div className="flex items-center gap-1.5 text-xs text-gray-500">
                  <Clock className="w-3.5 h-3.5" />
                  {formatElapsed(elapsedTime)}
                </div>
              </div>
            )}
          </div>

          {/* 总进度条 */}
          <div className="rounded-lg p-4"
            style={{ background: '#1E1E1E', border: '1px solid #2A2A2A' }}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-gray-200">总体进度</span>
              <span className="text-sm font-medium text-blue-400">{analyzing ? `${overallProgress}%` : '100%'}</span>
            </div>
            <Progress
              percent={analyzing ? overallProgress : 100}
              showInfo={false}
              strokeColor={{
                '0%': '#4A90D9',
                '100%': '#7B61FF'
              }}
              trailColor="#252525"
              size={['100%', 6]}
            />
            <p className="text-xs text-gray-500 mt-2">
              {analyzing
                ? `${currentStageIndex + 1}/${ANALYSIS_STAGES.length} — ${ANALYSIS_STAGES[currentStageIndex]?.title || '准备中'}`
                : '分析完成'
              }
            </p>
          </div>

          {/* 阶段列表 */}
          <div className="rounded-lg p-4"
            style={{ background: '#1E1E1E', border: '1px solid #2A2A2A' }}
          >
            <h4 className="text-sm font-medium text-gray-200 mb-4">处理阶段</h4>
            <div className="space-y-1">
              {ANALYSIS_STAGES.map((stage, idx) => {
                const isCompleted = idx < currentStageIndex || (!analyzing && currentStageIndex >= 0)
                const isCurrent = idx === currentStageIndex && analyzing
                const isPending = idx > currentStageIndex || currentStageIndex < 0

                return (
                  <div
                    key={stage.key}
                    className={`
                      flex items-center gap-3 px-3 py-2.5 rounded-md transition-all duration-200
                      ${isCurrent ? 'bg-blue-500/[0.08]' : ''}
                      ${isCompleted ? 'opacity-60' : ''}
                    `}
                  >
                    <div className={`
                      w-6 h-6 rounded flex items-center justify-center shrink-0 transition-colors
                      ${isCompleted ? 'text-green-400' : ''}
                      ${isCurrent ? 'text-blue-400' : ''}
                      ${isPending ? 'text-gray-600' : ''}
                    `}>
                      {isCompleted ? <CheckCircle2 className="w-4 h-4" /> : stage.icon}
                    </div>

                    <div className="flex-1 min-w-0">
                      <span className={`text-sm block
                        ${isCurrent ? 'text-gray-200 font-medium' : isCompleted ? 'text-gray-400' : 'text-gray-600'}
                      `}>
                        {stage.title}
                      </span>
                      {isCurrent && (
                        <span className="text-xs text-blue-400 mt-0.5 block">
                          {stage.description}
                        </span>
                      )}
                    </div>

                    <div className="shrink-0 w-14 text-right">
                      {isCompleted && <span className="text-xs text-green-400">完成</span>}
                      {isCurrent && (
                        <div className="flex items-center gap-1.5 justify-end">
                          <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                          <span className="text-xs text-blue-400">进行中</span>
                        </div>
                      )}
                      {isPending && <span className="text-xs text-gray-600">—</span>}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 右侧：AI 助手面板 */}
      <div className="w-[400px] border-l border-[#2A2A2A]" style={{ background: '#191919' }}>
        <AIAssistantPanel
          messages={aiMessages}
          streamingText={streamingText}
          analyzing={analyzing}
          thoughtChainItems={thoughtChainItems}
        />
      </div>
    </div>
  )
}
