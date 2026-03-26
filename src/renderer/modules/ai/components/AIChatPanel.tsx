import { useState, useCallback, useRef, useEffect, useMemo } from 'react'
import { Bubble, Sender } from '@ant-design/x'
import type { BubbleProps } from '@ant-design/x'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Sparkles, Scissors, RotateCcw, Target, Lightbulb, Loader2,
  Play, Clock, Star, ChevronRight, Check, AlertCircle, Zap,
  Undo2, Redo2
} from 'lucide-react'
import { useTaskStore } from '../../../store/useTaskStore'
import { useSettingsStore } from '../store/useSettingsStore'
import type { ClipCandidate } from '@shared/types/task'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

// ============================================================
// 类型定义
// ============================================================

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: number
  /** 是否正在流式输出中 */
  streaming?: boolean
  /** 解析出的操作卡片 */
  actions?: ParsedAction[]
}

/** 从 AI 回复中解析出的操作 */
interface ParsedAction {
  type: 'update_clip' | 'suggest_clips' | 'analysis_card'
  data: any
}

/** 快捷指令 */
interface QuickCommand {
  key: string
  icon: React.ReactNode
  label: string
  description: string
  /** 生成发送给 AI 的消息 */
  getMessage: (activeClip?: ClipCandidate | null) => string
  /** 是否需要选中切片 */
  needsClip?: boolean
}

// ============================================================
// 工具函数
// ============================================================

/** 格式化秒数为 MM:SS */
function formatSec(seconds: number): string {
  const s = Number(seconds) || 0
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`
}

/**
 * 健壮的时间解析：支持多种格式
 * - 纯数字（秒）: 90 → 90
 * - MM:SS: "1:30" → 90
 * - HH:MM:SS: "0:01:30" → 90
 * - 带单位: "1分30秒" → 90
 */
function parseTime(value: any): number {
  if (typeof value === 'number' && !isNaN(value)) return value
  if (typeof value !== 'string') return 0
  const str = value.trim()
  // 纯数字
  if (/^\d+(\.\d+)?$/.test(str)) return parseFloat(str)
  // HH:MM:SS 或 MM:SS
  const colonMatch = str.match(/^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/)
  if (colonMatch) {
    const h = parseInt(colonMatch[1] || '0', 10)
    const m = parseInt(colonMatch[2], 10)
    const s = parseFloat(colonMatch[3])
    return h * 3600 + m * 60 + s
  }
  // 中文格式: "1分30秒"
  const cnMatch = str.match(/(\d+)\s*分\s*(\d+)?\s*秒?/)
  if (cnMatch) {
    return parseInt(cnMatch[1], 10) * 60 + parseInt(cnMatch[2] || '0', 10)
  }
  return Number(str) || 0
}

/** 从 AI 回复中解析 action 块 */
function parseActions(content: string): { text: string; actions: ParsedAction[] } {
  const actions: ParsedAction[] = []
  // 匹配 ```action ... ``` 块
  const actionRegex = /```action\s*\n([\s\S]*?)\n```/g
  let cleanText = content
  let match: RegExpExecArray | null

  while ((match = actionRegex.exec(content)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim())
      if (parsed.type && parsed.data) {
        actions.push(parsed as ParsedAction)
      }
    } catch {
      // JSON 解析失败，忽略
    }
    cleanText = cleanText.replace(match[0], '')
  }

  return { text: cleanText.trim(), actions }
}

/** 生成唯一 ID */
function genId(): string {
  return 'chat-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

// ============================================================
// 快捷指令配置
// ============================================================

const QUICK_COMMANDS: QuickCommand[] = [
  {
    key: 'analyze_clip',
    icon: <Target className="w-3.5 h-3.5" />,
    label: '分析此切片',
    description: '深入分析当前选中切片的内容质量',
    needsClip: true,
    getMessage: (clip) => clip
      ? `请深入分析这个切片：「${clip.title}」（${formatSec(clip.startTime)}-${formatSec(clip.endTime)}）。分析其内容质量、信息密度、观众吸引力，并给出优化建议。`
      : ''
  },
  {
    key: 'optimize_title',
    icon: <Lightbulb className="w-3.5 h-3.5" />,
    label: '优化标题',
    description: '为选中切片生成更好的标题和摘要',
    needsClip: true,
    getMessage: (clip) => clip
      ? `请为切片「${clip.title}」优化标题和摘要，使其更吸引人、更准确地反映内容。请用 update_clip 操作块返回建议。`
      : ''
  },
  {
    key: 'reanalyze_focus',
    icon: <RotateCcw className="w-3.5 h-3.5" />,
    label: '按侧重点重新分析',
    description: '指定侧重点重新分析整个视频',
    getMessage: () => '我想按照特定的侧重点重新分析这个视频。请问你希望我侧重哪个方面？比如：\n1. 精彩高光时刻\n2. 知识干货内容\n3. 情感共鸣片段\n4. 争议/讨论热点\n5. 其他（请描述）\n\n请告诉我你的偏好，我会据此生成新的切片方案。'
  },
  {
    key: 'merge_suggest',
    icon: <Scissors className="w-3.5 h-3.5" />,
    label: '切片优化建议',
    description: '分析所有切片，给出合并/拆分建议',
    getMessage: () => '请分析当前所有切片的整体质量，给出优化建议：哪些切片可以合并？哪些切片应该拆分？哪些切片评分可能不准确？请用 analysis_card 操作块展示分析结果。'
  }
]

// ============================================================
// 子组件：AI 头像
// ============================================================

function AIAvatar() {
  return (
    <div className="w-7 h-7 rounded-lg bg-brand-gradient flex items-center justify-center shrink-0">
      <Sparkles className="w-3.5 h-3.5 text-white" />
    </div>
  )
}

// ============================================================
// 子组件：分析结果卡片
// ============================================================

function AnalysisCard({ data }: { data: { title: string; points: string[]; suggestion?: string } }) {
  return (
    <div className="mt-2 rounded-lg border border-brand-blue/20 bg-brand-blue/5 overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 bg-brand-blue/10 border-b border-brand-blue/20">
        <Zap className="w-3.5 h-3.5 text-brand-blue" />
        <span className="text-xs font-medium text-brand-blue">{data.title}</span>
      </div>
      <div className="px-3 py-2 space-y-1.5">
        {data.points?.map((point, i) => (
          <div key={i} className="flex items-start gap-2 text-xs text-text-secondary">
            <ChevronRight className="w-3 h-3 text-brand-blue shrink-0 mt-0.5" />
            <span>{point}</span>
          </div>
        ))}
        {data.suggestion && (
          <div className="mt-2 pt-2 border-t border-surface-700">
            <div className="flex items-start gap-2 text-xs text-text-primary">
              <Lightbulb className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
              <span>{data.suggestion}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ============================================================
// 子组件：切片建议卡片
// ============================================================

function ClipSuggestionCard({
  data,
  onApply
}: {
  data: { clips: Array<{ title: string; startTime: number; endTime: number; summary: string; reason: string; score: number }> }
  onApply?: (clips: any[]) => void
}) {
  return (
    <div className="mt-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 bg-emerald-500/10 border-b border-emerald-500/20">
        <div className="flex items-center gap-2">
          <Scissors className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-xs font-medium text-emerald-400">建议切片方案（{data.clips?.length || 0} 个）</span>
        </div>
        {onApply && (
          <button
            onClick={() => onApply(data.clips)}
            className="flex items-center gap-1 px-2 py-0.5 rounded text-2xs font-medium text-emerald-400 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 cursor-pointer transition-colors"
          >
            <Check className="w-3 h-3" />
            应用方案
          </button>
        )}
      </div>
      <div className="px-3 py-2 space-y-2 max-h-[240px] overflow-y-auto">
        {data.clips?.map((clip, i) => (
          <div key={i} className="flex items-start gap-2 p-2 rounded-md bg-surface-800/50">
            <div className="w-5 h-5 rounded-full bg-emerald-500/15 flex items-center justify-center shrink-0 mt-0.5">
              <span className="text-[10px] font-bold text-emerald-400">{i + 1}</span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-text-primary truncate">{clip.title}</span>
                <span className="text-[10px] text-text-dim shrink-0 flex items-center gap-0.5">
                  <Star className="w-2.5 h-2.5 text-amber-400" />
                  {clip.score}
                </span>
              </div>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="text-[10px] text-text-muted flex items-center gap-0.5">
                  <Clock className="w-2.5 h-2.5" />
                  {formatSec(clip.startTime)} - {formatSec(clip.endTime)}
                </span>
              </div>
              <p className="text-[11px] text-text-muted mt-1 line-clamp-2">{clip.summary}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ============================================================
// 子组件：切片更新建议卡片
// ============================================================

function ClipUpdateCard({
  data,
  onApply
}: {
  data: { clipId: string; title?: string; summary?: string; reason?: string; score?: number }
  onApply?: (data: any) => void
}) {
  const { editorClips } = useTaskStore()
  const clip = editorClips.find(c => c.id === data.clipId)

  return (
    <div className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 bg-amber-500/10 border-b border-amber-500/20">
        <div className="flex items-center gap-2">
          <Lightbulb className="w-3.5 h-3.5 text-amber-400" />
          <span className="text-xs font-medium text-amber-400">切片优化建议</span>
        </div>
        {onApply && (
          <button
            onClick={() => onApply(data)}
            className="flex items-center gap-1 px-2 py-0.5 rounded text-2xs font-medium text-amber-400 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 cursor-pointer transition-colors"
          >
            <Check className="w-3 h-3" />
            采纳
          </button>
        )}
      </div>
      <div className="px-3 py-2 space-y-1.5 text-xs">
        {clip && (
          <div className="text-text-dim text-[10px] mb-1">
            原切片：{clip.title}（{formatSec(clip.startTime)}-{formatSec(clip.endTime)}）
          </div>
        )}
        {data.title && (
          <div className="flex items-center gap-2">
            <span className="text-text-muted shrink-0">标题：</span>
            <span className="text-text-primary font-medium">{data.title}</span>
          </div>
        )}
        {data.summary && (
          <div className="flex items-start gap-2">
            <span className="text-text-muted shrink-0">摘要：</span>
            <span className="text-text-secondary">{data.summary}</span>
          </div>
        )}
        {data.reason && (
          <div className="flex items-start gap-2">
            <span className="text-text-muted shrink-0">理由：</span>
            <span className="text-text-secondary">{data.reason}</span>
          </div>
        )}
        {data.score !== undefined && (
          <div className="flex items-center gap-2">
            <span className="text-text-muted shrink-0">评分：</span>
            <span className="text-amber-400 font-medium flex items-center gap-0.5">
              <Star className="w-3 h-3" />
              {data.score}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

// ============================================================
// 主组件
// ============================================================

export function AIChatPanel() {
  const {
    currentTask,
    editorClips,
    activeClipId,
    setEditorClips
  } = useTaskStore()
  const { settings } = useSettingsStore()

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [inputValue, setInputValue] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const currentChatIdRef = useRef<string>('')
  const streamingMsgIdRef = useRef<string>('')

  // ---- Undo / Redo 历史栈 ----
  const [clipHistory, setClipHistory] = useState<ClipCandidate[][]>([])
  const [clipFuture, setClipFuture] = useState<ClipCandidate[][]>([])

  /** 将当前切片状态压入历史栈 */
  const pushClipHistory = useCallback((currentClips: ClipCandidate[]) => {
    setClipHistory(prev => [...prev.slice(-30), currentClips]) // 最多保留 30 步
    setClipFuture([]) // 新操作清空 redo 栈
  }, [])

  /** 撤销 */
  const handleUndo = useCallback(() => {
    if (clipHistory.length === 0) return
    const prev = [...clipHistory]
    const lastState = prev.pop()!
    setClipHistory(prev)
    setClipFuture(f => [...f, editorClips]) // 当前状态压入 redo 栈
    setEditorClips(lastState)
  }, [clipHistory, editorClips, setEditorClips])

  /** 重做 */
  const handleRedo = useCallback(() => {
    if (clipFuture.length === 0) return
    const future = [...clipFuture]
    const nextState = future.pop()!
    setClipFuture(future)
    setClipHistory(h => [...h, editorClips]) // 当前状态压入 undo 栈
    setEditorClips(nextState)
  }, [clipFuture, editorClips, setEditorClips])

  // 当前选中的切片
  const activeClip = useMemo(
    () => activeClipId ? editorClips.find(c => c.id === activeClipId) || null : null,
    [activeClipId, editorClips]
  )

  // 自动滚动
  useEffect(() => {
    if (scrollRef.current) {
      requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop = scrollRef.current.scrollHeight
        }
      })
    }
  }, [messages])

  // 注册流式监听
  useEffect(() => {
    if (!electronAPI) return

    const unsubStream = electronAPI.onAIChatStream?.((chatId: string, _chunk: string, fullText: string) => {
      if (chatId !== currentChatIdRef.current) return
      setMessages(prev => prev.map(msg =>
        msg.id === streamingMsgIdRef.current
          ? { ...msg, content: fullText, streaming: true }
          : msg
      ))
    })

    const unsubEnd = electronAPI.onAIChatStreamEnd?.((chatId: string, fullText: string) => {
      if (chatId !== currentChatIdRef.current) return
      const { text, actions } = parseActions(fullText)
      setMessages(prev => prev.map(msg =>
        msg.id === streamingMsgIdRef.current
          ? { ...msg, content: text || fullText, streaming: false, actions }
          : msg
      ))
      setIsLoading(false)
    })

    const unsubError = electronAPI.onAIChatStreamError?.((chatId: string, error: string) => {
      if (chatId !== currentChatIdRef.current) return
      setMessages(prev => prev.map(msg =>
        msg.id === streamingMsgIdRef.current
          ? { ...msg, content: `❌ AI 回复失败：${error}`, streaming: false }
          : msg
      ))
      setIsLoading(false)
    })

    return () => {
      unsubStream?.()
      unsubEnd?.()
      unsubError?.()
    }
  }, [])

  /** 发送消息给 AI */
  const sendMessage = useCallback(async (text: string) => {
    if (!text.trim() || isLoading) return
    if (!settings.llm.apiKey) {
      setMessages(prev => [...prev, {
        id: genId(),
        role: 'assistant',
        content: '⚠️ 请先在设置中配置 API Key，才能使用 AI 对话功能。',
        timestamp: Date.now()
      }])
      return
    }

    const userMsg: ChatMessage = {
      id: genId(),
      role: 'user',
      content: text,
      timestamp: Date.now()
    }

    const aiMsgId = genId()
    const aiMsg: ChatMessage = {
      id: aiMsgId,
      role: 'assistant',
      content: '',
      timestamp: Date.now() + 1,
      streaming: true
    }

    setMessages(prev => [...prev, userMsg, aiMsg])
    setInputValue('')
    setIsLoading(true)

    const chatId = genId()
    currentChatIdRef.current = chatId
    streamingMsgIdRef.current = aiMsgId

    // 构建上下文
    const context = {
      videoFileName: currentTask?.videoMeta?.fileName,
      videoDuration: currentTask?.videoMeta?.duration,
      transcript: currentTask?.result?.transcript,
      clips: editorClips,
      activeClip,
      history: messages
        .filter(m => !m.streaming)
        .map(m => ({ role: m.role, content: m.content }))
    }

    try {
      await electronAPI.aiChatSend(chatId, text, context)
    } catch (err: any) {
      setMessages(prev => prev.map(msg =>
        msg.id === aiMsgId
          ? { ...msg, content: `❌ 发送失败：${err.message}`, streaming: false }
          : msg
      ))
      setIsLoading(false)
    }
  }, [isLoading, settings.llm.apiKey, currentTask, editorClips, activeClip, messages])

  /** 处理快捷指令点击 */
  const handleQuickCommand = useCallback((cmd: QuickCommand) => {
    if (cmd.needsClip && !activeClip) {
      setMessages(prev => [...prev, {
        id: genId(),
        role: 'assistant',
        content: '💡 请先在左侧切片列表或时间线中选中一个切片，再使用此功能。',
        timestamp: Date.now()
      }])
      return
    }
    const msg = cmd.getMessage(activeClip)
    if (msg) sendMessage(msg)
  }, [activeClip, sendMessage])

  /** 应用切片建议方案 */
  const handleApplyClipSuggestion = useCallback((suggestedClips: any[]) => {
    if (!suggestedClips || suggestedClips.length === 0) return
    // 保存当前状态到历史栈
    pushClipHistory(editorClips)
    const newClips: ClipCandidate[] = suggestedClips.map((c: any) => {
      const start = parseTime(c.startTime)
      const end = parseTime(c.endTime)
      return {
        id: genId(),
        title: c.title || '未命名',
        startTime: start,
        endTime: end,
        duration: Math.max(0, end - start),
        summary: c.summary || '',
        reason: c.reason || '',
        score: Math.min(100, Math.max(0, Number(c.score) || 50)),
        selected: (Number(c.score) || 50) >= 60
      }
    })
    setEditorClips(newClips)
    setMessages(prev => [...prev, {
      id: genId(),
      role: 'assistant',
      content: `✅ 已应用新的切片方案，共 ${newClips.length} 个切片。你可以在左侧列表和时间线中查看。`,
      timestamp: Date.now()
    }])
  }, [editorClips, setEditorClips])

  /** 应用切片更新 */
  const handleApplyClipUpdate = useCallback((data: any) => {
    if (!data.clipId) return
    // 保存当前状态到历史栈
    pushClipHistory(editorClips)
    setEditorClips(editorClips.map(c => {
      if (c.id !== data.clipId) return c
      return {
        ...c,
        ...(data.title && { title: data.title }),
        ...(data.summary && { summary: data.summary }),
        ...(data.reason && { reason: data.reason }),
        ...(data.score !== undefined && { score: data.score })
      }
    }))
    setMessages(prev => [...prev, {
      id: genId(),
      role: 'assistant',
      content: '✅ 切片信息已更新。',
      timestamp: Date.now()
    }])
  }, [editorClips, setEditorClips])

  /** 渲染消息内容（Markdown 渲染 + 操作卡片） */
  const renderMessageContent = useCallback((msg: ChatMessage) => {
    const content = msg.content || ''

    // 流式输出中，显示 Markdown + 光标
    if (msg.streaming) {
      const cleanContent = content.replace(/```action[\s\S]*?```/g, '').replace(/```action[\s\S]*$/g, '')
      return (
        <div className="text-sm leading-relaxed ai-chat-markdown">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{cleanContent}</ReactMarkdown>
          <span className="inline-block w-1.5 h-4 bg-brand-blue ml-0.5 animate-pulse align-middle" />
        </div>
      )
    }

    // 完成的消息 — 完整 Markdown 渲染
    return (
      <div className="text-sm leading-relaxed ai-chat-markdown">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
        {/* 渲染操作卡片 */}
        {msg.actions?.map((action, i) => {
          switch (action.type) {
            case 'analysis_card':
              return <AnalysisCard key={i} data={action.data} />
            case 'suggest_clips':
              return <ClipSuggestionCard key={i} data={action.data} onApply={handleApplyClipSuggestion} />
            case 'update_clip':
              return <ClipUpdateCard key={i} data={action.data} onApply={handleApplyClipUpdate} />
            default:
              return null
          }
        })}
      </div>
    )
  }, [handleApplyClipSuggestion, handleApplyClipUpdate])

  /** 构造 Bubble.List items */
  const bubbleItems: BubbleProps[] = messages.map((msg) => ({
    key: msg.id,
    placement: msg.role === 'user' ? ('end' as const) : ('start' as const),
    content: msg.content,
    avatar:
      msg.role === 'assistant'
        ? { icon: <AIAvatar />, style: { background: 'transparent' } }
        : undefined,
    variant: 'filled' as const,
    messageRender: () => renderMessageContent(msg)
  }))

  // 是否有 API Key
  const hasApiKey = !!settings.llm.apiKey?.trim()

  return (
    <div className="flex flex-col h-full">
      {/* 消息区域 */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-4">
        {messages.length === 0 ? (
          <div className="flex flex-col h-full">
            {/* 欢迎区域 */}
            <div className="px-1 mb-4">
              <div className="flex items-center gap-3 mb-3">
                <AIAvatar />
                <div>
                  <h3 className="text-base font-semibold text-text-primary">AI 视频助手</h3>
                  <p className="text-[11px] text-text-muted">
                    {activeClip
                      ? `当前选中：${activeClip.title}`
                      : '选中切片后可进行针对性分析'}
                  </p>
                </div>
              </div>

              {!hasApiKey && (
                <div className="flex items-center gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 mb-3">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="text-xs text-amber-300">请先在设置中配置 API Key 以启用 AI 对话</span>
                </div>
              )}
            </div>

            {/* 快捷指令 */}
            <div className="px-1 space-y-2">
              <p className="text-[11px] text-text-dim uppercase tracking-wider font-medium">快捷指令</p>
              {QUICK_COMMANDS.map((cmd) => {
                const disabled = cmd.needsClip && !activeClip
                return (
                  <button
                    key={cmd.key}
                    onClick={() => !disabled && handleQuickCommand(cmd)}
                    disabled={disabled}
                    className={`
                      w-full flex items-center gap-3 p-3 rounded-lg border text-left transition-all
                      ${disabled
                        ? 'border-surface-700/30 bg-surface-800/20 opacity-40 cursor-not-allowed'
                        : 'border-surface-700/50 bg-surface-800/40 hover:bg-surface-700/50 hover:border-surface-600/50 cursor-pointer'
                      }
                    `}
                  >
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      disabled ? 'bg-surface-700/30' : 'bg-brand-blue/10'
                    }`}>
                      <span className={disabled ? 'text-text-dim' : 'text-brand-blue'}>{cmd.icon}</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={`text-sm font-medium ${disabled ? 'text-text-dim' : 'text-text-primary'}`}>
                          {cmd.label}
                        </span>
                        {cmd.needsClip && !activeClip && (
                          <span className="text-[9px] text-text-dim bg-surface-700/50 px-1.5 py-0.5 rounded">需选中切片</span>
                        )}
                      </div>
                      <p className="text-[11px] text-text-muted mt-0.5 truncate">{cmd.description}</p>
                    </div>
                    <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${disabled ? 'text-text-dim' : 'text-text-muted'}`} />
                  </button>
                )
              })}
            </div>

            {/* 当前上下文提示 */}
            {currentTask && (
              <div className="mt-4 mx-1 p-3 rounded-lg bg-surface-800/40 border border-surface-700/30">
                <p className="text-[10px] text-text-dim uppercase tracking-wider mb-1.5">当前上下文</p>
                <div className="space-y-1 text-[11px] text-text-muted">
                  <div className="flex items-center gap-1.5">
                    <Play className="w-3 h-3" />
                    <span className="truncate">{currentTask.videoMeta?.fileName}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Clock className="w-3 h-3" />
                    <span>{formatSec(currentTask.videoMeta?.duration || 0)} 时长</span>
                    <span className="text-text-dim">·</span>
                    <span>{editorClips.length} 个切片</span>
                  </div>
                  {activeClip && (
                    <div className="flex items-center gap-1.5 text-brand-blue">
                      <Target className="w-3 h-3" />
                      <span className="truncate">选中：{activeClip.title}</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div>
            {/* 对话模式下的快捷指令栏 */}
            <div className="mb-3 flex flex-wrap gap-1.5">
              {QUICK_COMMANDS.map((cmd) => {
                const disabled = cmd.needsClip && !activeClip
                return (
                  <button
                    key={cmd.key}
                    onClick={() => !disabled && handleQuickCommand(cmd)}
                    disabled={disabled || isLoading}
                    className={`
                      flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border transition-colors
                      ${disabled || isLoading
                        ? 'border-surface-700/30 text-text-dim cursor-not-allowed opacity-40'
                        : 'border-surface-700/50 text-text-muted hover:text-brand-blue hover:border-brand-blue/30 cursor-pointer'
                      }
                    `}
                  >
                    {cmd.icon}
                    {cmd.label}
                  </button>
                )
              })}
            </div>

            {/* 选中切片提示 */}
            {activeClip && (
              <div className="mb-3 flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-brand-blue/5 border border-brand-blue/15 text-[11px] text-brand-blue">
                <Target className="w-3 h-3 shrink-0" />
                <span className="truncate">当前切片：{activeClip.title}（{formatSec(activeClip.startTime)}-{formatSec(activeClip.endTime)}）</span>
              </div>
            )}

            {/* 气泡列表 */}
            <Bubble.List
              items={bubbleItems}
              autoScroll
              roles={{
                assistant: {
                  placement: 'start',
                  variant: 'filled',
                  avatar: { icon: <AIAvatar />, style: { background: 'transparent' } }
                },
                user: {
                  placement: 'end',
                  variant: 'outlined'
                }
              }}
            />
          </div>
        )}
      </div>

      {/* 底部输入区域 */}
      <div className="shrink-0 border-t border-surface-600/30 p-3">
        {/* Undo / Redo 按钮 + 加载状态 */}
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1">
            <button
              onClick={handleUndo}
              disabled={clipHistory.length === 0}
              title="撤销 (Ctrl+Z)"
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border transition-colors ${
                clipHistory.length === 0
                  ? 'border-surface-700/30 text-text-dim cursor-not-allowed opacity-40'
                  : 'border-surface-700/50 text-text-muted hover:text-brand-blue hover:border-brand-blue/30 cursor-pointer'
              }`}
            >
              <Undo2 className="w-3 h-3" />
              撤销
              {clipHistory.length > 0 && (
                <span className="text-[9px] text-text-dim">({clipHistory.length})</span>
              )}
            </button>
            <button
              onClick={handleRedo}
              disabled={clipFuture.length === 0}
              title="重做 (Ctrl+Shift+Z)"
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border transition-colors ${
                clipFuture.length === 0
                  ? 'border-surface-700/30 text-text-dim cursor-not-allowed opacity-40'
                  : 'border-surface-700/50 text-text-muted hover:text-brand-blue hover:border-brand-blue/30 cursor-pointer'
              }`}
            >
              <Redo2 className="w-3 h-3" />
              重做
              {clipFuture.length > 0 && (
                <span className="text-[9px] text-text-dim">({clipFuture.length})</span>
              )}
            </button>
          </div>
          {isLoading && (
            <div className="flex items-center gap-1.5 text-[11px] text-brand-blue">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>AI 正在思考...</span>
            </div>
          )}
        </div>
        <Sender
          value={inputValue}
          onChange={setInputValue}
          onSubmit={sendMessage}
          placeholder={
            !hasApiKey
              ? '请先配置 API Key...'
              : activeClip
                ? `针对「${activeClip.title}」提问，或输入其他需求...`
                : '输入你的需求，如：按知识干货重新分析...'
          }
          disabled={!hasApiKey}
          submitType="enter"
          styles={{
            input: {
              background: 'rgba(30, 30, 30, 0.6)',
              color: '#FFFFFF',
              borderColor: 'rgba(58, 58, 58, 0.4)'
            }
          }}
        />
      </div>
    </div>
  )
}
