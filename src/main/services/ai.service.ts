import { BrowserWindow, net } from 'electron'
import { IPC_CHANNELS, type ClipCandidate, type SummarySegment, type SubtitleEntry } from '@shared/types/task'

const MINIMAX_BASE_URL = 'https://api.minimaxi.com/anthropic/v1'

import type { ClipGranularity } from '@shared/types/task'

export interface AIAnalysisOptions {
  apiKey: string
  model: string
  transcript: string
  videoDuration: number
  videoFileName: string
  targetDuration?: number
  modes: string[]
  /** 切片粒度：coarse=粗粒度, medium=中粒度(默认), fine=细粒度 */
  clipGranularity?: ClipGranularity
}

export interface AIAnalysisResult {
  clips: ClipCandidate[]
  summary: SummarySegment[]
  subtitles: SubtitleEntry[]
  transcript: string
  rawResponse: string
  /** 降级信息：记录哪些步骤失败并使用了降级方案 */
  degradedSteps: string[]
  /** 是否所有核心步骤（Step 1 + Step 2）都降级了 — 意味着 AI 分析实际上完全失败 */
  fullyDegraded: boolean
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
// 原生 HTTP 流式调用层（Anthropic Messages API 兼容）
// ============================================================

/**
 * 使用 Electron net.fetch 直接调用 MiniMax Anthropic 兼容 API（流式）
 * 实时将 token 发送到 renderer
 */
async function callLLMWithHTTP(
  taskId: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number
): Promise<string> {
  const url = `${MINIMAX_BASE_URL}/messages`

  // 强制使用 MiniMax-M2.7，忽略传入的 model 参数
  const fixedModel = 'MiniMax-M2.7'

  const body = JSON.stringify({
    model: fixedModel,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages: [
      { role: 'user', content: userPrompt }
    ],
    stream: true
  })

  const response = await net.fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`API 请求失败 (${response.status}): ${errorText}`)
  }

  if (!response.body) {
    throw new Error('API 响应无 body（流式模式需要 ReadableStream）')
  }

  let fullText = ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })

    // 按行解析 SSE 事件
    const lines = buffer.split('\n')
    buffer = lines.pop() || '' // 最后一个可能是不完整的行

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('event:')) continue
      if (!trimmed.startsWith('data:')) continue

      const data = trimmed.slice(5).trim()
      if (data === '[DONE]') continue

      try {
        const parsed = JSON.parse(data)
        // Anthropic SSE: content_block_delta 事件包含 delta.text
        if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
          const chunk = parsed.delta.text
          fullText += chunk
          sendStreamChunk(taskId, chunk, fullText)
        }
        // 错误事件
        if (parsed.type === 'error') {
          throw new Error(`API 流式错误: ${parsed.error?.message || JSON.stringify(parsed.error)}`)
        }
      } catch (e: any) {
        // JSON 解析失败的行跳过（可能是注释或空事件）
        if (e.message?.startsWith('API 流式错误')) throw e
      }
    }
  }

  if (!fullText) {
    throw new Error('API 返回空内容')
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
      const text = await callLLMWithHTTP(taskId, apiKey, model, systemPrompt, userPrompt, maxTokens)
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
  videoFileName: string,
  clipGranularity: ClipGranularity = 'medium'
): Promise<{ outline: string; topics: any[] }> {
  sendAILog(taskId, '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  sendAILog(taskId, '🔍 **Agent Step 1/4: 语义理解与内容大纲**')
  sendAILog(taskId, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

  // 工具调用：读取转写文本
  sendToolCall(taskId, '读取转写文本', 'start', `${transcript.length} 个字符`)
  sendToolCall(taskId, '读取转写文本', 'end', `成功加载 ${transcript.length} 个字符`)

  // 根据粒度和视频时长计算推荐大话题数范围
  const durationMinutes = Math.ceil(videoDuration / 60)
  // Step 1 识别大维度话题（纯按内容主题分组，不按时间均分）
  const topicConfig = {
    coarse: {
      label: '粗粒度',
      minTopics: Math.max(3, Math.floor(durationMinutes / 30)),
      maxTopics: Math.max(5, Math.floor(durationMinutes / 15)),
      desc: '按照大的主题模块划分（如：中东局势分析、美股行情解读、芯片行业深度等），每个大话题可以很长'
    },
    medium: {
      label: '中粒度',
      minTopics: Math.max(4, Math.floor(durationMinutes / 20)),
      maxTopics: Math.max(8, Math.floor(durationMinutes / 10)),
      desc: '按照大的讨论主题划分，关注话题的语义完整性而非时长'
    },
    fine: {
      label: '细粒度',
      minTopics: Math.max(5, Math.floor(durationMinutes / 15)),
      maxTopics: Math.max(10, Math.floor(durationMinutes / 8)),
      desc: '按照讨论主题划分，粒度稍细，但仍以内容语义为边界'
    }
  }[clipGranularity]

  const systemPrompt = `你是一个专业的视频内容分析专家。你的任务是阅读视频转写文本，按照**内容主题维度**识别出视频中讨论的几个大话题。

⚠️ **核心要求：你必须按照「内容主题」来划分话题，而不是按「时间均分」！**

视频信息：
- 文件名：${videoFileName}
- 总时长：${videoDuration} 秒（${durationMinutes}分钟）

你需要：
1. 通读全部转写文本，理解视频整体脉络
2. 识别视频中讨论了哪些**大的内容主题/板块**
3. 每个大话题应该是一个**独立的讨论主题**，比如：一个完整的新闻事件分析、一个完整的行业深度解读、一个完整的投资策略讨论等
4. 转写文本中的 [MM:SS-MM:SS] 是时间戳标记，据此精确定位话题的起止时间
5. **关键：话题的长度应该由内容决定**。如果一个主题讨论了 20 分钟，那它就是一个 20 分钟的大话题，不要人为把它切成 4 个 5 分钟的片段
6. **反面示例：不要按照 5 分钟、8 分钟等固定时长来机械划分，这样做是错误的**

请先用自然语言简短描述你对视频内容的整体理解（2-3句话），然后输出 JSON：

\`\`\`json
{
  "videoType": "视频类型（如：演讲、访谈、教程、综艺、直播、财经解读等）",
  "overallSummary": "视频整体内容简述（1-2句话）",
  "topics": [
    {
      "topicTitle": "大话题标题（要体现该段的核心主题，如：'中东局势深度分析'、'美光科技财报解读'）",
      "startTime": 起始秒数,
      "endTime": 结束秒数,
      "coreContent": "这个大话题讨论了哪些内容（2-3句话概述）",
      "subPoints": ["子观点1", "子观点2", "子观点3"],
      "importance": "high/medium/low"
    }
  ]
}
\`\`\`

注意：
- topics 必须覆盖视频全部时间范围，不能遗漏
- 时间范围必须在 0 到 ${videoDuration} 秒之间
- **大话题数量建议 ${topicConfig.minTopics}-${topicConfig.maxTopics} 个**（根据视频实际内容决定，不要硬凑数量）
- **不要按固定时长切割！** 一个 30 分钟的完整讨论就是一个话题，一个 2 分钟的插播也是一个话题
- 话题边界应该在「主题切换」的位置，比如：主持人说"接下来我们聊聊..."、讨论转向一个全新的领域等
- subPoints 列出该大话题内的子观点（3-6个），便于下一步细分
- topicTitle 要具体，如"中东战争对全球油价的冲击"而非"中东局势"，如"美光科技Q3财报深度解读"而非"财报分析"`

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
  topics: any[],
  clipGranularity: ClipGranularity = 'medium'
): Promise<ClipCandidate[]> {
  sendAILog(taskId, '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  sendAILog(taskId, '✂️ **Agent Step 2/4: 智能切片生成**')
  sendAILog(taskId, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

  // 工具调用：加载语义大纲
  sendToolCall(taskId, '加载语义大纲', 'start', `${topics.length} 个大话题`)
  sendToolCall(taskId, '加载语义大纲', 'end', `成功加载 ${topics.length} 个大话题段落`)

  // 构建带子观点信息的大话题摘要
  const topicsSummary = topics.map((t: any, i: number) => {
    const subPoints = t.subPoints && Array.isArray(t.subPoints)
      ? `\n     子观点: ${t.subPoints.join(' | ')}`
      : ''
    return `${i + 1}. [${t.startTime}s-${t.endTime}s] 「${t.topicTitle}」 (重要性: ${t.importance})\n     概述: ${t.coreContent}${subPoints}`
  }).join('\n')

  const durationMinutes = Math.ceil(videoDuration / 60)
  const granularityConfig = {
    coarse: {
      label: '粗粒度',
      splitHint: '每个大话题保持完整，只在大话题内有明显子主题时才拆分。一个大话题可以直接对应一个切片',
      maxSubSplits: 2,  // 每个大话题最多拆成2个子切片
    },
    medium: {
      label: '中粒度',
      splitHint: '将每个大话题按照其内部的子观点/子话题进行拆分。每个切片应覆盖一个完整的子话题',
      maxSubSplits: 4,  // 每个大话题最多拆成4个子切片
    },
    fine: {
      label: '细粒度',
      splitHint: '将每个大话题尽可能细分为独立的子观点、案例分析、数据论述等。每个切片应覆盖一个具体的论点',
      maxSubSplits: 6,  // 每个大话题最多拆成6个子切片
    }
  }[clipGranularity]

  const systemPrompt = `你是一个专业的视频剪辑 AI。你的任务是将每个大话题拆分为更细的子切片。

⚠️ **核心要求：基于大话题的内容语义来拆分子切片，不要按固定时长机械切割！**

视频总时长：${videoDuration} 秒（${durationMinutes}分钟）
切片粒度：${granularityConfig.label}

上一步识别出的大话题：
${topicsSummary}

你的任务：
1. **逐个处理每个大话题**，将其拆分为更细的子切片
2. 拆分依据是**内容语义**：每个子切片应该覆盖一个独立的子观点、案例分析、数据解读或论述
3. ${granularityConfig.splitHint}
4. 每个大话题通常拆分为 1-${granularityConfig.maxSubSplits} 个子切片（视内容丰富度而定）
5. **短话题（<3分钟）不需要拆分，直接作为一个切片**
6. 为每个切片评分（0-100），基于：内容信息密度、趣味性、独立可看性
7. 参考原始转写文本确认时间边界的精确性

直接输出 JSON，不需要思考过程：

\`\`\`json
{
  "clips": [
    {
      "parentTopic": "所属大话题标题",
      "title": "切片标题（简洁有吸引力，要体现具体内容）",
      "startTime": 起始秒数,
      "endTime": 结束秒数,
      "summary": "内容摘要（1-2句话，具体描述讲了什么观点/案例/结论）",
      "reason": "推荐理由（为什么这段值得看）",
      "score": 0-100
    }
  ]
}
\`\`\`

注意：
- **切片的时间范围必须在其所属大话题的时间范围内**
- 时间范围必须在 0 到 ${videoDuration} 秒之间
- 切片之间不要有大的时间间隔（除非确实是无意义的片段）
- score 要有区分度，不要都给相近的分数
- **切片边界应在语义自然断点处**（如：讲完一个案例、转入下一个观点等）
- **绝对不要按 5 分钟、8 分钟等固定时长切割！** 一个 12 分钟的深度分析可以是一个完整切片
- title 要具体，如「美光科技Q3营收翻倍分析」而非「财报数据」，如「以色列反击军事行动全景」而非「军事行动」`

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
      reason: c.reason || c.parentTopic || '',
      score: Math.min(100, Math.max(0, Number(c.score) || 50)),
      selected: (Number(c.score) || 50) >= 60
    }
  })

  // 按大话题分组输出日志
  sendAILog(taskId, `✅ 切片生成完成：${topics.length} 个大话题 → ${clips.length} 个切片`)
  const clipsByTopic = new Map<string, typeof clips>()
  for (const c of clips) {
    const raw = rawClips.find((r: any) => r.title === c.title)
    const parent = raw?.parentTopic || '未分类'
    if (!clipsByTopic.has(parent)) clipsByTopic.set(parent, [])
    clipsByTopic.get(parent)!.push(c)
  }
  for (const [topic, topicClips] of clipsByTopic) {
    sendAILog(taskId, `  📁 ${topic}（${topicClips.length} 个切片）`)
    for (const c of topicClips) {
      sendAILog(taskId, `    · [${formatSec(c.startTime)}-${formatSec(c.endTime)}] ${c.title} (★${c.score})`)
    }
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
// Step 5: AI 校验纠正层 —— 校验并修正第一层分析结果
// ============================================================

interface ValidationResult {
  clips: ClipCandidate[]
  summary: SummarySegment[]
  subtitles: SubtitleEntry[]
  corrections: string[] // 记录做了哪些修正
}

/**
 * Step 5: AI 校验纠正层
 * 对 Step 2-4 的结果进行校验，检查时间边界、内容一致性、合理性等问题
 */
async function agentStep5_ValidateAndCorrect(
  taskId: string,
  apiKey: string,
  model: string,
  transcript: string,
  videoDuration: number,
  videoFileName: string,
  targetDuration: number,
  clips: ClipCandidate[],
  summary: SummarySegment[],
  subtitles: SubtitleEntry[],
  needSubtitles: boolean
): Promise<ValidationResult> {
  sendAILog(taskId, '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  sendAILog(taskId, '🔍 **Agent Step 5/5: AI 校验纠正层**')
  sendAILog(taskId, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

  // 工具调用：加载第一层分析结果
  sendToolCall(taskId, '加载第一层分析结果', 'start', `${clips.length} 个切片, ${summary.length} 个精华片段, ${subtitles.length} 条字幕`)
  sendToolCall(taskId, '加载第一层分析结果', 'end', '成功加载')

  // 构建第一层结果的摘要
  const clipsSummary = clips.map((c, i) =>
    `${i + 1}. [${c.startTime}s-${c.endTime}s] "${c.title}" — ${c.summary} (评分: ${c.score})`
  ).join('\n')

  const summarySummary = summary.map((s, i) =>
    `${i + 1}. [${s.startTime}s-${s.endTime}s] 时长: ${s.duration}s — ${s.reason}`
  ).join('\n')

  const systemPrompt = `你是一个专业的视频内容校验专家。你的任务是检查并纠正 AI 第一层分析结果中的问题。

视频信息：
- 文件名：${videoFileName}
- 总时长：${videoDuration} 秒
- 目标精华版时长：${targetDuration} 秒（允许 ±20% 浮动）

第一层分析结果：

【切片列表】（共 ${clips.length} 个）：
${clipsSummary}

【精华版编排】（共 ${summary.length} 个片段）：
${summarySummary}

你需要检查以下问题：

1. **时间边界合法性**：
   - startTime 和 endTime 必须在 0 到 ${videoDuration} 秒之间
   - startTime 必须小于 endTime
   - 切片之间不能有明显重叠（允许 1-2 秒的过渡重叠）

2. **内容一致性**：
   - 切片标题是否与 summary 描述相符
   - 精华版选取的片段是否确实来自切片列表
   - 精华版总时长是否接近目标时长 ${targetDuration} 秒

3. **评分合理性**：
   - 评分是否有区分度（不要所有都是 70-80 分）
   - 高分切片是否确实比低分切片更有价值

4. **叙事连贯性**：
   - 精华版片段的时间顺序是否合理
   - 片段之间是否有逻辑跳跃

请输出校验后的完整结果（修正所有发现的问题）：

\`\`\`json
{
  "corrections": ["列出所有做的修正，如：修正了切片3的时间边界从 120-150 改为 125-148"],
  "clips": [
    {
      "title": "切片标题",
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
      "reason": "选取理由"
    }
  ],
  ${needSubtitles && subtitles[0]?.translatedText ? `"subtitles": [
    {
      "startTime": 起始秒数,
      "endTime": 结束秒数,
      "text": "字幕文本",
      "translatedText": "英文翻译"
    }
  ],` : needSubtitles ? `"subtitles": [
    {
      "startTime": 起始秒数,
      "endTime": 结束秒数,
      "text": "字幕文本"
    }
  ],` : ''}
  "validationPassed": true/false
}
\`\`\`

注意：
- 保持 clips 和 summary 的数量与输入基本一致，只修正明显错误
- 如果第一层结果基本正确，corrections 可以为空数组
- 时间边界必须与转写文本中的时间戳一致
- 评分要有区分度，范围 30-95 分`;

  const userPrompt = `原始转写文本（用于校验时间边界准确性）：

${transcript.substring(0, 8000)}${transcript.length > 8000 ? '\n...（文本已截断）' : ''}

请对第一层分析结果进行校验并输出修正后的完整结果。`;

  // 工具调用：调用 LLM 进行校验
  sendToolCall(taskId, '调用 LLM 校验纠正', 'start', `模型: ${model}`)
  const { json } = await callLLMStep(
    taskId, 'Step5-校验纠正', apiKey, model, systemPrompt, userPrompt, 8192
  )
  sendToolCall(taskId, '调用 LLM 校验纠正', 'end', 'LLM 输出解析成功')

  const corrections: string[] = json?.corrections || []
  const validationPassed = json?.validationPassed !== false

  // 解析校验后的 clips
  let validatedClips: ClipCandidate[] = clips
  if (json?.clips && Array.isArray(json.clips) && json.clips.length > 0) {
    validatedClips = json.clips.map((c: any, idx: number) => {
      const startTime = Math.max(0, Math.min(videoDuration, Number(c.startTime) || 0))
      const endTime = Math.max(startTime, Math.min(videoDuration, Number(c.endTime) || startTime + 30))
      return {
        id: clips[idx]?.id || genId(), // 保留原 ID 如果存在
        title: c.title || clips[idx]?.title || '未命名片段',
        startTime,
        endTime,
        duration: Math.max(0, endTime - startTime),
        summary: c.summary || clips[idx]?.summary || '',
        reason: c.reason || clips[idx]?.reason || '',
        score: Math.min(100, Math.max(0, Number(c.score) || clips[idx]?.score || 50)),
        selected: (Number(c.score) || clips[idx]?.score || 50) >= 60
      }
    })
  }

  // 解析校验后的 summary
  let validatedSummary: SummarySegment[] = summary
  if (json?.summary && Array.isArray(json.summary) && json.summary.length > 0) {
    validatedSummary = json.summary.map((s: any, idx: number) => {
      const startTime = Math.max(0, Math.min(videoDuration, Number(s.startTime) || 0))
      const endTime = Math.max(startTime, Math.min(videoDuration, Number(s.endTime) || startTime + 30))
      return {
        id: summary[idx]?.id || genId(),
        startTime,
        endTime,
        duration: Math.max(0, endTime - startTime),
        reason: s.reason || summary[idx]?.reason || '',
        locked: summary[idx]?.locked || false
      }
    })
  }

  // 解析校验后的 subtitles（如果需要）
  let validatedSubtitles: SubtitleEntry[] = subtitles
  if (needSubtitles && json?.subtitles && Array.isArray(json.subtitles) && json.subtitles.length > 0) {
    validatedSubtitles = json.subtitles.map((sub: any, idx: number) => ({
      id: subtitles[idx]?.id || genId(),
      index: idx + 1,
      startTime: Math.max(0, Math.min(videoDuration, Number(sub.startTime) || 0)),
      endTime: Math.max(0, Math.min(videoDuration, Number(sub.endTime) || 0)),
      text: sub.text || subtitles[idx]?.text || '',
      translatedText: sub.translatedText || subtitles[idx]?.translatedText
    }))
  }

  // 输出校验结果日志
  if (corrections.length > 0) {
    sendAILog(taskId, `✅ 校验完成：发现并修正了 ${corrections.length} 处问题`)
    for (const correction of corrections.slice(0, 5)) {
      sendAILog(taskId, `  · ${correction}`)
    }
    if (corrections.length > 5) {
      sendAILog(taskId, `  · ... 还有 ${corrections.length - 5} 处修正`)
    }
  } else if (!validationPassed) {
    sendAILog(taskId, `⚠️ 校验完成：发现潜在问题，但无需结构性修正`)
  } else {
    sendAILog(taskId, `✅ 校验完成：第一层分析结果质量良好，无需修正`)
  }

  return {
    clips: validatedClips,
    summary: validatedSummary,
    subtitles: validatedSubtitles,
    corrections
  }
}

// ============================================================
// Agent 主入口
// ============================================================

/** 运行 AI 分析流水线 — Agent 多步模式 */
export async function runAIAnalysis(
  taskId: string,
  options: AIAnalysisOptions
): Promise<AIAnalysisResult> {
  const { apiKey, model, transcript, videoDuration, videoFileName, targetDuration, modes, clipGranularity = 'medium' } = options

  if (!apiKey || !apiKey.trim()) {
    throw new Error('未配置 API Key，请在设置中配置 MiniMax API Key')
  }

  const needSubtitles = modes.includes('subtitle_cn') || modes.includes('subtitle_bilingual')
  const needBilingual = modes.includes('subtitle_bilingual')
  const effectiveTargetDuration = targetDuration || Math.round(videoDuration * 0.3)

  sendAILog(taskId, '🤖 **AI Agent 分析引擎已启动**（原生 HTTP 流式调用）')
  sendAILog(taskId, `📋 模型: ${model} | 模式: ${modes.join(', ')}`)
  sendAILog(taskId, `📊 视频时长: ${videoDuration}s | 目标精华版: ${effectiveTargetDuration}s | 切片粒度: ${clipGranularity}`)
  sendAILog(taskId, `🔄 流水线: 语义分析 → 智能切片 → 精华编排${needSubtitles ? ' → 字幕生成' : ''}`)
  sendAILog(taskId, '')

  let clips: ClipCandidate[] = []
  let summary: SummarySegment[] = []
  let subtitles: SubtitleEntry[] = []
  let rawResponse = ''
  const degradedSteps: string[] = []
  let lastError = ''

  // ===== Step 1: 语义分析 =====
  let topics: any[] = []
  try {
    const step1Result = await agentStep1_SemanticAnalysis(
      taskId, apiKey, model, transcript, videoDuration, videoFileName, clipGranularity
    )
    topics = step1Result.topics
    rawResponse += `\n--- Step 1 ---\n${JSON.stringify(step1Result, null, 2)}`
  } catch (err: any) {
    lastError = err.message
    degradedSteps.push('Step1-语义分析')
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
      taskId, apiKey, model, transcript, videoDuration, topics, clipGranularity
    )
    rawResponse += `\n--- Step 2 ---\n${JSON.stringify(clips, null, 2)}`
  } catch (err: any) {
    lastError = err.message
    degradedSteps.push('Step2-智能切片')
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
      lastError = err.message
      degradedSteps.push('Step3-精华版')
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
      degradedSteps.push('Step4-字幕')
      sendAILog(taskId, `❌ Step 4 字幕生成失败: ${err.message}`)
      sendAILog(taskId, '⚡ 字幕生成跳过，您可以后续手动添加')
    }
  }

  // ===== Step 5: AI 校验纠正层 =====
  // 只有在核心步骤（Step 1 或 Step 2）没有降级时才进行校验
  const canValidate = !degradedSteps.includes('Step1-语义分析') || !degradedSteps.includes('Step2-智能切片')
  if (canValidate && clips.length > 0) {
    try {
      const validationResult = await agentStep5_ValidateAndCorrect(
        taskId, apiKey, model, transcript, videoDuration, videoFileName,
        effectiveTargetDuration, clips, summary, subtitles, needSubtitles
      )
      clips = validationResult.clips
      summary = validationResult.summary
      subtitles = validationResult.subtitles
      rawResponse += `\n--- Step 5 ---\n${JSON.stringify({
        corrections: validationResult.corrections,
        clips: validationResult.clips,
        summary: validationResult.summary,
        subtitles: validationResult.subtitles
      }, null, 2)}`
      if (validationResult.corrections.length > 0) {
        degradedSteps.push('Step5-校验纠正（已修正问题）')
      }
    } catch (err: any) {
      sendAILog(taskId, `⚠️ Step 5 校验层失败: ${err.message}`)
      sendAILog(taskId, '⚡ 将使用第一层分析结果（未经校验）')
      // 校验失败不影响整体流程，继续使用第一层结果
    }
  }

  // ===== 检查是否所有核心步骤都降级了 =====
  const coreStepsFailed = degradedSteps.includes('Step1-语义分析') && degradedSteps.includes('Step2-智能切片')
  if (coreStepsFailed) {
    sendAILog(taskId, '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
    sendAILog(taskId, '🚨 **AI 分析完全失败 — 所有核心步骤均降级**')
    sendAILog(taskId, `❌ 失败步骤: ${degradedSteps.join(', ')}`)
    sendAILog(taskId, `❌ 最后一个错误: ${lastError}`)
    sendAILog(taskId, '')
    sendAILog(taskId, '📋 **可能原因及排查方法:**')
    sendAILog(taskId, '  1. API Key 无效或已过期 → 在设置中重新填写并测试连接')
    sendAILog(taskId, '  2. MiniMax 账户余额不足 → 前往 MiniMax 平台充值')
    sendAILog(taskId, '  3. 网络连接问题 → 检查网络/代理设置')
    sendAILog(taskId, '  4. 模型名称错误 → 确认使用 MiniMax-M2.5 或其他有效模型')
    sendAILog(taskId, '')
    sendAILog(taskId, '⚠️ 当前生成的切片为降级结果（整个视频作为单一片段），不代表真正的 AI 分析')
    sendAILog(taskId, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  } else {
    // ===== 正常完成 =====
    sendAILog(taskId, '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
    if (degradedSteps.length > 0) {
      sendAILog(taskId, `⚠️ **Agent 分析流水线完成（部分步骤降级: ${degradedSteps.join(', ')}）**`)
    } else {
      sendAILog(taskId, '🎉 **Agent 分析流水线完成**')
    }
    sendAILog(taskId, `📊 最终结果: ${clips.length} 个切片 | ${summary.length} 个精华片段 | ${subtitles.length} 条字幕`)
    sendAILog(taskId, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  }

  return {
    clips,
    summary,
    subtitles,
    transcript,
    rawResponse,
    degradedSteps,
    fullyDegraded: coreStepsFailed
  }
}

/** 格式化秒数为 MM:SS */
function formatSec(seconds: number): string {
  const s = Number(seconds) || 0
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`
}

// ============================================================
// AI Chat 对话服务 — 支持流式输出
// ============================================================

export interface AIChatContext {
  /** 视频文件名 */
  videoFileName?: string
  /** 视频时长（秒） */
  videoDuration?: number
  /** 转写文本（可能很长，会截断） */
  transcript?: string
  /** 当前所有切片 */
  clips?: ClipCandidate[]
  /** 当前选中的切片 */
  activeClip?: ClipCandidate | null
  /** 对话历史 */
  history?: Array<{ role: 'user' | 'assistant'; content: string }>
}

/**
 * AI Chat 流式对话
 * 将用户消息 + 上下文发送给 LLM，流式返回结果
 */
export async function runAIChatStream(
  chatId: string,
  apiKey: string,
  model: string,
  userMessage: string,
  context: AIChatContext
): Promise<string> {
  const { videoFileName, videoDuration, transcript, clips, activeClip, history } = context

  // 构建系统提示词
  const systemParts: string[] = [
    '你是一个专业的 AI 视频剪辑助手，正在帮助用户分析和编辑视频切片。',
    '你可以：',
    '1. 分析某个切片的内容，给出优化建议',
    '2. 根据用户指定的侧重点重新分析视频，生成新的切片方案',
    '3. 优化切片标题、摘要',
    '4. 回答关于视频内容的问题',
    '',
    '## 回复格式规范',
    '你的回复可以包含普通文本和结构化的操作卡片。',
    '当你需要建议修改切片时，请在回复中嵌入 JSON 操作块，格式如下：',
    '',
    '```action',
    '{',
    '  "type": "update_clip" | "suggest_clips" | "analysis_card",',
    '  "data": { ... }',
    '}',
    '```',
    '',
    '### 操作类型说明：',
    '- **update_clip**: 建议更新某个切片的属性（标题、摘要、时间范围等）',
    '  data: { "clipId": "xxx", "title?": "新标题", "summary?": "新摘要", "reason?": "新理由", "score?": 85 }',
    '',
    '- **suggest_clips**: 建议一组新的切片方案（用于重新分析场景）',
    '  data: { "clips": [{ "title": "...", "startTime": 0, "endTime": 60, "summary": "...", "reason": "...", "score": 80 }] }',
    '',
    '- **analysis_card**: 分析结果卡片（用于展示分析结论）',
    '  data: { "title": "分析标题", "points": ["要点1", "要点2"], "suggestion": "建议内容" }',
    '',
    '注意：',
    '- 操作块之外可以有正常的文字说明',
    '- 不是所有回复都需要操作块，简单问答直接用文字回复即可',
    '- 回复请使用中文'
  ]

  // 注入视频上下文
  if (videoFileName || videoDuration) {
    systemParts.push('')
    systemParts.push('## 当前视频信息')
    if (videoFileName) systemParts.push(`- 文件名：${videoFileName}`)
    if (videoDuration) systemParts.push(`- 总时长：${videoDuration} 秒（${Math.ceil(videoDuration / 60)} 分钟）`)
  }

  // 注入切片上下文
  if (clips && clips.length > 0) {
    systemParts.push('')
    systemParts.push(`## 当前切片列表（共 ${clips.length} 个）`)
    for (const c of clips) {
      systemParts.push(`- [${formatSec(c.startTime)}-${formatSec(c.endTime)}] "${c.title}" — ${c.summary} (评分: ${c.score}, ${c.selected ? '已选' : '未选'})`)
    }
  }

  // 注入当前选中切片
  if (activeClip) {
    systemParts.push('')
    systemParts.push('## 用户当前选中的切片')
    systemParts.push(`- ID: ${activeClip.id}`)
    systemParts.push(`- 标题: ${activeClip.title}`)
    systemParts.push(`- 时间: ${formatSec(activeClip.startTime)} - ${formatSec(activeClip.endTime)}（${activeClip.duration}秒）`)
    systemParts.push(`- 摘要: ${activeClip.summary}`)
    systemParts.push(`- 推荐理由: ${activeClip.reason}`)
    systemParts.push(`- 评分: ${activeClip.score}`)
  }

  // 注入转写文本（截断到合理长度）
  if (transcript) {
    const maxLen = 6000
    const truncated = transcript.length > maxLen
      ? transcript.substring(0, maxLen) + '\n...（转写文本已截断）'
      : transcript
    systemParts.push('')
    systemParts.push('## 视频转写文本')
    systemParts.push(truncated)
  }

  const systemPrompt = systemParts.join('\n')

  // 构建消息列表（包含历史对话）
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = []
  if (history && history.length > 0) {
    // 只保留最近 10 轮对话
    const recentHistory = history.slice(-20)
    messages.push(...recentHistory)
  }
  messages.push({ role: 'user', content: userMessage })

  // 调用 LLM
  const url = `${MINIMAX_BASE_URL}/messages`
  const fixedModel = 'MiniMax-M2.7'

  const body = JSON.stringify({
    model: fixedModel,
    max_tokens: 4096,
    system: systemPrompt,
    messages,
    stream: true
  })

  const response = await net.fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`API 请求失败 (${response.status}): ${errorText}`)
  }

  if (!response.body) {
    throw new Error('API 响应无 body')
  }

  let fullText = ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  const windows = BrowserWindow.getAllWindows()

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('event:')) continue
      if (!trimmed.startsWith('data:')) continue

      const data = trimmed.slice(5).trim()
      if (data === '[DONE]') continue

      try {
        const parsed = JSON.parse(data)
        if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
          const chunk = parsed.delta.text
          fullText += chunk
          // 发送流式 chunk 到 renderer
          for (const win of windows) {
            if (!win.isDestroyed()) {
              win.webContents.send(IPC_CHANNELS.AI_CHAT_STREAM, chatId, chunk, fullText)
            }
          }
        }
        if (parsed.type === 'error') {
          throw new Error(`API 流式错误: ${parsed.error?.message || JSON.stringify(parsed.error)}`)
        }
      } catch (e: any) {
        if (e.message?.startsWith('API 流式错误')) throw e
      }
    }
  }

  // 发送完成事件
  for (const win of windows) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.AI_CHAT_STREAM_END, chatId, fullText)
    }
  }

  return fullText
}
