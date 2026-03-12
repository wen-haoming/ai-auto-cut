import { BrowserWindow, net } from 'electron'
import { createAnthropic } from '@ai-sdk/anthropic'
import { streamText } from 'ai'
import { IPC_CHANNELS, type ClipCandidate, type SummarySegment, type SubtitleEntry } from '@shared/types/task'

const MINIMAX_BASE_URL = 'https://api.minimaxi.com/anthropic/v1'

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

/**
 * 发送结构化的工具调用事件到 renderer
 * @param status 'start' | 'end' | 'error'
 */
function sendToolCall(
  taskId: string,
  toolName: string,
  status: 'start' | 'end' | 'error',
  detail?: string
): void {
  // 使用特殊前缀 [TOOL] 让前端识别
  const msg = `[TOOL:${status}] ${toolName}${detail ? ' | ' + detail : ''}`
  sendAILog(taskId, msg)
}

// ============================================================
// 工具函数
// ============================================================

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

  // 尝试匹配最后一个 { ... } 块
  const lastBrace = text.lastIndexOf('}')
  if (lastBrace >= 0) {
    let depth = 0
    let start = -1
    for (let i = lastBrace; i >= 0; i--) {
      if (text[i] === '}') depth++
      if (text[i] === '{') depth--
      if (depth === 0) { start = i; break }
    }
    if (start >= 0) {
      try {
        return JSON.parse(text.slice(start, lastBrace + 1))
      } catch (e) {
        console.error('Failed to parse raw JSON:', e)
      }
    }
  }

  // 尝试匹配 [ ... ] 数组
  const lastBracket = text.lastIndexOf(']')
  if (lastBracket >= 0) {
    let depth = 0
    let start = -1
    for (let i = lastBracket; i >= 0; i--) {
      if (text[i] === ']') depth++
      if (text[i] === '[') depth--
      if (depth === 0) { start = i; break }
    }
    if (start >= 0) {
      try {
        return JSON.parse(text.slice(start, lastBracket + 1))
      } catch (e) {
        console.error('Failed to parse raw JSON array:', e)
      }
    }
  }

  return null
}

/** 生成唯一 ID */
function genId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

// ============================================================
// Vercel AI SDK - LLM 调用层
// ============================================================

/**
 * 创建 Anthropic provider 实例（指向 MiniMax 兼容 API）
 * 使用 Electron net.fetch 作为底层网络层
 */
function createProvider(apiKey: string) {
  return createAnthropic({
    baseURL: MINIMAX_BASE_URL,
    apiKey,
    // 使用 Electron net.fetch 支持系统代理等
    fetch: net.fetch as unknown as typeof globalThis.fetch
  })
}

/**
 * 使用 Vercel AI SDK streamText 调用 LLM（流式）
 * 实时将 token 发送到 renderer
 */
async function callLLMWithVercelAI(
  taskId: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number
): Promise<string> {
  const provider = createProvider(apiKey)

  const result = streamText({
    model: provider(model),
    system: systemPrompt,
    messages: [
      { role: 'user', content: userPrompt }
    ],
    maxTokens
  })

  let fullText = ''

  // 消费流式 token，逐个发送到 renderer
  for await (const chunk of (await result).textStream) {
    fullText += chunk
    sendStreamChunk(taskId, chunk, fullText)
  }

  return fullText
}

/**
 * 单步 LLM 调用封装，带重试
 * @param stepName 步骤名称（用于日志）
 * @param maxRetries 最大重试次数
 */
async function callLLMStep(
  taskId: string,
  stepName: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
  maxRetries = 2
): Promise<{ text: string; json: any | null }> {
  let lastError: Error | null = null

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      sendAILog(taskId, `🔄 [${stepName}] 第 ${attempt + 1} 次尝试...`)
    }

    try {
      const text = await callLLMWithVercelAI(taskId, apiKey, model, systemPrompt, userPrompt, maxTokens)
      const json = extractJSON(text)

      if (json) {
        return { text, json }
      }

      // JSON 解析失败，记录但不立即抛出
      sendAILog(taskId, `⚠️ [${stepName}] 第 ${attempt + 1} 次：LLM 输出无法解析为 JSON`)
      lastError = new Error('LLM 输出不包含有效 JSON')

    } catch (err: any) {
      lastError = err
      sendAILog(taskId, `⚠️ [${stepName}] 第 ${attempt + 1} 次调用失败: ${err.message}`)
    }
  }

  // 所有重试均失败
  throw lastError || new Error(`${stepName} 失败`)
}

// ============================================================
// Agent 流水线：4 步独立 LLM 调用
// ============================================================

/**
 * Step 1: 语义分析 — 理解视频结构，输出内容大纲
 */
async function agentStep1_SemanticAnalysis(
  taskId: string,
  apiKey: string,
  model: string,
  transcript: string,
  videoDuration: number,
  videoFileName: string
): Promise<{ outline: string; topics: any[] }> {
  sendAILog(taskId, '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  sendAILog(taskId, '🔍 **Agent Step 1/4: 语义理解与内容大纲**')
  sendAILog(taskId, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

  // 工具调用：读取转写文本
  sendToolCall(taskId, '读取转写文本', 'start', `${transcript.length} 个字符`)
  sendToolCall(taskId, '读取转写文本', 'end', `成功加载 ${transcript.length} 个字符`)

  const systemPrompt = `你是一个专业的视频内容分析专家。你的任务是阅读视频转写文本，理解内容结构，并输出一份内容大纲。

视频信息：
- 文件名：${videoFileName}
- 总时长：${videoDuration} 秒（${Math.floor(videoDuration / 60)}分${videoDuration % 60}秒）

你需要：
1. 仔细阅读全部转写文本
2. 识别主要话题/段落的边界和主题
3. 转写文本中的 [MM:SS-MM:SS] 是时间戳标记，据此精确定位话题边界
4. 分析每个话题的核心内容

请先用自然语言简短描述你对视频内容的整体理解（2-3句话），然后输出 JSON：

\`\`\`json
{
  "videoType": "视频类型（如：演讲、访谈、教程、综艺、直播等）",
  "overallSummary": "视频整体内容简述（1-2句话）",
  "topics": [
    {
      "topicTitle": "话题标题",
      "startTime": 起始秒数,
      "endTime": 结束秒数,
      "coreContent": "核心内容（1-2句话）",
      "importance": "high/medium/low"
    }
  ]
}
\`\`\`

注意：
- topics 必须覆盖视频全部时间范围
- 时间范围必须在 0 到 ${videoDuration} 秒之间
- importance 根据话题的信息价值判断
- 至少拆分出 3 个话题`

  const userPrompt = `以下是视频的语音转写文本，请分析内容结构：

${transcript}`

  // 工具调用：调用 LLM 进行语义分析
  sendToolCall(taskId, '调用 LLM 语义分析', 'start', `模型: ${model}`)
  const { json } = await callLLMStep(
    taskId, 'Step1-语义分析', apiKey, model, systemPrompt, userPrompt, 4096
  )
  sendToolCall(taskId, '调用 LLM 语义分析', 'end', 'LLM 输出解析成功')

  const topics = json?.topics || []
  const outline = json?.overallSummary || ''

  sendAILog(taskId, `✅ 语义分析完成：识别出 ${topics.length} 个话题段落`)
  sendAILog(taskId, `📝 视频类型: ${json?.videoType || '未知'} | 概述: ${outline}`)
  for (const t of topics) {
    sendAILog(taskId, `  · [${formatSec(t.startTime)}-${formatSec(t.endTime)}] ${t.topicTitle} (${t.importance})`)
  }

  return { outline, topics }
}

/**
 * Step 2: 智能切片 — 基于语义大纲生成切片候选
 */
async function agentStep2_GenerateClips(
  taskId: string,
  apiKey: string,
  model: string,
  transcript: string,
  videoDuration: number,
  topics: any[]
): Promise<ClipCandidate[]> {
  sendAILog(taskId, '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  sendAILog(taskId, '✂️ **Agent Step 2/4: 智能切片生成**')
  sendAILog(taskId, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

  // 工具调用：加载语义大纲
  sendToolCall(taskId, '加载语义大纲', 'start', `${topics.length} 个话题`)
  sendToolCall(taskId, '加载语义大纲', 'end', `成功加载 ${topics.length} 个话题段落`)

  const topicsSummary = topics.map((t: any, i: number) =>
    `${i + 1}. [${t.startTime}s-${t.endTime}s] ${t.topicTitle} (重要性: ${t.importance}) — ${t.coreContent}`
  ).join('\n')

  const systemPrompt = `你是一个专业的视频剪辑 AI。基于上一步的内容分析结果，你需要生成精准的视频切片。

视频总时长：${videoDuration} 秒

上一步分析出的内容大纲：
${topicsSummary}

你的任务：
1. 基于上述大纲，将视频拆分成独立的切片
2. 每个切片应该是一个完整的、有意义的内容段落
3. 切片可以对应一个话题，也可以把相关话题合并
4. 为每个切片评分（0-100），基于：内容信息密度、趣味性、独立可看性
5. 参考原始转写文本确认时间边界的精确性

直接输出 JSON，不需要思考过程：

\`\`\`json
{
  "clips": [
    {
      "title": "切片标题（简洁有吸引力）",
      "startTime": 起始秒数,
      "endTime": 结束秒数,
      "summary": "内容摘要（1-2句话，具体描述这段讲了什么）",
      "reason": "推荐理由（为什么这段值得看）",
      "score": 0-100
    }
  ]
}
\`\`\`

注意：
- 切片数量根据内容自然划分，通常 3-10 个
- 时间范围必须在 0 到 ${videoDuration} 秒之间
- 切片之间不要有大的时间间隔（除非确实是无意义的片段）
- score 要有区分度，不要都给相近的分数
- summary 和 reason 必须是具体的、与内容相关的描述，不要泛泛而谈`

  const userPrompt = `原始转写文本（用于校验时间边界）：

${transcript}`

  // 工具调用：调用 LLM 生成切片
  sendToolCall(taskId, '调用 LLM 生成切片', 'start', `模型: ${model}`)
  const { json } = await callLLMStep(
    taskId, 'Step2-智能切片', apiKey, model, systemPrompt, userPrompt, 4096
  )
  sendToolCall(taskId, '调用 LLM 生成切片', 'end', 'LLM 输出解析成功')

  const rawClips = json?.clips || json || []
  const clips: ClipCandidate[] = (Array.isArray(rawClips) ? rawClips : []).map((c: any) => {
    const startTime = Number(c.startTime) || 0
    const endTime = Number(c.endTime) || 0
    return {
      id: genId(),
      title: c.title || '未命名片段',
      startTime,
      endTime,
      duration: Math.max(0, endTime - startTime),
      summary: c.summary || '',
      reason: c.reason || '',
      score: Math.min(100, Math.max(0, Number(c.score) || 50)),
      selected: (Number(c.score) || 50) >= 60
    }
  })

  sendAILog(taskId, `✅ 切片生成完成：共 ${clips.length} 个切片`)
  for (const c of clips) {
    sendAILog(taskId, `  · [${formatSec(c.startTime)}-${formatSec(c.endTime)}] ${c.title} (★${c.score})`)
  }

  return clips
}

/**
 * Step 3: 精华版生成 — 基于切片和评分，选出最佳组合
 */
async function agentStep3_GenerateSummary(
  taskId: string,
  apiKey: string,
  model: string,
  clips: ClipCandidate[],
  videoDuration: number,
  targetDuration: number
): Promise<SummarySegment[]> {
  sendAILog(taskId, '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  sendAILog(taskId, '⭐ **Agent Step 3/4: 精华版编排**')
  sendAILog(taskId, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

  // 工具调用：加载切片评分数据
  sendToolCall(taskId, '加载切片评分数据', 'start', `${clips.length} 个切片`)
  sendToolCall(taskId, '加载切片评分数据', 'end', `成功加载 ${clips.length} 个切片，总时长 ${clips.reduce((s, c) => s + c.duration, 0)}s`)

  const clipsSummary = clips.map((c, i) =>
    `${i + 1}. [${c.startTime}s-${c.endTime}s] "${c.title}" — ${c.summary} (评分: ${c.score}, 时长: ${c.duration}s)`
  ).join('\n')

  const systemPrompt = `你是一个视频精华版编排专家。基于已生成的切片列表，选出最佳组合编排精华版。

视频总时长：${videoDuration} 秒
目标精华版时长：${targetDuration} 秒（允许 ±20% 浮动）

已有切片列表：
${clipsSummary}

你的任务：
1. 从切片中选出最有价值的片段
2. 总时长尽量接近目标时长 ${targetDuration} 秒
3. 选择标准：优先选高分片段，但也要保证叙事连贯性
4. 可以截取切片的一部分（不必完整选取整个切片）

直接输出 JSON：

\`\`\`json
{
  "summary": [
    {
      "startTime": 起始秒数,
      "endTime": 结束秒数,
      "reason": "选取这段的理由"
    }
  ],
  "totalDuration": 总时长秒数,
  "coverageNote": "对精华版内容的整体说明"
}
\`\`\`

注意：
- summary 按时间顺序排列
- 片段之间可以不连续（会自动拼接）
- 确保每个片段都是完整的语义单元`

  // 工具调用：调用 LLM 编排精华版
  sendToolCall(taskId, '调用 LLM 编排精华版', 'start', `模型: ${model} | 目标时长: ${targetDuration}s`)
  const { json } = await callLLMStep(
    taskId, 'Step3-精华版', apiKey, model, systemPrompt, '', 2048
  )
  sendToolCall(taskId, '调用 LLM 编排精华版', 'end', 'LLM 输出解析成功')

  const rawSummary = json?.summary || []
  const summary: SummarySegment[] = rawSummary.map((s: any) => {
    const startTime = Number(s.startTime) || 0
    const endTime = Number(s.endTime) || 0
    return {
      id: genId(),
      startTime,
      endTime,
      duration: Math.max(0, endTime - startTime),
      reason: s.reason || '',
      locked: false
    }
  })

  const totalDur = summary.reduce((sum, s) => sum + s.duration, 0)
  sendAILog(taskId, `✅ 精华版编排完成：${summary.length} 个片段，总时长 ${totalDur} 秒（目标 ${targetDuration} 秒）`)
  if (json?.coverageNote) {
    sendAILog(taskId, `📝 ${json.coverageNote}`)
  }

  return summary
}

/**
 * Step 4: 字幕生成 — 基于转写文本生成精简字幕
 */
async function agentStep4_GenerateSubtitles(
  taskId: string,
  apiKey: string,
  model: string,
  transcript: string,
  videoDuration: number,
  needBilingual: boolean
): Promise<SubtitleEntry[]> {
  sendAILog(taskId, '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  sendAILog(taskId, '📝 **Agent Step 4/4: 字幕生成**')
  sendAILog(taskId, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

  // 工具调用：读取转写文本用于字幕
  sendToolCall(taskId, '读取转写文本', 'start', `${transcript.length} 个字符`)
  sendToolCall(taskId, '读取转写文本', 'end', `成功加载转写文本`)

  const systemPrompt = `你是一个专业的字幕制作专家。基于视频转写文本生成规范的字幕。

视频总时长：${videoDuration} 秒

你的任务：
1. 将转写文本整理成规范的字幕条目
2. 每条字幕 10-25 个字符左右（太长观众看不完）
3. 根据语义自然断句，不要在句子中间截断
4. 保留原始时间戳对应关系
${needBilingual ? '5. 同时提供英文翻译（translatedText 字段）' : ''}

直接输出 JSON：

\`\`\`json
{
  "subtitles": [
    {
      "startTime": 起始秒数,
      "endTime": 结束秒数,
      "text": "字幕文本"${needBilingual ? ',\n      "translatedText": "English translation"' : ''}
    }
  ]
}
\`\`\`

注意：
- 时间范围必须在 0 到 ${videoDuration} 秒之间
- 字幕之间的时间间隔要合理
- 去除口语化的语气词（嗯、啊、那个等）`

  const userPrompt = `以下是转写文本，请生成字幕：

${transcript}`

  // 工具调用：调用 LLM 生成字幕
  sendToolCall(taskId, '调用 LLM 生成字幕', 'start', `模型: ${model}`)
  const { json } = await callLLMStep(
    taskId, 'Step4-字幕', apiKey, model, systemPrompt, userPrompt, 8192
  )
  sendToolCall(taskId, '调用 LLM 生成字幕', 'end', 'LLM 输出解析成功')

  const rawSubs = json?.subtitles || json || []
  const subtitles: SubtitleEntry[] = (Array.isArray(rawSubs) ? rawSubs : []).map((sub: any, i: number) => ({
    id: genId(),
    index: i + 1,
    startTime: Number(sub.startTime) || 0,
    endTime: Number(sub.endTime) || 0,
    text: sub.text || '',
    translatedText: sub.translatedText
  }))

  sendAILog(taskId, `✅ 字幕生成完成：共 ${subtitles.length} 条字幕`)

  return subtitles
}

// ============================================================
// Agent 主入口
// ============================================================

/** 运行 AI 分析流水线 — Agent 多步模式 */
export async function runAIAnalysis(
  taskId: string,
  options: AIAnalysisOptions
): Promise<AIAnalysisResult> {
  const { apiKey, model, transcript, videoDuration, videoFileName, targetDuration, modes } = options

  if (!apiKey || !apiKey.trim()) {
    throw new Error('未配置 API Key，请在设置中配置 MiniMax API Key')
  }

  const needSubtitles = modes.includes('subtitle_cn') || modes.includes('subtitle_bilingual')
  const needBilingual = modes.includes('subtitle_bilingual')
  const effectiveTargetDuration = targetDuration || Math.round(videoDuration * 0.3)

  sendAILog(taskId, '🤖 **AI Agent 分析引擎已启动**（Vercel AI SDK）')
  sendAILog(taskId, `📋 模型: ${model} | 模式: ${modes.join(', ')}`)
  sendAILog(taskId, `📊 视频时长: ${videoDuration}s | 目标精华版: ${effectiveTargetDuration}s`)
  sendAILog(taskId, `🔄 流水线: 语义分析 → 智能切片 → 精华编排${needSubtitles ? ' → 字幕生成' : ''}`)
  sendAILog(taskId, '')

  let clips: ClipCandidate[] = []
  let summary: SummarySegment[] = []
  let subtitles: SubtitleEntry[] = []
  let rawResponse = ''

  // ===== Step 1: 语义分析 =====
  let topics: any[] = []
  try {
    const step1Result = await agentStep1_SemanticAnalysis(
      taskId, apiKey, model, transcript, videoDuration, videoFileName
    )
    topics = step1Result.topics
    rawResponse += `\n--- Step 1 ---\n${JSON.stringify(step1Result, null, 2)}`
  } catch (err: any) {
    sendAILog(taskId, `❌ Step 1 语义分析失败: ${err.message}`)
    sendAILog(taskId, '⚡ 将跳过语义分析，直接进入切片生成（准确度可能降低）')
    // 构造一个简单的话题列表作为降级方案
    topics = [{
      topicTitle: '视频全部内容',
      startTime: 0,
      endTime: videoDuration,
      coreContent: `视频文件 ${videoFileName} 的完整内容`,
      importance: 'medium'
    }]
  }

  // ===== Step 2: 智能切片 =====
  try {
    clips = await agentStep2_GenerateClips(
      taskId, apiKey, model, transcript, videoDuration, topics
    )
    rawResponse += `\n--- Step 2 ---\n${JSON.stringify(clips, null, 2)}`
  } catch (err: any) {
    sendAILog(taskId, `❌ Step 2 切片生成失败: ${err.message}`)
    sendAILog(taskId, '⚡ 将使用话题大纲作为切片降级方案')
    // 降级：用话题作为切片
    clips = topics.map((t: any) => ({
      id: genId(),
      title: t.topicTitle || '未命名',
      startTime: Number(t.startTime) || 0,
      endTime: Number(t.endTime) || 0,
      duration: Math.max(0, (Number(t.endTime) || 0) - (Number(t.startTime) || 0)),
      summary: t.coreContent || '',
      reason: `基于话题分析（${t.importance}）`,
      score: t.importance === 'high' ? 85 : t.importance === 'medium' ? 65 : 45,
      selected: t.importance !== 'low'
    }))
  }

  // ===== Step 3: 精华版 =====
  if (clips.length > 0) {
    try {
      summary = await agentStep3_GenerateSummary(
        taskId, apiKey, model, clips, videoDuration, effectiveTargetDuration
      )
      rawResponse += `\n--- Step 3 ---\n${JSON.stringify(summary, null, 2)}`
    } catch (err: any) {
      sendAILog(taskId, `❌ Step 3 精华版生成失败: ${err.message}`)
      sendAILog(taskId, '⚡ 将使用高分切片自动生成精华版')
      // 降级：选择高分切片
      const sorted = [...clips].sort((a, b) => b.score - a.score)
      let accumulated = 0
      for (const c of sorted) {
        if (accumulated >= effectiveTargetDuration) break
        summary.push({
          id: genId(),
          startTime: c.startTime,
          endTime: c.endTime,
          duration: c.duration,
          reason: c.reason,
          locked: false
        })
        accumulated += c.duration
      }
      // 按时间排序
      summary.sort((a, b) => a.startTime - b.startTime)
    }
  }

  // ===== Step 4: 字幕（可选） =====
  if (needSubtitles) {
    try {
      subtitles = await agentStep4_GenerateSubtitles(
        taskId, apiKey, model, transcript, videoDuration, needBilingual
      )
      rawResponse += `\n--- Step 4 ---\n${JSON.stringify(subtitles, null, 2)}`
    } catch (err: any) {
      sendAILog(taskId, `❌ Step 4 字幕生成失败: ${err.message}`)
      sendAILog(taskId, '⚡ 字幕生成跳过，您可以后续手动添加')
    }
  }

  // ===== 完成 =====
  sendAILog(taskId, '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  sendAILog(taskId, '🎉 **Agent 分析流水线完成**')
  sendAILog(taskId, `📊 最终结果: ${clips.length} 个切片 | ${summary.length} 个精华片段 | ${subtitles.length} 条字幕`)
  sendAILog(taskId, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

  return {
    clips,
    summary,
    subtitles,
    transcript,
    rawResponse
  }
}

/** 格式化秒数为 MM:SS */
function formatSec(seconds: number): string {
  const s = Number(seconds) || 0
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`
}
