import { streamText } from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { BrowserWindow } from 'electron'
import { IPC_CHANNELS, type ClipCandidate, type SummarySegment, type SubtitleEntry } from '@shared/types/task'

/** 创建 MiniMax Anthropic 兼容客户端 */
function createMiniMaxClient(apiKey: string) {
  return createAnthropic({
    baseURL: 'https://api.minimaxi.com/anthropic',
    apiKey
  })
}

export interface AIAnalysisOptions {
  apiKey: string
  model: string
  transcript: string
  videoDuration: number
  videoFileName: string
  targetDuration?: number
  modes: string[]
}

export interface AIAnalysisResult {
  clips: ClipCandidate[]
  summary: SummarySegment[]
  subtitles: SubtitleEntry[]
  transcript: string
  rawResponse: string
}

/** 流式日志发送到 renderer */
export function sendAILog(taskId: string, message: string): void {
  const windows = BrowserWindow.getAllWindows()
  for (const win of windows) {
    win.webContents.send(IPC_CHANNELS.TASK_LOG, taskId, message)
  }
}

/** 流式文本发送到 renderer */
function sendStreamChunk(taskId: string, chunk: string, fullText: string): void {
  const windows = BrowserWindow.getAllWindows()
  for (const win of windows) {
    win.webContents.send(IPC_CHANNELS.TASK_LOG + ':stream', taskId, chunk, fullText)
  }
}

/** 从 LLM 输出中提取 JSON 代码块 */
function extractJSON(text: string): any | null {
  // 尝试匹配 ```json ... ``` 代码块
  const jsonBlockMatch = text.match(/```json\s*\n?([\s\S]*?)\n?```/)
  if (jsonBlockMatch) {
    try {
      return JSON.parse(jsonBlockMatch[1].trim())
    } catch (e) {
      console.error('Failed to parse JSON block:', e)
    }
  }

  // 尝试匹配最后一个 { ... } 块（可能没有代码块包裹）
  const lastBrace = text.lastIndexOf('}')
  if (lastBrace >= 0) {
    // 从后往前找到对应的 {
    let depth = 0
    let start = -1
    for (let i = lastBrace; i >= 0; i--) {
      if (text[i] === '}') depth++
      if (text[i] === '{') depth--
      if (depth === 0) {
        start = i
        break
      }
    }
    if (start >= 0) {
      try {
        return JSON.parse(text.slice(start, lastBrace + 1))
      } catch (e) {
        console.error('Failed to parse raw JSON:', e)
      }
    }
  }

  return null
}

/** 生成唯一 ID */
function genId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

/** 将 LLM 返回的 JSON 转换为类型化结构 */
function parseAIResult(
  raw: any,
  transcript: string,
  fullResponse: string
): AIAnalysisResult {
  const clips: ClipCandidate[] = []
  const summary: SummarySegment[] = []
  const subtitles: SubtitleEntry[] = []

  if (raw?.clips && Array.isArray(raw.clips)) {
    for (const c of raw.clips) {
      const startTime = Number(c.startTime) || 0
      const endTime = Number(c.endTime) || 0
      clips.push({
        id: genId(),
        title: c.title || '未命名片段',
        startTime,
        endTime,
        duration: Math.max(0, endTime - startTime),
        summary: c.summary || '',
        reason: c.reason || '',
        score: Math.min(100, Math.max(0, Number(c.score) || 50)),
        selected: (Number(c.score) || 50) >= 60 // 60 分以上默认选中
      })
    }
  }

  if (raw?.summary && Array.isArray(raw.summary)) {
    for (const s of raw.summary) {
      const startTime = Number(s.startTime) || 0
      const endTime = Number(s.endTime) || 0
      summary.push({
        id: genId(),
        startTime,
        endTime,
        duration: Math.max(0, endTime - startTime),
        reason: s.reason || '',
        locked: false
      })
    }
  }

  if (raw?.subtitles && Array.isArray(raw.subtitles)) {
    for (let i = 0; i < raw.subtitles.length; i++) {
      const sub = raw.subtitles[i]
      subtitles.push({
        id: genId(),
        index: i + 1,
        startTime: Number(sub.startTime) || 0,
        endTime: Number(sub.endTime) || 0,
        text: sub.text || '',
        translatedText: sub.translatedText
      })
    }
  }

  return {
    clips,
    summary,
    subtitles,
    transcript,
    rawResponse: fullResponse
  }
}

/** 运行 AI 分析流水线 — 流式输出 */
export async function runAIAnalysis(
  taskId: string,
  options: AIAnalysisOptions
): Promise<AIAnalysisResult> {
  const { apiKey, model, transcript, videoDuration, videoFileName, targetDuration, modes } = options

  if (!apiKey || !apiKey.trim()) {
    throw new Error('未配置 API Key，请在设置中配置 MiniMax API Key')
  }

  const client = createMiniMaxClient(apiKey)

  sendAILog(taskId, '🧠 AI 分析引擎已启动...')
  sendAILog(taskId, `📋 模型: ${model} | 模式: ${modes.join(', ')}`)

  const needSubtitles = modes.includes('subtitle_cn') || modes.includes('subtitle_bilingual')
  const needBilingual = modes.includes('subtitle_bilingual')

  const systemPrompt = `你是一个专业的视频内容分析 AI。用户会给你一段视频的语音转写文本，你需要根据用户的要求分析内容并输出结构化结果。

请在分析过程中，先输出你的思考过程，然后输出最终的 JSON 结果。

视频信息：
- 文件名：${videoFileName}
- 总时长：${videoDuration} 秒
- 目标精华版时长：${targetDuration || Math.round(videoDuration * 0.3)} 秒

请求的处理模式：${modes.join(', ')}

输出要求：
1. 先逐步分析文本内容（用自然语言，让用户看到你的思考过程）
2. 最后输出一个 JSON 代码块，格式如下：
\`\`\`json
{
  "clips": [
    {
      "title": "片段标题",
      "startTime": 起始秒数,
      "endTime": 结束秒数,
      "summary": "内容摘要",
      "reason": "推荐理由",
      "score": 0-100
    }
  ],
  "summary": [
    {
      "startTime": 起始秒数,
      "endTime": 结束秒数,
      "reason": "保留原因"
    }
  ]${needSubtitles ? `,
  "subtitles": [
    {
      "startTime": 起始秒数,
      "endTime": 结束秒数,
      "text": "字幕文本"${needBilingual ? ',\n      "translatedText": "English translation"' : ''}
    }
  ]` : ''}
}
\`\`\`

重要：
- clips 中的时间范围必须在 0 到 ${videoDuration} 秒之间
- summary 是精华版时间轴，选出最重要的片段，总时长尽量接近目标时长
- score 表示推荐程度，越高表示越精彩
- 至少生成 2 个 clips
- 请确保 JSON 格式正确，所有数字字段都是纯数字（不要带引号）`

  const userPrompt = `以下是视频的语音转写文本，请进行分析：

${transcript}`

  sendAILog(taskId, '🔍 正在调用 AI 分析视频内容...')

  let fullText = ''

  try {
    const result = streamText({
      model: client(model) as any,
      system: systemPrompt,
      prompt: userPrompt,
      maxTokens: 8192
    })

    // 流式消费
    for await (const chunk of result.textStream) {
      fullText += chunk
      sendStreamChunk(taskId, chunk, fullText)
    }
  } catch (err: any) {
    const errMsg = err.message || String(err)
    sendAILog(taskId, `❌ AI 调用失败: ${errMsg}`)
    throw new Error(`AI 分析失败: ${errMsg}`)
  }

  sendAILog(taskId, '✅ AI 分析完成，正在解析结果...')

  // 解析 JSON 结果
  const parsed = extractJSON(fullText)
  if (!parsed) {
    sendAILog(taskId, '⚠️ 无法从 AI 输出中解析 JSON，使用空结果')
    return {
      clips: [],
      summary: [],
      subtitles: [],
      transcript,
      rawResponse: fullText
    }
  }

  sendAILog(taskId, `📊 解析成功: ${parsed.clips?.length || 0} 个切片, ${parsed.summary?.length || 0} 个精华片段`)

  return parseAIResult(parsed, transcript, fullText)
}
