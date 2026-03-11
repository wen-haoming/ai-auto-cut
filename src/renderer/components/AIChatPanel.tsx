import { useState, useCallback, useRef, useEffect } from 'react'
import { Bubble, Welcome, Prompts, Sender } from '@ant-design/x'
import type { BubbleProps } from '@ant-design/x'
import { Sparkles, Scissors, Zap, FileText, Languages, Bot } from 'lucide-react'
import { useTaskStore } from '../store/useTaskStore'
import type { ProcessMode } from '@shared/types/task'

/** 内置提示词配置，对应四种处理模式 */
const PROMPT_ITEMS = [
  {
    key: 'clip',
    icon: <Scissors className="w-4 h-4" />,
    label: 'AI 自动切片',
    description: '智能识别精彩片段，输出多个短视频候选',
    mode: 'clip' as ProcessMode
  },
  {
    key: 'summary',
    icon: <Zap className="w-4 h-4" />,
    label: '精华版压缩',
    description: '将长视频浓缩为指定时长的核心内容',
    mode: 'summary' as ProcessMode
  },
  {
    key: 'subtitle_cn',
    icon: <FileText className="w-4 h-4" />,
    label: '中文字幕',
    description: '自动生成精准中文字幕',
    mode: 'subtitle_cn' as ProcessMode
  },
  {
    key: 'subtitle_bilingual',
    icon: <Languages className="w-4 h-4" />,
    label: '中英双语字幕',
    description: '生成中英双语对照字幕',
    mode: 'subtitle_bilingual' as ProcessMode
  }
]

/** 根据模式生成 AI 回复 */
function generateModeReply(mode: ProcessMode): string {
  switch (mode) {
    case 'clip':
      return '✅ 已选择 **AI 自动切片** 模式！\n\n我会智能识别视频中的精彩片段，为你输出多个短视频候选方案，每个片段都会附带评分和推荐理由。\n\n你可以继续选择其他功能，或者直接上传视频开始分析。'
    case 'summary':
      return '✅ 已选择 **精华版压缩** 模式！\n\n我会分析视频内容的信息密度，将长视频浓缩为精华版本，保留最核心的内容。\n\n你可以在开始分析后调整目标时长。'
    case 'subtitle_cn':
      return '✅ 已选择 **中文字幕** 模式！\n\n我会通过语音识别自动生成精准的中文字幕，支持后续手动微调编辑。'
    case 'subtitle_bilingual':
      return '✅ 已选择 **中英双语字幕** 模式！\n\n我会先识别语音生成原始字幕，然后自动翻译为中英双语对照格式。'
    default:
      return '好的，我已经记下了你的需求。'
  }
}

/** 处理自由文本输入的 AI 回复 */
function generateFreeReply(text: string): string {
  const lower = text.toLowerCase()
  if (lower.includes('切片') || lower.includes('切割') || lower.includes('clip')) {
    return '你想要使用 **AI 自动切片** 功能吗？点击上方的「AI 自动切片」快捷指令即可开启。\n\n该功能会智能分析视频内容，自动找出最精彩的片段。'
  }
  if (lower.includes('压缩') || lower.includes('精华') || lower.includes('summary') || lower.includes('浓缩')) {
    return '你想要使用 **精华版压缩** 功能吗？点击上方的「精华版压缩」快捷指令即可开启。\n\n该功能会将长视频智能浓缩为核心内容精华版。'
  }
  if (lower.includes('双语') || lower.includes('bilingual') || lower.includes('翻译')) {
    return '你想要生成 **中英双语字幕** 吗？点击上方的「中英双语字幕」快捷指令即可开启。'
  }
  if (lower.includes('字幕') || lower.includes('subtitle')) {
    return '你想要生成 **中文字幕** 吗？点击上方的「中文字幕」快捷指令即可开启。\n\n如果需要双语字幕，也可以选择「中英双语字幕」。'
  }
  if (lower.includes('帮助') || lower.includes('help') || lower.includes('怎么用')) {
    return '我可以帮你处理视频，支持以下功能：\n\n✂️ **AI 自动切片** — 智能识别精彩片段\n⚡ **精华版压缩** — 长视频浓缩精华\n📝 **中文字幕** — 自动生成字幕\n🌐 **中英双语字幕** — 双语对照字幕\n\n点击上方的快捷指令即可选择功能，也可以直接告诉我你的需求！'
  }
  return '收到！我可以帮你进行以下视频处理：\n\n- ✂️ AI 自动切片\n- ⚡ 精华版压缩\n- 📝 中文字幕生成\n- 🌐 中英双语字幕\n\n请选择上方的快捷指令，或者告诉我你具体的需求。'
}

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: number
}

/** AI 头像 */
function AIAvatar() {
  return (
    <div className="w-7 h-7 rounded-lg bg-brand-gradient flex items-center justify-center shrink-0">
      <Sparkles className="w-3.5 h-3.5 text-white" />
    </div>
  )
}

export function AIChatPanel() {
  const { taskConfig, setTaskConfig } = useTaskStore()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [inputValue, setInputValue] = useState('')
  const msgIdRef = useRef(0)
  const scrollRef = useRef<HTMLDivElement>(null)

  const genId = () => `chat-${++msgIdRef.current}`

  // 自动滚动
  useEffect(() => {
    if (scrollRef.current) {
      requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop = scrollRef.current.scrollHeight
        }
      })
    }
  }, [messages.length])

  /** 添加消息对 */
  const addMessagePair = useCallback(
    (userContent: string, assistantContent: string) => {
      const userMsg: ChatMessage = {
        id: genId(),
        role: 'user',
        content: userContent,
        timestamp: Date.now()
      }
      const aiMsg: ChatMessage = {
        id: genId(),
        role: 'assistant',
        content: assistantContent,
        timestamp: Date.now() + 1
      }
      setMessages((prev) => [...prev, userMsg, aiMsg])
    },
    []
  )

  /** 处理提示词点击 */
  const handlePromptClick = useCallback(
    (info: { data: { key?: string; label?: React.ReactNode; description?: React.ReactNode } }) => {
      const promptItem = PROMPT_ITEMS.find((p) => p.key === info.data.key)
      if (!promptItem) return

      const { mode } = promptItem

      // 切换 taskConfig 中的模式
      const modes = taskConfig.modes.includes(mode)
        ? taskConfig.modes.filter((m) => m !== mode)
        : [...taskConfig.modes, mode]
      setTaskConfig({ modes })

      const isAdding = !taskConfig.modes.includes(mode)
      const userText = isAdding
        ? `开启「${promptItem.label}」功能`
        : `关闭「${promptItem.label}」功能`
      const aiText = isAdding
        ? generateModeReply(mode)
        : `❌ 已关闭 **${promptItem.label}** 模式。\n\n当前已开启的功能：${
            modes.length > 0
              ? modes
                  .map((m) => {
                    const item = PROMPT_ITEMS.find((p) => p.mode === m)
                    return item ? `「${item.label}」` : m
                  })
                  .join('、')
              : '无（请至少选择一种功能）'
          }`

      addMessagePair(userText, aiText)
    },
    [taskConfig, setTaskConfig, addMessagePair]
  )

  /** 处理文本发送 */
  const handleSend = useCallback(
    (text: string) => {
      if (!text.trim()) return
      const reply = generateFreeReply(text)
      addMessagePair(text, reply)
      setInputValue('')
    },
    [addMessagePair]
  )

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
    messageRender: (content: string) => (
      <div
        className="text-sm leading-relaxed whitespace-pre-wrap"
        dangerouslySetInnerHTML={{
          __html: content
            .replace(/\*\*(.*?)\*\*/g, '<strong class="text-brand-blue">$1</strong>')
            .replace(/\n/g, '<br/>')
        }}
      />
    )
  }))

  // 已选中的模式
  const selectedModes = taskConfig.modes

  return (
    <div className="flex flex-col h-full">
      {/* 消息区域 */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-4">
        {messages.length === 0 ? (
          <div className="flex flex-col h-full">
            {/* 欢迎区域 */}
            <div className="px-1 mb-4">
              <Welcome
                icon={<AIAvatar />}
                title="AI 视频助手"
                description="选择你需要的处理模式，或直接告诉我你的需求"
                variant="borderless"
                styles={{
                  title: { color: '#FFFFFF', fontSize: '16px', fontWeight: 600 },
                  description: { color: '#707070', fontSize: '12px' }
                }}
              />
            </div>

            {/* 功能提示词 */}
            <div className="px-1">
              <Prompts
                vertical
                items={PROMPT_ITEMS.map((item) => ({
                  key: item.key,
                  icon: (
                    <span
                      className={`${
                        selectedModes.includes(item.mode)
                          ? 'text-brand-blue'
                          : 'text-text-muted'
                      }`}
                    >
                      {item.icon}
                    </span>
                  ),
                  label: (
                    <div className="flex items-center justify-between w-full">
                      <span
                        className={`text-sm font-medium ${
                          selectedModes.includes(item.mode)
                            ? 'text-text-primary'
                            : 'text-text-secondary'
                        }`}
                      >
                        {item.label}
                      </span>
                      {selectedModes.includes(item.mode) && (
                        <span className="text-[10px] text-brand-blue bg-brand-blue/10 px-1.5 py-0.5 rounded">
                          已选
                        </span>
                      )}
                    </div>
                  ),
                  description: (
                    <span className="text-[11px] text-text-muted">
                      {item.description}
                    </span>
                  )
                }))}
                onItemClick={handlePromptClick}
                styles={{
                  item: {
                    background: 'rgba(30, 30, 30, 0.6)',
                    borderRadius: '8px',
                    padding: '10px 12px',
                    border: '1px solid rgba(58, 58, 58, 0.4)',
                    marginBottom: '6px',
                    cursor: 'pointer'
                  }
                }}
              />
            </div>

            {/* 当前已选状态 */}
            {selectedModes.length > 0 && (
              <div className="mt-4 mx-1 p-3 rounded-lg bg-brand-blue/5 border border-brand-blue/20">
                <p className="text-[11px] text-text-muted mb-1.5">当前已选功能：</p>
                <div className="flex flex-wrap gap-1.5">
                  {selectedModes.map((mode) => {
                    const item = PROMPT_ITEMS.find((p) => p.mode === mode)
                    return item ? (
                      <span
                        key={mode}
                        className="inline-flex items-center gap-1 text-xs text-brand-blue bg-brand-blue/10 px-2 py-1 rounded-md"
                      >
                        {item.icon}
                        {item.label}
                      </span>
                    ) : null
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div>
            {/* 对话模式下的顶部快捷指令 */}
            <div className="mb-3">
              <Prompts
                wrap
                items={PROMPT_ITEMS.map((item) => ({
                  key: item.key,
                  icon: (
                    <span
                      className={`${
                        selectedModes.includes(item.mode)
                          ? 'text-brand-blue'
                          : 'text-text-muted'
                      }`}
                    >
                      {item.icon}
                    </span>
                  ),
                  label: (
                    <span
                      className={`text-xs ${
                        selectedModes.includes(item.mode)
                          ? 'text-brand-blue font-medium'
                          : 'text-text-muted'
                      }`}
                    >
                      {item.label}
                    </span>
                  )
                }))}
                onItemClick={handlePromptClick}
                styles={{
                  item: {
                    background: 'rgba(30, 30, 30, 0.4)',
                    borderRadius: '6px',
                    padding: '4px 8px',
                    border: '1px solid rgba(58, 58, 58, 0.3)',
                    cursor: 'pointer'
                  }
                }}
              />
            </div>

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
        <Sender
          value={inputValue}
          onChange={setInputValue}
          onSubmit={handleSend}
          placeholder="输入你的需求，或点击上方快捷指令..."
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
