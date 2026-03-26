import { useEffect, useMemo, useRef, useCallback, useState } from 'react'
import { Timeline } from '@xzdarcy/react-timeline-editor'
import type { TimelineAction, TimelineRow } from '@xzdarcy/timeline-engine'
import { clipsToTimelineData, getTimelineDuration } from '../utils/timeline'
import type { ClipTimelineAction, SubtitleTimelineAction, ClipTimelineRow } from '../utils/timeline'
import type { ClipCandidate, SubtitleEntry } from '@shared/types/task'
import { Layers } from 'lucide-react'

interface TimelineEditorProps {
  /** 切片数据 */
  clips: ClipCandidate[]
  /** 视频总时长（秒） */
  videoDuration?: number
  /** 当前游标时间（秒） */
  cursorTime?: number
  /** 当前选中的切片 ID */
  activeClipId?: string | null
  /** 切片时间范围变更回调 */
  onActionChanged?: (clipId: string, startTime: number, endTime: number) => void
  /** 点击切片回调 */
  onClickAction?: (clipId: string) => void
  /** 游标时间变更回调 */
  onCursorChange?: (time: number) => void
  /** 双击切片回调（循环播放） */
  onDoubleClickAction?: (clipId: string, startTime: number, endTime: number) => void
  /** 是否禁用（分析中） */
  disabled?: boolean
  /** 字幕数据 */
  subtitles?: SubtitleEntry[]
}

/** 自定义 action 渲染器 — 切片 */
function ClipActionRenderer(props: {
  action: ClipTimelineAction
  row: TimelineRow
  isActive: boolean
}) {
  const { action, isActive } = props
  const data = action.data

  return (
    <div
      className={`
        h-full w-full rounded-sm flex items-center px-2 overflow-hidden cursor-pointer
        transition-all duration-100 select-none
        ${data.selected
          ? isActive
            ? 'bg-brand-blue/90 border border-brand-blue shadow-[0_0_8px_rgba(41,204,255,0.4)]'
            : 'bg-brand-blue/60 border border-brand-blue/40'
          : isActive
            ? 'bg-surface-500/80 border border-surface-400 shadow-[0_0_6px_rgba(255,255,255,0.15)]'
            : 'bg-surface-600/60 border border-surface-600/40'
        }
      `}
    >
      <span className={`text-2xs truncate font-medium ${data.selected ? 'text-white' : 'text-text-muted'}`}>
        {data.title}
      </span>
      <span className={`text-2xs ml-auto shrink-0 ${data.selected ? 'text-white/70' : 'text-text-dim'}`}>
        {data.score}
      </span>
    </div>
  )
}

/** 自定义 action 渲染器 — 音频 */
function AudioActionRenderer() {
  return (
    <div className="h-full w-full rounded-sm overflow-hidden bg-emerald-700/30 border border-emerald-600/30 flex items-center relative">
      {/* 模拟波形 */}
      <div className="absolute inset-0 flex items-center px-0.5">
        {Array.from({ length: 120 }, (_, i) => (
          <div
            key={i}
            className="flex-1 mx-px bg-emerald-500/50 rounded-sm"
            style={{
              height: `${15 + Math.sin(i * 0.3) * 25 + Math.sin(i * 0.7) * 15 + (Math.sin(i * 1.3) > 0 ? 10 : 0)}%`,
            }}
          />
        ))}
      </div>
    </div>
  )
}

/** 自定义 action 渲染器 — 字幕 */
function SubtitleActionRenderer(props: { action: SubtitleTimelineAction }) {
  const { action } = props
  const data = action.data

  return (
    <div className="h-full w-full rounded-sm overflow-hidden bg-amber-700/25 border border-amber-600/25 flex items-center px-1.5 cursor-default">
      <span className="text-2xs text-amber-200/80 truncate">{data.text}</span>
    </div>
  )
}

/** 缩放范围常量 */
const MIN_SCALE_WIDTH = 30
const MAX_SCALE_WIDTH = 500
const ZOOM_STEP = 1.15

export function TimelineEditor({
  clips,
  videoDuration,
  cursorTime = 0,
  activeClipId,
  onActionChanged,
  onClickAction,
  onCursorChange,
  onDoubleClickAction,
  disabled = false,
  subtitles
}: TimelineEditorProps) {
  const timelineRef = useRef<any>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const lastDoubleClickRef = useRef<number>(0)
  const [containerWidth, setContainerWidth] = useState(0)
  // 用户手动缩放的 scaleWidth，null 表示自动适配
  const [userScaleWidth, setUserScaleWidth] = useState<number | null>(null)

  // 监听容器宽度变化
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width)
      }
    })
    observer.observe(el)
    setContainerWidth(el.clientWidth)
    return () => observer.disconnect()
  }, [])

  // 转换切片数据为 Timeline 格式（含音频 + 字幕轨道）
  const timelineData = useMemo(
    () => clipsToTimelineData(clips, videoDuration, subtitles),
    [clips, videoDuration, subtitles]
  )
  const totalDuration = useMemo(() => getTimelineDuration(clips, videoDuration), [clips, videoDuration])

  // 计算刻度配置 — 让轨道精确撑满容器宽度
  const scaleConfig = useMemo(() => {
    const startLeft = 20
    const availableWidth = Math.max(200, containerWidth - startLeft)

    // 选择合适的 scale（每个刻度代表的秒数）
    // 根据总时长选择合理的刻度间隔
    let scale: number
    if (totalDuration <= 30) scale = 1
    else if (totalDuration <= 120) scale = 5
    else if (totalDuration <= 300) scale = 10
    else if (totalDuration <= 600) scale = 15
    else if (totalDuration <= 1800) scale = 30
    else scale = 60

    const scaleCount = Math.ceil(totalDuration / scale)

    // 自动适配的 scaleWidth：让轨道刚好撑满
    const autoScaleWidth = Math.max(MIN_SCALE_WIDTH, Math.floor(availableWidth / scaleCount))

    // 如果用户手动缩放了，使用用户的值；否则使用自动适配值
    const scaleWidth = userScaleWidth !== null ? userScaleWidth : autoScaleWidth

    return {
      scale,
      scaleWidth,
      startLeft,
      // maxScaleCount 需要足够大以容纳所有内容
      maxScaleCount: Math.max(scaleCount, Math.ceil((availableWidth) / scaleWidth) + 1)
    }
  }, [totalDuration, containerWidth, userScaleWidth])

  // Ctrl/Cmd + 滚轮缩放
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const handleWheel = (e: WheelEvent) => {
      // 只在 Ctrl（Windows/Linux）或 Meta（Mac）按下时缩放
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      e.stopPropagation()

      setUserScaleWidth((prev) => {
        const current = prev !== null ? prev : scaleConfig.scaleWidth
        const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP
        const newWidth = Math.round(Math.max(MIN_SCALE_WIDTH, Math.min(MAX_SCALE_WIDTH, current * factor)))
        return newWidth
      })
    }

    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleWheel)
  }, [scaleConfig.scaleWidth])

  // 双击重置缩放（回到自动适配）
  const handleDoubleClickTimeArea = useCallback(() => {
    setUserScaleWidth(null)
  }, [])

  // 同步外部游标时间到 Timeline
  useEffect(() => {
    if (timelineRef.current && cursorTime >= 0) {
      timelineRef.current.setTime(cursorTime)
    }
  }, [cursorTime])

  // action 变更处理（拖拽边界或整体移动后）
  const handleActionMoveEnd = useCallback(
    (params: { action: TimelineAction; row: TimelineRow; start: number; end: number }) => {
      const action = params.action as ClipTimelineAction
      if (action.data && 'clipId' in action.data && onActionChanged) {
        onActionChanged(action.data.clipId, params.start, params.end)
      }
    },
    [onActionChanged]
  )

  const handleActionResizeEnd = useCallback(
    (params: { action: TimelineAction; row: TimelineRow; start: number; end: number; dir: string }) => {
      const action = params.action as ClipTimelineAction
      if (action.data && 'clipId' in action.data && onActionChanged) {
        onActionChanged(action.data.clipId, params.start, params.end)
      }
    },
    [onActionChanged]
  )

  // 点击 action
  const handleClickAction = useCallback(
    (_e: React.MouseEvent, params: { action: TimelineAction; row: TimelineRow }) => {
      const action = params.action as ClipTimelineAction
      const now = Date.now()

      // 只处理切片轨道的点击
      if (!action.data || !('clipId' in action.data)) return

      // 双击检测（300ms 内连续点击同一 action）
      if (now - lastDoubleClickRef.current < 300 && action.data) {
        onDoubleClickAction?.(action.data.clipId, action.start, action.end)
        lastDoubleClickRef.current = 0
        return
      }
      lastDoubleClickRef.current = now

      if (action.data && onClickAction) {
        onClickAction(action.data.clipId)
      }
    },
    [onClickAction, onDoubleClickAction]
  )

  // 游标变更
  const handleCursorDragEnd = useCallback(
    (time: number) => {
      onCursorChange?.(time)
    },
    [onCursorChange]
  )

  // 自定义 action 渲染
  const getActionRender = useCallback(
    (action: TimelineAction, row: TimelineRow) => {
      const trackRow = row as ClipTimelineRow

      // 音频轨道
      if (trackRow.trackType === 'audio') {
        return <AudioActionRenderer />
      }

      // 字幕轨道
      if (trackRow.trackType === 'subtitle') {
        return <SubtitleActionRenderer action={action as SubtitleTimelineAction} />
      }

      // 切片轨道
      const clipAction = action as ClipTimelineAction
      const isActive = clipAction.data?.clipId === activeClipId
      return <ClipActionRenderer action={clipAction} row={row} isActive={isActive} />
    },
    [activeClipId]
  )

  // 空数据状态
  if (!clips || clips.length === 0) {
    return (
      <div ref={containerRef} className="h-full flex flex-col items-center justify-center bg-surface-900 rounded-lg border border-surface-700/50 relative">
        <Layers className="w-8 h-8 text-text-dim mb-2 opacity-30" />
        <p className="text-sm text-text-dim">{disabled ? 'AI 分析中...' : '暂无切片数据'}</p>
        <p className="text-2xs text-text-dim mt-1">{disabled ? '分析完成后将自动显示时间线' : '请先进行 AI 分析'}</p>
        {disabled && (
          <div className="mt-3 flex items-center gap-2">
            <div className="w-1.5 h-1.5 rounded-full bg-brand-blue animate-pulse" />
            <div className="w-1.5 h-1.5 rounded-full bg-brand-blue animate-pulse" style={{ animationDelay: '0.3s' }} />
            <div className="w-1.5 h-1.5 rounded-full bg-brand-blue animate-pulse" style={{ animationDelay: '0.6s' }} />
          </div>
        )}
      </div>
    )
  }

  return (
    <div ref={containerRef} className="h-full timeline-editor-wrapper bg-surface-900 rounded-lg overflow-hidden relative">
      {disabled && (
        <div className="absolute inset-0 z-10 bg-surface-900/60 flex items-center justify-center backdrop-blur-[1px] rounded-lg">
          <div className="flex items-center gap-2 text-text-muted">
            <div className="w-1.5 h-1.5 rounded-full bg-brand-blue animate-pulse" />
            <span className="text-xs">分析中，完成后可编辑</span>
          </div>
        </div>
      )}

      {/* 缩放提示 */}
      {userScaleWidth !== null && (
        <div className="absolute top-1 right-2 z-20 flex items-center gap-1.5 px-2 py-0.5 rounded bg-surface-700/80 text-2xs text-text-muted select-none">
          <span>缩放: {Math.round((userScaleWidth / MIN_SCALE_WIDTH) * 100)}%</span>
          <button
            onClick={() => setUserScaleWidth(null)}
            className="text-text-dim hover:text-text-primary cursor-pointer bg-transparent border-none p-0 text-2xs underline"
          >
            重置
          </button>
        </div>
      )}

      <Timeline
        ref={timelineRef}
        editorData={timelineData as TimelineRow[]}
        effects={{
          selected: {
            id: 'selected',
            name: '已选切片'
          },
          unselected: {
            id: 'unselected',
            name: '未选切片'
          },
          audio: {
            id: 'audio',
            name: '音频'
          },
          subtitle: {
            id: 'subtitle',
            name: '字幕'
          }
        }}
        scale={scaleConfig.scale}
        scaleWidth={scaleConfig.scaleWidth}
        startLeft={scaleConfig.startLeft}
        maxScaleCount={scaleConfig.maxScaleCount}
        autoScroll={false}
        dragLine
        getActionRender={getActionRender}
        onActionMoveEnd={handleActionMoveEnd}
        onActionResizeEnd={handleActionResizeEnd}
        onClickAction={handleClickAction}
        onCursorDragEnd={handleCursorDragEnd}
        onClickTimeArea={(time) => {
          onCursorChange?.(time)
          return undefined
        }}
      />
    </div>
  )
}
