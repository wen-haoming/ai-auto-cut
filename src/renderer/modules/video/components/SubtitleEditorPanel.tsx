import { useState } from 'react'
import { formatSrtTime } from '@shared/utils/timecode'
import { Languages, Type } from 'lucide-react'
import type { SubtitleEntry } from '@shared/types/task'

interface SubtitleEditorPanelProps {
  subtitles: SubtitleEntry[]
  onUpdate: (updated: SubtitleEntry[]) => void
  onJumpTo: (time: number) => void
}

type ViewMode = 'cn' | 'bilingual'

export function SubtitleEditorPanel({ subtitles, onUpdate, onJumpTo }: SubtitleEditorPanelProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('bilingual')
  const [editingId, setEditingId] = useState<string | null>(null)

  const handleTextChange = (id: string, field: 'text' | 'translatedText', value: string) => {
    onUpdate(subtitles.map((s) => (s.id === id ? { ...s, [field]: value } : s)))
  }

  return (
    <div className="space-y-1 py-1">
      {/* 工具栏 */}
      <div className="flex items-center justify-between mb-1 px-1">
        <span className="text-2xs text-text-dim">{subtitles.length} 条字幕</span>
        <div className="flex items-center bg-surface-750 rounded-sm p-px">
          <button
            onClick={() => setViewMode('cn')}
            className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded-sm text-2xs cursor-pointer transition-colors border-none ${
              viewMode === 'cn' ? 'bg-brand-blue text-white' : 'bg-transparent text-text-muted hover:text-text-secondary'
            }`}
          >
            <Type className="w-2.5 h-2.5" />
            中文
          </button>
          <button
            onClick={() => setViewMode('bilingual')}
            className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded-sm text-2xs cursor-pointer transition-colors border-none ${
              viewMode === 'bilingual' ? 'bg-brand-blue text-white' : 'bg-transparent text-text-muted hover:text-text-secondary'
            }`}
          >
            <Languages className="w-2.5 h-2.5" />
            双语
          </button>
        </div>
      </div>

      {/* 字幕列表 */}
      {subtitles.map((sub) => (
        <div
          key={sub.id}
          className="panel-card panel-card-hover px-2.5 py-1.5 cursor-pointer"
          onClick={() => onJumpTo(sub.startTime)}
        >
          <div className="flex items-start gap-2">
            <div className="shrink-0 w-16">
              <span className="text-2xs font-mono text-brand-blue">#{sub.index}</span>
              <p className="text-2xs font-mono text-text-dim">{formatSrtTime(sub.startTime)}</p>
              <p className="text-2xs font-mono text-text-dim">{formatSrtTime(sub.endTime)}</p>
            </div>

            <div className="flex-1 min-w-0 space-y-0.5">
              {editingId === sub.id ? (
                <input
                  className="w-full bg-surface-850 text-xs text-text-primary p-1 rounded-sm border border-brand-blue/30 outline-none"
                  value={sub.text}
                  onChange={(e) => handleTextChange(sub.id, 'text', e.target.value)}
                  onBlur={() => setEditingId(null)}
                  autoFocus
                />
              ) : (
                <p
                  className="text-xs text-text-primary leading-relaxed hover:text-brand-blue transition-colors"
                  onDoubleClick={() => setEditingId(sub.id)}
                >
                  {sub.text}
                </p>
              )}

              {viewMode === 'bilingual' && sub.translatedText && (
                <p className="text-2xs text-text-dim italic leading-relaxed">{sub.translatedText}</p>
              )}
            </div>
          </div>
        </div>
      ))}

      {/* 导出 */}
      <div className="flex gap-1.5 pt-1.5">
        <button className="btn-secondary flex-1 px-2 py-1.5 text-center">导出中文 SRT</button>
        <button className="btn-secondary flex-1 px-2 py-1.5 text-center">导出双语 SRT</button>
      </div>
    </div>
  )
}
