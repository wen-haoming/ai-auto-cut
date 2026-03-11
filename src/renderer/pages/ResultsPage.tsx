import { useState, useEffect } from 'react'
import { useTaskStore } from '../store/useTaskStore'
import { ClipCandidateList } from '../components/ClipCandidateList'
import { PreviewPlayer } from '../components/PreviewPlayer'
import { SubtitleEditorPanel } from '../components/SubtitleEditorPanel'
import { ExportDrawer } from '../components/ExportDrawer'
import { Tabs, Button, message } from 'antd'
import {
  ArrowLeft,
  Download,
  RefreshCw,
  Scissors,
  Zap,
  Captions,
  FileText
} from 'lucide-react'
import { formatTime, formatDuration } from '@shared/utils/timecode'
import type { ClipCandidate, SummarySegment, SubtitleEntry } from '@shared/types/task'

export function ResultsPage() {
  const { currentTask, setCurrentPage } = useTaskStore()
  const [activeTab, setActiveTab] = useState('clips')
  const [exportOpen, setExportOpen] = useState(false)
  const [clips, setClips] = useState<ClipCandidate[]>([])
  const [summarySegments, setSummarySegments] = useState<SummarySegment[]>([])
  const [subtitles, setSubtitles] = useState<SubtitleEntry[]>([])
  const [previewTime, setPreviewTime] = useState(0)

  useEffect(() => {
    if (currentTask?.result) {
      setClips(currentTask.result.clips)
      setSummarySegments(currentTask.result.summary)
      setSubtitles(currentTask.result.subtitles)
    }
  }, [currentTask?.result])

  const selectedClips = clips.filter((c) => c.selected)
  const totalSelectedDuration = selectedClips.reduce((sum, c) => sum + c.duration, 0)
  const summaryTotalDuration = summarySegments.reduce((sum, s) => sum + s.duration, 0)

  const toggleClipSelection = (clipId: string) => {
    setClips((prev) => prev.map((c) => (c.id === clipId ? { ...c, selected: !c.selected } : c)))
  }

  const handleJumpToTime = (time: number) => setPreviewTime(time)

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
        <ClipCandidateList clips={clips} onToggleSelect={toggleClipSelection} onJumpTo={handleJumpToTime} />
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
      children: <ScriptTab clips={selectedClips} subtitles={subtitles} />
    }
  ]

  return (
    <div className="flex flex-col h-full">
      {/* 顶部操作栏 */}
      <div className="flex items-center justify-between px-3 h-8 border-b border-surface-700 shrink-0 bg-surface-850">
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
        <div className="flex items-center gap-1.5">
          <Button size="small" icon={<RefreshCw className="w-3 h-3" />} className="flex items-center gap-1 text-2xs">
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

      {/* 主内容 */}
      <div className="flex flex-1 overflow-hidden">
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* 视频预览 */}
          <div className="shrink-0 p-3 pb-1">
            <PreviewPlayer currentTime={previewTime} videoPath={currentTask?.videoMeta?.filePath} />
          </div>

          {/* Tab */}
          <div className="flex-1 overflow-hidden px-3 pb-2">
            <Tabs
              activeKey={activeTab}
              onChange={setActiveTab}
              items={tabItems}
              size="small"
              className="h-full [&_.ant-tabs-content]:h-full [&_.ant-tabs-tabpane]:h-full [&_.ant-tabs-tabpane]:overflow-y-auto"
            />
          </div>
        </div>
      </div>

      {/* 底部栏 */}
      <div className="flex items-center justify-between px-3 h-6 border-t border-surface-700 bg-surface-850 shrink-0">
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

      <ExportDrawer open={exportOpen} onClose={() => setExportOpen(false)} />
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
  subtitles
}: {
  clips: ClipCandidate[]
  subtitles: SubtitleEntry[]
}) {
  const handleCopy = () => {
    const text = clips
      .map((c, i) => `【片段${i + 1}】${c.title}\n时间: ${formatTime(c.startTime)} - ${formatTime(c.endTime)}\n摘要: ${c.summary}\n理由: ${c.reason}\n`)
      .join('\n')
    navigator.clipboard.writeText(text)
    message.success('已复制')
  }

  return (
    <div className="space-y-2 py-1">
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
