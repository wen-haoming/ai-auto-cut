import type { TimelineAction, TimelineRow } from '@xzdarcy/timeline-engine'
import type { ClipCandidate, SubtitleEntry } from '@shared/types/task'

/** 轨道 action 的自定义数据 */
export interface ClipActionData {
  /** 关联的 ClipCandidate ID */
  clipId: string
  /** 切片标题 */
  title: string
  /** 切片评分 */
  score: number
  /** 是否选中 */
  selected: boolean
}

/** 音频轨道 action 数据 */
export interface AudioActionData {
  type: 'audio'
  label: string
}

/** 字幕轨道 action 数据 */
export interface SubtitleActionData {
  type: 'subtitle'
  text: string
  subtitleId: string
}

/** 扩展的 TimelineAction，携带切片数据 */
export type ClipTimelineAction = TimelineAction & {
  data: ClipActionData
}

/** 音频轨道 action */
export type AudioTimelineAction = TimelineAction & {
  data: AudioActionData
}

/** 字幕轨道 action */
export type SubtitleTimelineAction = TimelineAction & {
  data: SubtitleActionData
}

/** 扩展的 TimelineRow */
export type ClipTimelineRow = TimelineRow & {
  actions: (ClipTimelineAction | AudioTimelineAction | SubtitleTimelineAction)[]
  trackType?: 'clip' | 'audio' | 'subtitle'
}

/** 轨道 ID 常量 */
const MAIN_TRACK_ID = 'main-video-track'
const AUDIO_TRACK_ID = 'audio-track'
const SUBTITLE_TRACK_ID = 'subtitle-track'

/**
 * 将 ClipCandidate 数组转换为 Timeline 所需的 TimelineRow 数据
 * 包含：切片轨道 + 音频轨道 + 字幕轨道
 */
export function clipsToTimelineData(
  clips: ClipCandidate[],
  videoDuration?: number,
  subtitles?: SubtitleEntry[]
): ClipTimelineRow[] {
  // 切片轨道
  const clipActions: ClipTimelineAction[] = (clips || []).map((clip) => ({
    id: clip.id,
    start: clip.startTime,
    end: clip.endTime,
    effectId: clip.selected ? 'selected' : 'unselected',
    data: {
      clipId: clip.id,
      title: clip.title,
      score: clip.score,
      selected: clip.selected
    }
  }))

  const rows: ClipTimelineRow[] = [
    {
      id: MAIN_TRACK_ID,
      actions: clipActions,
      trackType: 'clip'
    }
  ]

  // 音频轨道：显示整个视频时长的音频条
  const dur = videoDuration || getTimelineDuration(clips, videoDuration)
  if (dur > 0) {
    rows.push({
      id: AUDIO_TRACK_ID,
      actions: [
        {
          id: 'audio-full',
          start: 0,
          end: dur,
          effectId: 'audio',
          movable: false,
          flexible: false,
          data: {
            type: 'audio' as const,
            label: '音频'
          }
        }
      ] as AudioTimelineAction[],
      trackType: 'audio'
    })
  }

  // 字幕轨道
  const subtitleActions: SubtitleTimelineAction[] = (subtitles || []).map((sub, idx) => ({
    id: `sub-${sub.id || idx}`,
    start: sub.startTime,
    end: sub.endTime,
    effectId: 'subtitle',
    movable: false,
    flexible: false,
    data: {
      type: 'subtitle' as const,
      text: sub.text,
      subtitleId: sub.id || `sub-${idx}`
    }
  }))

  rows.push({
    id: SUBTITLE_TRACK_ID,
    actions: subtitleActions,
    trackType: 'subtitle'
  })

  return rows
}

/**
 * 将 Timeline action 的变更映射回 ClipCandidate 的部分更新
 * 用于轨道拖拽后同步数据
 */
export function timelineActionToClipUpdate(
  action: ClipTimelineAction
): { clipId: string; startTime: number; endTime: number; duration: number } {
  return {
    clipId: action.data.clipId,
    startTime: action.start,
    endTime: action.end,
    duration: action.end - action.start
  }
}

/**
 * 计算视频总时长（用于设置 Timeline 的 maxScaleCount）
 * 取所有切片中最大的 endTime，并留出 10% 的余量
 */
export function getTimelineDuration(clips: ClipCandidate[], videoDuration?: number): number {
  if (videoDuration && videoDuration > 0) {
    return videoDuration
  }
  if (!clips || clips.length === 0) return 60 // 默认 60 秒
  const maxEnd = Math.max(...clips.map((c) => c.endTime))
  return Math.ceil(maxEnd * 1.1)
}
