import { useState, useEffect } from 'react'
import { useTaskStore } from '../store/useTaskStore'
import { ClipCandidateList, PreviewPlayer, SubtitleEditorPanel, ExportDrawer } from '../modules/video'
import { SplitPane, SplitPanePercent } from '../components/SplitPane'
import { Tabs, Button, message } from 'antd'
import {
  ArrowLeft,
  Download,
  RefreshCw,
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
  ChevronRight
} from 'lucide-react'
import { formatTime, formatDuration } from '@shared/utils/timecode'
import type { ClipCandidate, SummarySegment, SubtitleEntry, AILogEntry } from '@shared/types/task'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

export function ResultsPage() {
  const { currentTask, setCurrentPage, previewTime: storePreviewTime, previewClipRange: storeClipRange } = useTaskStore()
  const [activeTab, setActiveTab] = useState('clips')
  const [exportOpen, setExportOpen] = useState(false)
  const [clips, setClips] = useState<ClipCandidate[]>([])
  const [summarySegments, setSummarySegments] = useState<SummarySegment[]>([])
  const [subtitles, setSubtitles] = useState<SubtitleEntry[]>([])
  const [previewTime, setPreviewTime] = useState(0)
  const [clipRange, setClipRange] = useState<{ start: number; end: number; _ts?: number } | null>(null)

  useEffect(() => {
    if (currentTask?.result) {
      setClips(currentTask.result.clips)
      setSummarySegments(currentTask.result.summary)
      setSubtitles(currentTask.result.subtitles)
    }
  }, [currentTask?.result])

  // 侧边栏点击切片时的跳转（使用 _ts 保证每次点击都触发）
  useEffect(() => {
    if (storeClipRange) {
      setPreviewTime(storeClipRange.start)
      setClipRange({ start: storeClipRange.start, end: storeClipRange.end, _ts: storeClipRange._ts })
    } else if (storePreviewTime > 0) {
      setPreviewTime(storePreviewTime)
      setClipRange(null)
    }
  }, [storePreviewTime, storeClipRange?._ts])

  // 当 currentTask 不可用时，显示空状态
  if (!currentTask) {
    return (
      <div className="h-full flex items-center justify-center bg-surface-850 rounded-lg">
        <div className="text-center">
          <Scissors className="w-8 h-8 text-text-dim mx-auto mb-3 opacity-40" />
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

  const selectedClips = clips.filter((c) => c.selected)
  const totalSelectedDuration = selectedClips.reduce((sum, c) => sum + c.duration, 0)
  const summaryTotalDuration = summarySegments.reduce((sum, s) => sum + s.duration, 0)

  const toggleClipSelection = (clipId: string) => {
    setClips((prev) => prev.map((c) => (c.id === clipId ? { ...c, selected: !c.selected } : c)))
  }

  const handleJumpToTime = (time: number) => {
    setPreviewTime(time)
    setClipRange(null)
  }

  const handlePlayClip = (clip: ClipCandidate) => {
    setPreviewTime(clip.startTime)
    setClipRange({ start: clip.startTime, end: clip.endTime, _ts: Date.now() })
  }

  const tabItems = [
    {
      key: 'clips',
      label: (
        <span className="flex items-center gap-1">
          <Scissors className="w-3 h-3" />
          切片 ({clips.length})
        </span>
      ),
      children: (
        <ClipCandidateList clips={clips} onToggleSelect={toggleClipSelection} onJumpTo={handleJumpToTime} onPlayClip={handlePlayClip} />
      )
    },
    {
      key: 'summary',
      label: (
        <span className="flex items-center gap-1">
          <Zap className="w-3 h-3" />
          精华版 ({formatDuration(summaryTotalDuration)})
        </span>
      ),
      children: (
        <SummaryTab
          segments={summarySegments}
          onJumpTo={handleJumpToTime}
          onToggleLock={(id) => setSummarySegments((prev) => prev.map((s) => (s.id === id ? { ...s, locked: !s.locked } : s)))}
          onRemove={(id) => setSummarySegments((prev) => prev.filter((s) => s.id !== id))}
        />
      )
    },
    {
      key: 'subtitles',
      label: (
        <span className="flex items-center gap-1">
          <Captions className="w-3 h-3" />
          字幕 ({subtitles.length})
        </span>
      ),
      children: <SubtitleEditorPanel subtitles={subtitles} onUpdate={(u) => setSubtitles(u)} onJumpTo={handleJumpToTime} />
    },
    {
      key: 'script',
      label: (
        <span className="flex items-center gap-1">
          <FileText className="w-3 h-3" />
          脚本
        </span>
      ),
      children: <ScriptTab clips={selectedClips} subtitles={subtitles} transcriptPaths={currentTask?.transcriptPaths} outputDir={currentTask?.outputDir} />
    }
  ]

  return (
    <div className="relative h-full overflow-hidden bg-surface-900">
      {/* AI 分析降级警告 — 浮动在顶部 */}
      {(currentTask as any)?.aiDegraded && (
        <div className="absolute top-0 left-0 right-0 z-10 mx-1 px-3 py-2 rounded-md bg-amber-900/30 border border-amber-500/40 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
          <span className="text-xs text-amber-200">
            <strong>AI 分析失败</strong> — 所有切片步骤均降级，当前结果为整个视频作为单一片段。请检查设置中的 API Key 是否有效，然后点击「重新分析」。
          </span>
        </div>
      )}

      <SplitPane
        direction="horizontal"
        defaultSize={320}
        minSize={260}
        maxSize={520}
        gutterSize={4}
        reversed
        className="h-full"
        first={
          /* 右侧面板：重新分析/导出 + AI 分析 */
          <div className="flex flex-col h-full overflow-hidden bg-surface-850 rounded-lg">
            {/* 右侧顶部操作栏 */}
            <div className="flex items-center justify-end px-3 h-8 shrink-0 border-b border-surface-800">
              <div className="flex items-center gap-1.5">
                <Button
                  size="small"
                  icon={<RefreshCw className="w-3 h-3" />}
                  className="flex items-center gap-1 text-2xs"
                  onClick={async () => {
                    if (!currentTask) return
                    const store = useTaskStore.getState()
                    const config = currentTask.config || store.taskConfig
                    const videoPath = currentTask.videoMeta?.filePath
                    if (!videoPath) {
                      message.error('视频路径不可用，无法重新分析')
                      return
                    }
                    console.log('[ResultsPage] Reanalyze: creating new task for video:', videoPath)
                    try {
                      message.loading({ content: '正在创建分析任务...', key: 'reanalyze', duration: 0 })
                      const newTask = await electronAPI.createTask(videoPath, config)
                      console.log('[ResultsPage] New task created:', newTask?.id, newTask?.status)
                      if (!newTask || !newTask.id) {
                        message.error({ content: '创建任务失败：返回结果为空', key: 'reanalyze' })
                        return
                      }
                      message.destroy('reanalyze')
                      store.setCurrentTask(newTask)
                      store.setCurrentPage('processing')
                    } catch (err: any) {
                      console.error('[ResultsPage] Reanalyze failed:', err)
                      message.error({ content: `重新分析失败: ${err.message}`, key: 'reanalyze' })
                    }
                  }}
                >
                  重新分析
                </Button>
                <button
                  onClick={() => setExportOpen(true)}
                  className="btn-primary px-3 py-1 flex items-center gap-1 text-xs"
                >
                  <Download className="w-3 h-3" />
                  导出
                </button>
              </div>
            </div>

            {/* AI 分析内容 */}
            <AIAnalysisPanel logs={currentTask?.aiLogs} />
          </div>
        }
        second={
          /* 左侧面板：顶部栏 + 视频 + Tab + 底部栏 */
          <div className="flex flex-col h-full overflow-hidden bg-surface-850 rounded-lg min-w-0">
            {/* 顶部操作栏 */}
            <div className="flex items-center justify-between px-3 h-8 shrink-0 border-b border-surface-800">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCurrentPage('import')}
                  className="flex items-center gap-1 text-2xs text-text-muted hover:text-text-primary cursor-pointer bg-transparent border-none"
                >
                  <ArrowLeft className="w-3 h-3" />
                  新建
                </button>
                <span className="text-2xs text-text-dim">|</span>
                <span className="text-xs text-text-primary truncate max-w-[200px]">
                  {currentTask?.videoMeta.fileName || '分析结果'}
                </span>
              </div>
            </div>

            {/* 视频 + Tab 上下分割 */}
            <SplitPanePercent
              direction="vertical"
              defaultPercent={50}
              minPercent={20}
              maxPercent={80}
              gutterSize={5}
              gutterClassName="bg-surface-850"
              className="flex-1 overflow-hidden"
              first={
                <div className="h-full overflow-hidden">
                  <div className="h-full p-2 pb-0">
                    <PreviewPlayer currentTime={previewTime} videoPath={currentTask?.videoMeta?.filePath} clipRange={clipRange} />
                  </div>
                </div>
              }
              second={
                <div className="h-full overflow-hidden px-3 pb-2">
                  <Tabs
                    activeKey={activeTab}
                    onChange={setActiveTab}
                    items={tabItems}
                    size="small"
                    className="h-full [&_.ant-tabs-content]:h-full [&_.ant-tabs-tabpane]:h-full [&_.ant-tabs-tabpane]:overflow-y-auto"
                  />
                </div>
              }
            />

            {/* 底部栏 */}
            <div className="flex items-center justify-between px-3 h-6 border-t border-surface-800 shrink-0">
              <div className="flex items-center gap-3 text-2xs text-text-dim">
                <span>已选 {selectedClips.length} 个切片</span>
                <span>时长 {formatDuration(totalSelectedDuration)}</span>
              </div>
              <div className="flex items-center gap-2 text-2xs text-text-dim">
                <span>精华版 {formatDuration(summaryTotalDuration)}</span>
                <span>·</span>
                <span>{subtitles.length} 条字幕</span>
              </div>
            </div>
          </div>
        }
      />

      <ExportDrawer open={exportOpen} onClose={() => setExportOpen(false)} />
    </div>
  )
}

// ============================================================
// AI 分析面板 — 展示 AI 分析过程日志
// ============================================================

const ANALYSIS_STAGES = [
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

  // 按阶段分组日志
  const stageGroups = ANALYSIS_STAGES.map((stage, idx) => {
    const stageLogs = (logs || []).filter((log) => log.stageIndex === idx)
    return { ...stage, logs: stageLogs, index: idx }
  }).filter((g) => g.logs.length > 0) // 只显示有日志的阶段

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
      {/* 面板头部 */}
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

      {/* 日志内容 */}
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
              // 去重：按 content 去重（StrictMode 可能导致重复）
              const seen = new Set<string>()
              const deduped = group.logs.filter((l) => {
                const key = l.content
                if (seen.has(key)) return false
                seen.add(key)
                return true
              })
              const agentLogs = deduped.filter((l) => l.isAgentStep)
              // 工具调用只显示 end/error，跳过 start（因为 end 包含完整信息）
              const toolLogs = deduped.filter((l) => l.isToolCall && l.toolStatus !== 'start')
              // 普通日志：过滤掉分隔线（━）和空行
              const normalLogs = deduped.filter((l) => !l.isAgentStep && !l.isToolCall && !l.isError && l.content.trim() && !/^[━─═\-\s]+$/.test(l.content.trim()))
              const errorLogs = deduped.filter((l) => l.isError)

              const visibleCount = agentLogs.length + toolLogs.length + normalLogs.length + errorLogs.length

              return (
                <div key={group.key} className="border-b border-[#2a2a2a] last:border-b-0">
                  {/* 阶段标题 */}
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

                  {/* 展开的日志内容 */}
                  {isExpanded && (
                    <div className="px-4 pb-2 ml-4 border-l border-[#2a2a2a]">
                      {/* Agent 步骤 */}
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

                      {/* 工具调用 */}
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

                      {/* 普通日志 */}
                      {normalLogs.map((log) => (
                        <div key={log.id} className="py-0.5">
                          <p className="text-2xs text-text-secondary leading-relaxed">{log.content}</p>
                        </div>
                      ))}

                      {/* 错误日志 */}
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
      {/* 转写产物区域 */}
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
