import { useState, useEffect, useCallback, useRef } from 'react'
import { useTaskStore } from '../store/useTaskStore'
import { useProjectStore } from '../modules/filesystem'
import { useSettingsStore } from '../modules/ai'
import { ClipCandidateList, PreviewPlayer, SubtitleEditorPanel, ExportDrawer, TimelineEditor } from '../modules/video'
import { RightPanel } from '../modules/video/components/RightPanel'
import type { LogMsg } from '../modules/video/components/RightPanel'
import { SplitPane, SplitPanePercent } from '../components/SplitPane'
import { Tabs, message } from 'antd'
import {
  ArrowLeft,
  Scissors,
  Zap,
  Captions,
  FileText,
  FolderOpen,
  Sparkles,
  Brain,
  Wrench,
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Layers
} from 'lucide-react'
import { formatTime, formatDuration } from '@shared/utils/timecode'
import type { ClipCandidate, SummarySegment, SubtitleEntry, AILogEntry } from '@shared/types/task'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

/** 7 个分析阶段 */
const ANALYSIS_STAGES = [
  { key: 'uploading', title: '读取视频文件' },
  { key: 'extracting_audio', title: '提取音频轨道' },
  { key: 'transcribing', title: '语音转写' },
  { key: 'analyzing', title: '语义分段分析' },
  { key: 'generating_clips', title: '生成切片候选' },
  { key: 'generating_summary', title: '生成精华版' },
  { key: 'generating_subtitles', title: '生成字幕' }
]

export function ResultsPage() {
  const {
    currentTask,
    setCurrentPage,
    previewTime: storePreviewTime,
    previewClipRange: storeClipRange,
    activeClipId,
    setActiveClipId,
    editorCursorTime,
    setEditorCursorTime,
    editorClips,
    setEditorClips,
    updateClipTimeRange,
    toggleClipSelection,
    updateTask,
    addTaskToHistory,
    setRunningTask,
    removeRunningTask
  } = useTaskStore()
  const { addChildToVideo, clearVideoChildren, projectFiles } = useProjectStore()
  const { settings } = useSettingsStore()

  const [exportOpen, setExportOpen] = useState(false)
  const [summarySegments, setSummarySegments] = useState<SummarySegment[]>([])
  const [subtitles, setSubtitles] = useState<SubtitleEntry[]>([])
  const [previewTime, setPreviewTime] = useState(0)
  const [clipRange, setClipRange] = useState<{ start: number; end: number; _ts?: number } | null>(null)

  // ---- 分析状态 ----
  const [analyzing, setAnalyzing] = useState(false)
  const [logMessages, setLogMessages] = useState<LogMsg[]>([])
  const [currentStageIndex, setCurrentStageIndex] = useState(-1)
  const [stageProgress, setStageProgress] = useState(0)
  const [streamingText, setStreamingText] = useState('')

  const startedRef = useRef(false)
  const finishedRef = useRef(false)
  const treeBuiltRef = useRef(false)
  const msgIdRef = useRef(0)
  const currentStageIndexRef = useRef(-1)
  const logMessagesRef = useRef<LogMsg[]>([])

  const genMsgId = () => `msg-${++msgIdRef.current}`

  const addLogMessage = useCallback((content: string, extra?: Partial<LogMsg>) => {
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

  // 判断当前任务是否需要启动分析
  const isTaskRunning = currentTask?.status === 'running' || currentTask?.status === 'queued'

  // 初始化：从 currentTask.result 加载数据到 store（仅已完成的任务）
  useEffect(() => {
    if (currentTask?.result && !isTaskRunning) {
      setEditorClips(currentTask.result.clips)
      setSummarySegments(currentTask.result.summary)
      setSubtitles(currentTask.result.subtitles)
    }
  }, [currentTask?.result, isTaskRunning, setEditorClips])

  // ---- 分析逻辑（从 ProcessingPage 合并） ----
  useEffect(() => {
    if (!currentTask || !isTaskRunning) return
    if (!electronAPI) {
      addLogMessage('Electron API 不可用，请确保在 Electron 环境中运行。', { isError: true })
      return
    }

    // 重置分析状态
    startedRef.current = false
    finishedRef.current = false
    treeBuiltRef.current = false
    currentStageIndexRef.current = -1
    msgIdRef.current = 0
    logMessagesRef.current = []
    setLogMessages([])
    setCurrentStageIndex(-1)
    setStageProgress(0)
    setStreamingText('')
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

      if (task.id) removeRunningTask(task.id)

      if (task.aiDegraded) {
        addLogMessage('🚨 AI 分析完全失败！生成的切片为降级结果，请检查 API Key 和网络连接后重新分析。', { isError: true })
        message.warning({
          content: 'AI 分析失败：所有切片步骤均降级，请在设置中检查 API Key 是否有效',
          duration: 8
        })
      }

      // 保存分析日志到 task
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

      // 构建文件树
      if (task.result && task.videoMeta) {
        const videoNode = projectFiles.find((f: any) => f.path === task.videoMeta.filePath)
        if (videoNode) {
          const now = Date.now()
          clearVideoChildren(videoNode.id)

          if (task.result.clips) {
            const clips = task.result.clips
            if (clips.length > 30) {
              const totalDuration = clips.reduce((sum: number, c: any) => sum + (c.duration || 0), 0)
              addChildToVideo(videoNode.id, {
                id: `clips-bulk-${task.id}`,
                name: `切片集 (${clips.length}段, ${Math.round(totalDuration / 60)}分钟)`,
                type: 'clip',
                path: clips[0]?.filePath || '',
                duration: totalDuration,
                startTime: clips[0]?.startTime,
                endTime: clips[clips.length - 1]?.endTime,
                status: clips[0]?.filePath ? 'done' : 'pending',
                createdAt: now
              })
            } else {
              clips.forEach((clip: any) => {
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
          }
          if (task.result.summary && task.result.summary.length > 0) {
            const totalDuration = task.result.summary.reduce((sum: number, s: any) => sum + s.duration, 0)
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

      // 分析完成后加载结果数据
      if (task.result) {
        setEditorClips(task.result.clips || [])
        setSummarySegments(task.result.summary || [])
        setSubtitles(task.result.subtitles || [])
      }

      addLogMessage('视频切片导出完成！')
      setAnalyzing(false)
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
        console.log('[ResultsPage] TASK_COMPLETE received, building tree...')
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
        const stepMatch = msg.match(/Agent Step (\d)\/\d:\s*(.+?)(?:\*\*)?$/)
        if (stepMatch) {
          setStreamingText('')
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
      addLogMessage('AI Agent 开始处理视频，依次执行：语义分析 → 智能切片 → 精华编排 → 字幕生成')
      setRunningTask(currentTask)

      const startPipeline = async () => {
        try {
          if (electronAPI.syncSettings) {
            await electronAPI.syncSettings(settings)
          }
          const result = await electronAPI.startTask(currentTask.id)
          addLogMessage('任务已提交到 Agent 处理引擎')
        } catch (err: any) {
          addLogMessage(`启动失败: ${err.message}`, { isError: true })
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
          const hasClips = task.result.clips?.length > 0
          if ((task.status === 'review' || task.status === 'exported') && hasClips) {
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
  }, [currentTask?.id, isTaskRunning])

  // 侧边栏点击切片时的跳转
  useEffect(() => {
    if (storeClipRange) {
      setPreviewTime(storeClipRange.start)
      setClipRange({ start: storeClipRange.start, end: storeClipRange.end, _ts: storeClipRange._ts })
    } else if (storePreviewTime > 0) {
      setPreviewTime(storePreviewTime)
      setClipRange(null)
    }
  }, [storePreviewTime, storeClipRange?._ts])

  // 当 currentTask 不可用时，自动跳回首页
  useEffect(() => {
    if (!currentTask) {
      setCurrentPage('home')
    }
  }, [currentTask, setCurrentPage])

  const handleCancelAnalysis = useCallback(async () => {
    if (currentTask && electronAPI) {
      await electronAPI.cancelTask(currentTask.id)
      removeRunningTask(currentTask.id)
    }
    updateTask({ status: 'cancelled' })
    setCurrentPage('home')
    message.info('任务已取消')
  }, [currentTask, removeRunningTask, updateTask, setCurrentPage])

  if (!currentTask) {
    return null
  }

  const selectedClips = editorClips.filter((c) => c.selected)
  const totalSelectedDuration = selectedClips.reduce((sum, c) => sum + c.duration, 0)
  const summaryTotalDuration = summarySegments.reduce((sum, s) => sum + s.duration, 0)

  const handleJumpToTime = (time: number) => {
    setPreviewTime(time)
    setClipRange(null)
  }

  const handlePlayClip = (clip: ClipCandidate) => {
    setPreviewTime(clip.startTime)
    setClipRange({ start: clip.startTime, end: clip.endTime, _ts: Date.now() })
    setActiveClipId(clip.id)
  }

  // Timeline 回调
  const handleTimelineActionChanged = useCallback(
    (clipId: string, startTime: number, endTime: number) => {
      updateClipTimeRange(clipId, startTime, endTime)
    },
    [updateClipTimeRange]
  )

  const handleTimelineClickAction = useCallback(
    (clipId: string) => {
      setActiveClipId(clipId)
      const clip = editorClips.find((c) => c.id === clipId)
      if (clip) {
        setPreviewTime(clip.startTime)
        setClipRange({ start: clip.startTime, end: clip.endTime, _ts: Date.now() })
      }
    },
    [editorClips, setActiveClipId]
  )

  const handleTimelineCursorChange = useCallback(
    (time: number) => {
      setEditorCursorTime(time)
      setPreviewTime(time)
      setClipRange(null)
    },
    [setEditorCursorTime]
  )

  const handleTimelineDoubleClick = useCallback(
    (_clipId: string, startTime: number, endTime: number) => {
      setPreviewTime(startTime)
      setClipRange({ start: startTime, end: endTime, _ts: Date.now() })
    },
    []
  )

  return (
    <div className="relative h-full overflow-hidden bg-surface-900">
      {/* AI 分析降级警告 */}
      {(currentTask as any)?.aiDegraded && !analyzing && (
        <div className="absolute top-0 left-0 right-0 z-10 mx-1 px-3 py-2 rounded-md bg-amber-900/30 border border-amber-500/40 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
          <span className="text-xs text-amber-200">
            <strong>AI 分析失败</strong> — 所有切片步骤均降级，当前结果为整个视频作为单一片段。请检查设置中的 API Key 是否有效，然后点击「重新分析」。
          </span>
        </div>
      )}

      {/* 三栏布局 */}
      <SplitPane
        direction="horizontal"
        defaultSize={280}
        minSize={200}
        maxSize={400}
        gutterSize={4}
        className="h-full"
        first={
          /* 左侧面板：切片列表 */
          <div className="flex flex-col h-full overflow-hidden bg-surface-850 rounded-lg">
            {/* 顶部操作栏 */}
            <div className="flex items-center justify-between px-3 h-8 shrink-0 border-b border-surface-800">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCurrentPage('home')}
                  className="flex items-center gap-1 text-2xs text-text-muted hover:text-text-primary cursor-pointer bg-transparent border-none"
                >
                  <ArrowLeft className="w-3 h-3" />
                  首页
                </button>
                <span className="text-2xs text-text-dim">|</span>
                <span className="text-xs text-text-primary truncate max-w-[120px]">
                  {currentTask?.videoMeta.fileName || '分析结果'}
                </span>
              </div>
            </div>

            {/* 统计信息栏 */}
            <div className="flex items-center justify-between px-3 h-7 border-b border-surface-800 shrink-0">
              {analyzing ? (
                <div className="flex items-center gap-2">
                  <Loader2 className="w-3 h-3 text-brand-blue animate-spin" />
                  <span className="text-2xs text-brand-blue">AI 分析中...</span>
                </div>
              ) : (
                <>
                  <span className="text-2xs text-text-dim">已选 {selectedClips.length}/{editorClips.length}</span>
                  <span className="text-2xs text-text-dim">{formatDuration(totalSelectedDuration)}</span>
                </>
              )}
            </div>

            {/* 切片列表 */}
            <div className="flex-1 overflow-y-auto">
              {analyzing ? (
                <div className="flex flex-col items-center justify-center h-full text-text-dim">
                  <Layers className="w-10 h-10 mb-3 opacity-15" />
                  <p className="text-xs text-text-muted mb-1">等待分析完成</p>
                  <p className="text-2xs text-text-dim">AI 正在分析视频内容</p>
                  <p className="text-2xs text-text-dim">完成后切片列表将自动显示</p>
                  <div className="mt-4 flex items-center gap-1.5">
                    <div className="w-1.5 h-1.5 rounded-full bg-brand-blue animate-pulse" />
                    <div className="w-1.5 h-1.5 rounded-full bg-brand-blue animate-pulse" style={{ animationDelay: '0.3s' }} />
                    <div className="w-1.5 h-1.5 rounded-full bg-brand-blue animate-pulse" style={{ animationDelay: '0.6s' }} />
                  </div>
                </div>
              ) : (
                <ClipCandidateList
                  clips={editorClips}
                  onToggleSelect={toggleClipSelection}
                  onJumpTo={handleJumpToTime}
                  onPlayClip={handlePlayClip}
                  activeClipId={activeClipId}
                />
              )}
            </div>
          </div>
        }
        second={
          <SplitPane
            direction="horizontal"
            defaultSize={320}
            minSize={260}
            maxSize={520}
            gutterSize={4}
            reversed
            className="h-full"
            first={
              /* 右侧面板：AI Chat + 分析进度 */
              <RightPanel
                aiAnalysisPanel={<AIAnalysisPanel logs={currentTask?.aiLogs} />}
                onExportClick={() => setExportOpen(true)}
                isAnalyzing={analyzing}
                currentStageIndex={currentStageIndex}
                stageProgress={stageProgress}
                logMessages={logMessages}
                streamingText={streamingText}
                onCancelAnalysis={handleCancelAnalysis}
              />
            }
            second={
              /* 中间区域：视频播放器 + Timeline 轨道 */
              <div className="flex flex-col h-full overflow-hidden bg-surface-850 rounded-lg min-w-0">
                <SplitPanePercent
                  direction="vertical"
                  defaultPercent={55}
                  minPercent={25}
                  maxPercent={80}
                  gutterSize={5}
                  gutterClassName="bg-surface-850"
                  className="flex-1 overflow-hidden"
                  first={
                    <div className="h-full overflow-hidden">
                      <div className="h-full p-2 pb-0">
                        <PreviewPlayer
                          currentTime={previewTime}
                          videoPath={currentTask?.videoMeta?.filePath}
                          clipRange={clipRange}
                          onTimeUpdate={setEditorCursorTime}
                        />
                      </div>
                    </div>
                  }
                  second={
                    <div className="h-full overflow-hidden p-2 pt-0">
                      <TimelineEditor
                        clips={editorClips}
                        videoDuration={currentTask?.videoMeta?.duration}
                        cursorTime={editorCursorTime}
                        activeClipId={activeClipId}
                        onActionChanged={handleTimelineActionChanged}
                        onClickAction={handleTimelineClickAction}
                        onCursorChange={handleTimelineCursorChange}
                        onDoubleClickAction={handleTimelineDoubleClick}
                        disabled={analyzing}
                        subtitles={subtitles}
                      />
                    </div>
                  }
                />

                {/* 底部栏 */}
                <div className="flex items-center justify-between px-3 h-6 border-t border-surface-800 shrink-0">
                  <div className="flex items-center gap-3 text-2xs text-text-dim">
                    {analyzing ? (
                      <span className="flex items-center gap-1.5">
                        <Loader2 className="w-3 h-3 text-brand-blue animate-spin" />
                        AI 分析中...
                      </span>
                    ) : (
                      <>
                        <span>已选 {selectedClips.length} 个切片</span>
                        <span>时长 {formatDuration(totalSelectedDuration)}</span>
                      </>
                    )}
                  </div>
                  {!analyzing && (
                    <div className="flex items-center gap-2 text-2xs text-text-dim">
                      <span>精华版 {formatDuration(summaryTotalDuration)}</span>
                      <span>·</span>
                      <span>{subtitles.length} 条字幕</span>
                    </div>
                  )}
                </div>
              </div>
            }
          />
        }
      />

      <ExportDrawer open={exportOpen} onClose={() => setExportOpen(false)} />
    </div>
  )
}

// ============================================================
// AI 分析面板 — 展示 AI 分析过程日志（已完成的任务）
// ============================================================

const ANALYSIS_STAGES_DISPLAY = [
  { key: 'uploading', title: '读取视频文件', icon: FolderOpen },
  { key: 'extracting_audio', title: '提取音频轨道', icon: FileText },
  { key: 'transcribing', title: '语音转写', icon: FileText },
  { key: 'analyzing', title: '语义分段分析', icon: Brain },
  { key: 'generating_clips', title: '生成切片候选', icon: Scissors },
  { key: 'generating_summary', title: '生成精华版', icon: Zap },
  { key: 'generating_subtitles', title: '生成字幕', icon: Captions }
]

function AIAnalysisPanel({ logs }: { logs?: AILogEntry[] }) {
  const [expandedStages, setExpandedStages] = useState<Set<number>>(new Set())

  const stageGroups = ANALYSIS_STAGES_DISPLAY.map((stage, idx) => {
    const stageLogs = (logs || []).filter((log) => log.stageIndex === idx)
    return { ...stage, logs: stageLogs, index: idx }
  }).filter((g) => g.logs.length > 0)

  const toggleStage = (index: number) => {
    setExpandedStages((prev) => {
      const next = new Set(prev)
      if (next.has(index)) {
        next.delete(index)
      } else {
        next.add(index)
      }
      return next
    })
  }

  const hasLogs = logs && logs.length > 0

  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      <div className="flex items-center justify-between px-4 h-8 border-b border-surface-800 shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-md bg-brand-gradient flex items-center justify-center">
            <Sparkles className="w-3 h-3 text-white" />
          </div>
          <span className="text-xs font-medium text-text-primary">AI 分析</span>
        </div>
        {hasLogs && (
          <div className="flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3 text-functional-success" />
            <span className="text-2xs text-functional-success">完成</span>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {!hasLogs ? (
          <div className="flex flex-col items-center justify-center h-full text-text-dim">
            <Brain className="w-8 h-8 mb-3 opacity-20" />
            <p className="text-sm mb-1">暂无分析日志</p>
            <p className="text-2xs text-text-dim">分析完成后，这里会展示 AI 的分析过程</p>
          </div>
        ) : (
          <div className="py-2">
            {stageGroups.map((group) => {
              const isExpanded = expandedStages.has(group.index)
              const Icon = group.icon
              const seen = new Set<string>()
              const deduped = group.logs.filter((l) => {
                const key = l.content
                if (seen.has(key)) return false
                seen.add(key)
                return true
              })
              const agentLogs = deduped.filter((l) => l.isAgentStep)
              const toolLogs = deduped.filter((l) => l.isToolCall && l.toolStatus !== 'start')
              const normalLogs = deduped.filter((l) => !l.isAgentStep && !l.isToolCall && !l.isError && l.content.trim() && !/^[━─═\-\s]+$/.test(l.content.trim()))
              const errorLogs = deduped.filter((l) => l.isError)
              const visibleCount = agentLogs.length + toolLogs.length + normalLogs.length + errorLogs.length

              return (
                <div key={group.key} className="border-b border-[#2a2a2a] last:border-b-0">
                  <button
                    onClick={() => toggleStage(group.index)}
                    className="w-full flex items-center gap-2 px-4 py-2 hover:bg-surface-800/30 transition-colors cursor-pointer bg-transparent border-none text-left"
                  >
                    <ChevronRight className={`w-3 h-3 text-text-dim transition-transform ${isExpanded ? 'rotate-90' : ''}`} />
                    <Icon className="w-3.5 h-3.5 text-brand-blue shrink-0" />
                    <span className="text-xs font-medium text-text-primary flex-1">{group.title}</span>
                    <span className="text-2xs text-text-dim">{visibleCount} 条</span>
                    <CheckCircle2 className="w-3 h-3 text-functional-success shrink-0" />
                  </button>

                  {isExpanded && (
                    <div className="px-4 pb-2 ml-4 border-l border-[#2a2a2a]">
                      {agentLogs.map((log) => (
                        <div key={log.id} className="flex items-start gap-2 py-1">
                          <Brain className="w-3 h-3 text-brand-purple shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-2xs text-brand-purple font-medium">
                              Agent Step {log.agentStep}: {log.agentStepTitle}
                            </p>
                          </div>
                        </div>
                      ))}
                      {toolLogs.map((log) => (
                        <div key={log.id} className="flex items-start gap-2 py-0.5">
                          <Wrench className={`w-3 h-3 shrink-0 mt-0.5 ${
                            log.toolStatus === 'error' ? 'text-functional-error' :
                            log.toolStatus === 'end' ? 'text-functional-success' : 'text-text-muted'
                          }`} />
                          <div className="min-w-0">
                            <span className="text-2xs text-text-secondary font-mono">{log.toolName}</span>
                            {log.toolDetail && (
                              <span className="text-2xs text-text-dim ml-1.5">{log.toolDetail}</span>
                            )}
                          </div>
                        </div>
                      ))}
                      {normalLogs.map((log) => (
                        <div key={log.id} className="py-0.5">
                          <p className="text-2xs text-text-secondary leading-relaxed">{log.content}</p>
                        </div>
                      ))}
                      {errorLogs.map((log) => (
                        <div key={log.id} className="flex items-start gap-2 py-0.5">
                          <AlertCircle className="w-3 h-3 text-functional-error shrink-0 mt-0.5" />
                          <p className="text-2xs text-functional-error">{log.content}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function SummaryTab({
  segments,
  onJumpTo,
  onToggleLock,
  onRemove
}: {
  segments: SummarySegment[]
  onJumpTo: (time: number) => void
  onToggleLock: (id: string) => void
  onRemove: (id: string) => void
}) {
  const totalDuration = segments.reduce((s, seg) => s + seg.duration, 0)

  return (
    <div className="space-y-1 py-1">
      <div className="flex items-center justify-between mb-1 px-1">
        <span className="text-2xs text-text-dim">{segments.length} 段 · {formatDuration(totalDuration)}</span>
      </div>

      {segments.map((seg, idx) => (
        <div
          key={seg.id}
          className="panel-card panel-card-hover px-3 py-2 flex items-center gap-3 cursor-pointer"
          onClick={() => onJumpTo(seg.startTime)}
        >
          <div className="w-5 h-5 rounded-sm bg-brand-purple/15 text-brand-purple flex items-center justify-center text-2xs font-medium shrink-0">
            {idx + 1}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs text-text-primary">{seg.reason}</p>
            <p className="text-2xs text-text-dim font-mono mt-0.5">
              {formatTime(seg.startTime)} - {formatTime(seg.endTime)} · {formatDuration(seg.duration)}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={(e) => { e.stopPropagation(); onToggleLock(seg.id) }}
              className={`btn-secondary px-1.5 py-0.5 text-2xs ${
                seg.locked ? 'border-functional-warning/30 text-functional-warning bg-functional-warning/8' : ''
              }`}
            >
              {seg.locked ? '已锁定' : '锁定'}
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); onRemove(seg.id) }}
              className="btn-secondary px-1.5 py-0.5 text-2xs hover:text-functional-error hover:border-functional-error/30"
            >
              移除
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

function ScriptTab({
  clips,
  subtitles,
  transcriptPaths,
  outputDir
}: {
  clips: ClipCandidate[]
  subtitles: SubtitleEntry[]
  transcriptPaths?: { txt: string; json: string }
  outputDir?: string
}) {
  const [transcriptText, setTranscriptText] = useState<string | null>(null)
  const [showTranscript, setShowTranscript] = useState(false)

  const handleLoadTranscript = async () => {
    if (!transcriptPaths?.txt || !electronAPI?.readTextFile) return
    try {
      const result = await electronAPI.readTextFile(transcriptPaths.txt)
      if (result.success) {
        setTranscriptText(result.content)
        setShowTranscript(true)
      } else {
        message.error('读取转写文件失败: ' + result.error)
      }
    } catch (err: any) {
      message.error('读取失败: ' + err.message)
    }
  }

  const handleOpenFile = async (filePath: string) => {
    if (!electronAPI?.openFile) return
    await electronAPI.openFile(filePath)
  }

  const handleShowInFolder = async () => {
    if (!electronAPI?.showInFolder) return
    const path = outputDir || transcriptPaths?.txt
    if (path) await electronAPI.showInFolder(path)
  }

  const handleCopy = () => {
    const text = clips
      .map((c, i) => `【片段${i + 1}】${c.title}\n时间: ${formatTime(c.startTime)} - ${formatTime(c.endTime)}\n摘要: ${c.summary}\n理由: ${c.reason}\n`)
      .join('\n')
    navigator.clipboard.writeText(text)
    message.success('已复制')
  }

  const handleCopyTranscript = () => {
    if (transcriptText) {
      navigator.clipboard.writeText(transcriptText)
      message.success('转写文本已复制')
    }
  }

  return (
    <div className="space-y-2 py-1">
      {transcriptPaths && (
        <div className="panel-card p-3 space-y-2 mb-3" style={{ borderColor: 'rgba(41, 204, 255, 0.25)' }}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-brand-blue" />
              <span className="text-xs font-medium text-text-primary">转写产物</span>
            </div>
            <div className="flex items-center gap-1">
              <button onClick={handleShowInFolder} className="btn-secondary px-2 py-1 text-2xs flex items-center gap-1" title="在 Finder 中打开">
                <FolderOpen className="w-3 h-3" />
                打开文件夹
              </button>
            </div>
          </div>

          <div className="space-y-1">
            {[
              { label: 'transcript.txt', desc: '带时间线纯文本', path: transcriptPaths.txt },
              { label: 'transcript.json', desc: '结构化数据', path: transcriptPaths.json },
            ].map(({ label, desc, path }) => (
              <div key={label} className="flex items-center justify-between px-2 py-1.5 rounded hover:bg-surface-700/50 transition-colors">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-2xs text-text-secondary font-mono truncate">{label}</span>
                  <span className="text-2xs text-text-dim">({desc})</span>
                </div>
                <button onClick={() => handleOpenFile(path)} className="btn-secondary px-2 py-0.5 text-2xs shrink-0">
                  打开
                </button>
              </div>
            ))}
          </div>

          {outputDir && (
            <p className="text-2xs text-text-dim truncate mt-1 flex items-center gap-1" title={outputDir}>
              <FolderOpen className="w-3 h-3 shrink-0" />
              {outputDir}
            </p>
          )}

          <button
            onClick={showTranscript ? () => setShowTranscript(false) : handleLoadTranscript}
            className="btn-secondary px-3 py-1.5 text-xs w-full flex items-center justify-center gap-1"
          >
            <FileText className="w-3 h-3" />
            {showTranscript ? '收起转写文本' : '查看转写文本'}
          </button>

          {showTranscript && transcriptText && (
            <div className="relative">
              <div className="flex items-center justify-between mb-1">
                <span className="text-2xs text-text-dim">转写文本（{transcriptText.length} 字符）</span>
                <button onClick={handleCopyTranscript} className="btn-secondary px-2 py-0.5 text-2xs">复制</button>
              </div>
              <pre className="text-xs text-text-secondary bg-surface-900 rounded-md p-3 max-h-[300px] overflow-y-auto whitespace-pre-wrap leading-relaxed font-mono border border-surface-700"
              >
                {transcriptText}
              </pre>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between px-1">
        <span className="text-2xs text-text-dim">{clips.length} 个片段脚本</span>
        <div className="flex gap-1">
          <button onClick={handleCopy} className="btn-secondary px-2 py-1 text-2xs">复制全部</button>
          <button className="btn-secondary px-2 py-1 text-2xs">导出 JSON</button>
          <button className="btn-secondary px-2 py-1 text-2xs">导出 TXT</button>
        </div>
      </div>

      {clips.map((clip, idx) => (
        <div key={clip.id} className="panel-card p-3 space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="text-2xs font-medium text-brand-blue">#{idx + 1}</span>
            <span className="text-2xs text-text-dim font-mono">
              {formatTime(clip.startTime)} - {formatTime(clip.endTime)}
            </span>
          </div>
          <p className="text-xs font-medium text-text-primary">{clip.title}</p>
          <p className="text-2xs text-text-secondary leading-relaxed">{clip.summary}</p>
          <div className="pt-1 border-t border-surface-700">
            <p className="text-2xs text-text-dim">
              <span className="text-brand-purple">理由：</span>{clip.reason}
            </p>
          </div>
        </div>
      ))}
    </div>
  )
}
