import { useEffect, useRef, useMemo } from 'react'
import { ThoughtChain } from '@ant-design/x'
import type { ThoughtChainItem } from '@ant-design/x'
import { Loader2, Terminal } from 'lucide-react'

export interface AIMessage {
  id: string
  role: 'assistant' | 'user' | 'system'
  content: string
  timestamp: number
  streaming?: boolean
  stage?: string
  stageStatus?: 'pending' | 'success' | 'error'
}

interface AIAssistantPanelProps {
  messages: AIMessage[]
  streamingText?: string
  analyzing?: boolean
  thoughtChainItems?: ThoughtChainItem[]
}

export function AIAssistantPanel({
  messages,
  streamingText,
  analyzing = false,
  thoughtChainItems
}: AIAssistantPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (scrollRef.current) {
      requestAnimationFrame(() => {
        scrollRef.current!.scrollTop = scrollRef.current!.scrollHeight
      })
    }
  }, [messages.length, streamingText])

  const chainItems: ThoughtChainItem[] = useMemo(() => {
    if (thoughtChainItems && thoughtChainItems.length > 0) return thoughtChainItems
    return []
  }, [thoughtChainItems])

  return (
    <div className="flex flex-col h-full">
      {/* 头部 */}
      <div className="flex items-center justify-between px-4 h-9 border-b border-surface-700 shrink-0">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-text-muted" />
          <span className="text-xs font-medium text-text-muted uppercase tracking-wider">分析日志</span>
        </div>
        {analyzing && <Loader2 className="w-4 h-4 text-brand-blue animate-spin" />}
      </div>

      {/* 日志区域 */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        {/* 思考链 */}
        {chainItems.length > 0 && (
          <div className="px-4 pt-3 pb-2">
            <ThoughtChain
              items={chainItems}
              size="small"
              styles={{
                item: { background: 'var(--color-panel-card-bg)', borderRadius: '4px', padding: '6px 10px' },
                itemHeader: { color: 'var(--color-text-primary)', fontSize: '13px' },
                itemContent: { color: 'var(--color-text-secondary)', fontSize: '12px' }
              }}
            />
          </div>
        )}

        {/* 消息列表 — 日志风格 */}
        <div className="px-4 py-3 space-y-1.5">
          {messages.length === 0 && !analyzing && !streamingText ? (
            <div className="flex flex-col items-center justify-center py-12 text-text-dim">
              <Terminal className="w-6 h-6 mb-2 opacity-30" />
              <p className="text-sm">等待任务开始...</p>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`text-sm leading-relaxed py-0.5 ${
                  msg.role === 'system'
                    ? 'text-functional-warning'
                    : 'text-text-secondary'
                }`}
              >
                <span className="text-xs text-text-dim font-mono mr-2">
                  {new Date(msg.timestamp).toLocaleTimeString('zh-CN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit'
                  })}
                </span>
                {msg.content}
              </div>
            ))
          )}

          {/* 流式输出 */}
          {streamingText !== undefined && analyzing && (
            <div className="text-sm text-text-secondary leading-relaxed py-0.5">
              <span className="text-xs text-text-dim font-mono mr-2">
                {new Date().toLocaleTimeString('zh-CN', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit'
                })}
              </span>
              {streamingText}
              <span className="inline-block w-1.5 h-3.5 bg-brand-blue ml-0.5 animate-pulse" />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
