import { useEffect, useRef } from 'react'
import { formatTime, formatDuration } from '@shared/utils/timecode'
import { Play, Star } from 'lucide-react'
import type { ClipCandidate } from '@shared/types/task'

interface ClipCandidateListProps {
  clips: ClipCandidate[]
  onToggleSelect: (clipId: string) => void
  onJumpTo: (time: number) => void
  /** 点击播放切片：以独立片段方式播放 */
  onPlayClip?: (clip: ClipCandidate) => void
  /** 当前选中/高亮的切片 ID */
  activeClipId?: string | null
}

export function ClipCandidateList({ clips, onToggleSelect, onJumpTo, onPlayClip, activeClipId }: ClipCandidateListProps) {
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map())

  // 当 activeClipId 变化时，自动滚动到对应切片
  useEffect(() => {
    if (activeClipId) {
      const el = itemRefs.current.get(activeClipId)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }
    }
  }, [activeClipId])

  return (
    <div className="space-y-1 py-1">
      {clips.map((clip) => {
        const isActive = clip.id === activeClipId
        return (
        <div
          key={clip.id}
          ref={(el) => { if (el) itemRefs.current.set(clip.id, el); else itemRefs.current.delete(clip.id) }}
          className={`
            panel-card px-3 py-2 cursor-pointer group transition-colors duration-100
            ${isActive
              ? 'border-brand-blue bg-brand-blue/10 shadow-[0_0_8px_rgba(41,204,255,0.15)]'
              : clip.selected
                ? 'border-brand-blue/30 bg-brand-blue/5'
                : 'panel-card-hover'}
          `}
          onClick={() => onPlayClip ? onPlayClip(clip) : onJumpTo(clip.startTime)}
        >
          <div className="flex items-center gap-2.5">
            {/* 选择框 */}
            <button
              onClick={(e) => { e.stopPropagation(); onToggleSelect(clip.id) }}
              className={`
                w-3.5 h-3.5 rounded-sm border flex items-center justify-center shrink-0 cursor-pointer transition-colors p-0
                ${clip.selected ? 'border-brand-blue bg-brand-blue' : 'border-surface-500 hover:border-brand-blue/50'}
              `}
            >
              {clip.selected && (
                <svg className="w-2 h-2 text-white" fill="none" viewBox="0 0 12 12">
                  <path d="M10 3L4.5 8.5 2 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </button>

            {/* 缩略图 */}
            <div className="w-20 h-11 rounded-sm bg-surface-900 flex items-center justify-center shrink-0 relative border border-surface-700 group-hover:border-surface-600">
              <Play className="w-3 h-3 text-text-dim group-hover:text-text-muted" />
              <div className="absolute bottom-0.5 right-0.5 px-0.5 py-px rounded-sm bg-black/70 text-2xs text-white font-mono">
                {formatDuration(clip.duration)}
              </div>
            </div>

            {/* 信息 */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-text-primary truncate">{clip.title}</span>
                <div className="flex items-center gap-0.5 shrink-0 ml-2">
                  <Star className="w-2.5 h-2.5 text-brand-orange fill-brand-orange" />
                  <span className="text-2xs font-medium text-brand-orange">{clip.score}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="text-2xs text-text-muted font-mono">
                  {formatTime(clip.startTime)} - {formatTime(clip.endTime)}
                </span>
                <span className="text-2xs text-text-dim truncate">{clip.reason}</span>
              </div>
              <p className="text-2xs text-text-dim mt-0.5 line-clamp-1">{clip.summary}</p>
            </div>
          </div>
        </div>
        )
      })}
    </div>
  )
}
