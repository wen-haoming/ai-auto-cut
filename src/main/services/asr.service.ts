import { existsSync, mkdirSync, statSync, readdirSync, createWriteStream } from 'fs'
import { join } from 'path'
import { homedir, cpus } from 'os'
import { sendAILog } from './ai.service'

/**
 * ASR 语音转写服务
 *
 * 使用 sherpa-onnx-node (SenseVoice / Paraformer) 进行本地语音转写
 * 无需安装外部 CLI，Node.js 原生绑定，CPU 负载低，中文直出简体
 *
 * 模型通过前端设置页下载，存储在 ~/.local/share/sherpa-onnx/models/
 */

export interface ASROptions {
  audioPath: string
  language?: string
  model?: string   // sensevoice, paraformer（对应模型 ID）
  taskId?: string
  onProgress?: (pct: number, msg?: string) => void
}

export interface ASRResult {
  text: string
  segments: Array<{
    start: number
    end: number
    text: string
  }>
  language?: string
  duration?: number
}

// ============================================================
// sherpa-onnx 模型目录和配置
// ============================================================

/** 获取模型根目录 */
function getModelBaseDir(): string {
  return join(homedir(), '.local', 'share', 'sherpa-onnx', 'models')
}

/** sherpa-onnx 模型配置 */
interface SherpaModelConfig {
  id: string
  name: string
  size: string
  desc: string
  /** 模型文件夹名称 */
  dirName: string
  /** 模型类型：sensevoice / paraformer */
  type: 'sensevoice' | 'paraformer'
  /** 下载 URL（tar.bz2 压缩包） */
  downloadUrl: string
  /** 解压后需要检查的关键文件 */
  checkFile: string
  /** tokens 文件相对路径 */
  tokensFile: string
  /** 模型文件相对路径 */
  modelFile: string
}

const SHERPA_MODELS_CONFIG: SherpaModelConfig[] = [
  {
    id: 'sensevoice',
    name: 'SenseVoice (推荐)',
    size: '232MB',
    desc: '阿里达摩院出品，中文最强，简体直出，CPU 低负载',
    dirName: 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17',
    type: 'sensevoice',
    downloadUrl: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17.tar.bz2',
    checkFile: 'model.int8.onnx',
    tokensFile: 'tokens.txt',
    modelFile: 'model.int8.onnx',
  },
  {
    id: 'paraformer',
    name: 'Paraformer',
    size: '232MB',
    desc: '阿里 Paraformer 模型，中文识别准确，速度快',
    dirName: 'sherpa-onnx-paraformer-zh-2023-09-14',
    type: 'paraformer',
    downloadUrl: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-paraformer-zh-2023-09-14.tar.bz2',
    checkFile: 'model.int8.onnx',
    tokensFile: 'tokens.txt',
    modelFile: 'model.int8.onnx',
  },
]

/** 查找模型是否已安装 */
function findInstalledModel(modelId: string): { installed: boolean; modelDir: string | null } {
  const cfg = SHERPA_MODELS_CONFIG.find(m => m.id === modelId)
  if (!cfg) return { installed: false, modelDir: null }

  const baseDir = getModelBaseDir()
  const modelDir = join(baseDir, cfg.dirName)
  const checkPath = join(modelDir, cfg.checkFile)

  if (existsSync(checkPath)) {
    return { installed: true, modelDir }
  }
  return { installed: false, modelDir: null }
}

/**
 * 自动选择最佳可用模型
 * 优先级：sensevoice > paraformer
 */
export function findBestAvailableModel(): string {
  const preferred = ['sensevoice', 'paraformer']
  for (const m of preferred) {
    const { installed } = findInstalledModel(m)
    if (installed) return m
  }
  return 'sensevoice' // 默认
}

/**
 * 检查 sherpa-onnx 是否可用（有已安装的模型）
 */
export function isWhisperCppAvailable(modelSize = 'sensevoice'): { available: boolean; cli: string | null; model: string | null } {
  const { installed, modelDir } = findInstalledModel(modelSize)
  return {
    available: installed,
    cli: installed ? 'sherpa-onnx-node' : null,
    model: modelDir
  }
}

// ============================================================
// 转写质量检测
// ============================================================

/**
 * 检测转写结果质量
 * 如果大量片段都是相同的短文本，判定为低质量（hallucination）
 */
export function isLowQualityTranscription(segments: ASRResult['segments']): { isLow: boolean; reason: string } {
  if (segments.length === 0) return { isLow: true, reason: '转写结果为空' }

  const normalize = (t: string) => t.trim().replace(/^[\(\[\（【](.*)[\)\]\）】]$/, '$1').trim()

  const textCounts = new Map<string, number>()
  for (const seg of segments) {
    const t = normalize(seg.text)
    if (t.length === 0) continue
    textCounts.set(t, (textCounts.get(t) || 0) + 1)
  }

  const sorted = Array.from(textCounts.entries()).sort((a, b) => b[1] - a[1])
  const maxCount = sorted.length > 0 ? sorted[0][1] : 0
  const maxText = sorted.length > 0 ? sorted[0][0] : ''

  const ratio = maxCount / segments.length
  if (segments.length > 20 && ratio > 0.2) {
    return { isLow: true, reason: `重复率过高："${maxText}"出现 ${maxCount}/${segments.length} 次 (${(ratio * 100).toFixed(0)}%)` }
  }

  if (sorted.length >= 3 && segments.length > 20) {
    const top3Count = sorted.slice(0, 3).reduce((sum, [_, c]) => sum + c, 0)
    const top3Ratio = top3Count / segments.length
    if (top3Ratio > 0.5) {
      const top3Texts = sorted.slice(0, 3).map(([t, c]) => `"${t}"×${c}`).join(', ')
      return { isLow: true, reason: `Top3 高频文本占比过高: ${top3Texts}，合计 ${(top3Ratio * 100).toFixed(0)}%` }
    }
  }

  const shortSegments = segments.filter(s => normalize(s.text).length <= 3)
  const shortRatio = shortSegments.length / segments.length
  if (segments.length > 20 && shortRatio > 0.5) {
    return { isLow: true, reason: `超短文本片段过多：${shortSegments.length}/${segments.length} 个片段 ≤3 字符 (${(shortRatio * 100).toFixed(0)}%)` }
  }

  if (segments.length > 50 && textCounts.size < 10) {
    return { isLow: true, reason: `内容多样性极低：${segments.length} 个片段只有 ${textCounts.size} 个不同文本` }
  }

  return { isLow: false, reason: '' }
}

/**
 * 过滤低质量片段，保留有意义的转写内容
 */
export function filterHallucinationSegments(segments: ASRResult['segments']): ASRResult['segments'] {
  if (segments.length === 0) return []

  const normalize = (t: string) => t.trim().replace(/^[\(\[\（【](.*)[\)\]\）】]$/, '$1').trim()

  const textCounts = new Map<string, number>()
  for (const seg of segments) {
    const t = normalize(seg.text)
    if (t.length === 0) continue
    textCounts.set(t, (textCounts.get(t) || 0) + 1)
  }

  const total = segments.length
  const isHallucination = (text: string): boolean => {
    const t = normalize(text)
    const count = textCounts.get(t) || 0
    if (count > 5 && t.length <= 5) return true
    if (count / total > 0.1) return true
    return false
  }

  return segments.filter(seg => {
    const t = normalize(seg.text)
    if (t.length === 0) return false
    return !isHallucination(seg.text)
  })
}

// ============================================================
// sherpa-onnx 转写引擎
// ============================================================

/**
 * 使用 sherpa-onnx-node 进行语音转写
 * SenseVoice / Paraformer 模型，CPU 高效推理，中文简体直出
 */
export async function transcribeAudio(options: ASROptions): Promise<ASRResult> {
  const {
    audioPath,
    language = 'zh',
    model = 'sensevoice',
    taskId,
    onProgress
  } = options

  if (!existsSync(audioPath)) {
    throw new Error(`音频文件不存在: ${audioPath}`)
  }

  // 查找模型
  const modelId = model || findBestAvailableModel()
  const { installed, modelDir } = findInstalledModel(modelId)

  if (!installed || !modelDir) {
    throw new Error(
      `语音识别模型未安装: ${modelId}\n` +
      '请在设置页面下载 SenseVoice 模型后重试。'
    )
  }

  const cfg = SHERPA_MODELS_CONFIG.find(m => m.id === modelId)!

  if (taskId) {
    sendAILog(taskId, `⚡ 使用 sherpa-onnx (${cfg.name}) 进行本地语音转写 — ONNX Runtime 高效推理`)
    sendAILog(taskId, `📍 模型目录: ${modelDir}`)
  }

  onProgress?.(0, '正在加载 sherpa-onnx 引擎...')

  const startTime = Date.now()

  try {
    // 动态导入 sherpa-onnx-node（避免未安装时崩溃）
    const sherpa = require('sherpa-onnx-node')

    // 动态计算线程数
    const logicalCores = cpus().length || 8
    const numThreads = Math.max(2, Math.min(6, Math.floor(logicalCores / 2)))

    // 构建 recognizer 配置
    let recognizerConfig: any

    if (cfg.type === 'sensevoice') {
      recognizerConfig = {
        modelConfig: {
          senseVoice: {
            model: join(modelDir, cfg.modelFile),
            language: language === 'zh' ? 'zh' : language === 'en' ? 'en' : 'auto',
            useInverseTextNormalization: 1,
          },
          tokens: join(modelDir, cfg.tokensFile),
          numThreads,
          debug: 0,
          provider: 'cpu',
        },
      }
    } else if (cfg.type === 'paraformer') {
      recognizerConfig = {
        modelConfig: {
          paraformer: {
            model: join(modelDir, cfg.modelFile),
          },
          tokens: join(modelDir, cfg.tokensFile),
          numThreads,
          debug: 0,
          provider: 'cpu',
        },
      }
    } else {
      throw new Error(`不支持的模型类型: ${cfg.type}`)
    }

    if (taskId) {
      sendAILog(taskId, `🚀 创建识别器 (${numThreads}线程, CPU 模式)...`)
    }

    onProgress?.(5, '正在初始化模型...')

    // 创建离线识别器
    const recognizer = new sherpa.OfflineRecognizer(recognizerConfig)

    onProgress?.(10, '正在读取音频文件...')

    // 读取 WAV 文件
    const wave = sherpa.readWave(audioPath)

    if (taskId) {
      const durationSec = (wave.samples.length / wave.sampleRate).toFixed(1)
      sendAILog(taskId, `📊 音频时长: ${durationSec}s, 采样率: ${wave.sampleRate}Hz`)
    }

    onProgress?.(15, '正在进行语音识别...')

    // 创建 stream 并送入音频
    const stream = recognizer.createStream()
    stream.acceptWaveform({ samples: wave.samples, sampleRate: wave.sampleRate })

    // 执行识别
    if (taskId) {
      sendAILog(taskId, `🔍 开始识别（非流式模式）...`)
    }

    onProgress?.(20, '语音识别中...')

    // 模拟进度更新（sherpa-onnx 非流式识别没有进度回调）
    const progressInterval = setInterval(() => {
      const elapsed = (Date.now() - startTime) / 1000
      const estimatedPct = Math.min(90, 20 + elapsed * 3) // 估算进度
      onProgress?.(Math.round(estimatedPct), `语音识别中... (${elapsed.toFixed(1)}s)`)
    }, 500)

    try {
      recognizer.decode(stream)
    } finally {
      clearInterval(progressInterval)
    }

    // 获取结果
    const result = recognizer.getResult(stream)

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1)

    if (taskId) {
      sendAILog(taskId, `✅ sherpa-onnx 转写完成！耗时 ${elapsed}s（🚀 ONNX Runtime 高效推理）`)
    }

    // 解析结果：sherpa-onnx 返回 { text, timestamps, tokens }
    const fullText = (result.text || '').trim()
    const segments: ASRResult['segments'] = []

    if (result.timestamps && result.timestamps.length > 0 && result.tokens && result.tokens.length > 0) {
      // 有 token 级时间戳 → 合并为句子级分段
      // 策略：按标点符号（句号、问号、叹号、逗号后停顿等）分句
      const mergedSegments = mergeTokensToSegments(
        result.tokens,
        result.timestamps,
        result.durations || [],
        wave.samples.length / wave.sampleRate
      )
      segments.push(...mergedSegments)
    } else if (fullText) {
      // 无时间戳，作为单一片段
      const duration = wave.samples.length / wave.sampleRate
      segments.push({
        start: 0,
        end: duration,
        text: fullText,
      })
    }

    onProgress?.(100, '转写完成')

    return {
      text: fullText,
      segments,
      language: language,
      duration: wave.samples.length / wave.sampleRate
    }
  } catch (err: any) {
    if (taskId) {
      sendAILog(taskId, `❌ sherpa-onnx 转写失败: ${err.message}`)
    }
    throw new Error(`sherpa-onnx 转写失败: ${err.message}`)
  }
}

/**
 * 将 token 级别的时间戳合并为句子级分段
 * sherpa-onnx 返回的是 token 粒度的 timestamps，需要按标点分句
 */
function mergeTokensToSegments(
  tokens: string[],
  timestamps: number[],
  durations: number[],
  totalDuration: number
): ASRResult['segments'] {
  const segments: ASRResult['segments'] = []

  // 中文和英文的句子终止标点
  const sentenceEnd = /[。！？!?；;.…\n]/
  const pausePunct = /[，,、：:]/

  let currentText = ''
  let segStart = timestamps[0] || 0
  let lastEnd = 0

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] || ''
    const ts = timestamps[i] || lastEnd
    const dur = durations[i] || 0

    // 跳过特殊 token（如 <|zh|> <|HAPPY|> 等 SenseVoice 的元信息标签）
    if (token.startsWith('<|') && token.endsWith('|>')) continue
    // 跳过空 token
    if (!token.trim()) continue

    currentText += token
    lastEnd = ts + dur

    // 判断是否在句尾断句
    const isSentenceEnd = sentenceEnd.test(token)
    const isPause = pausePunct.test(token)
    const isLastToken = i === tokens.length - 1
    // 文本长度超过 50 字符且遇到暂停标点也断句
    const isLongPause = isPause && currentText.length > 50

    if ((isSentenceEnd || isLongPause || isLastToken) && currentText.trim()) {
      segments.push({
        start: segStart,
        end: lastEnd || (isLastToken ? totalDuration : segStart + 5),
        text: currentText.trim(),
      })
      currentText = ''
      // 下一段的起始时间
      if (i + 1 < timestamps.length) {
        segStart = timestamps[i + 1]
      }
    }
  }

  // 如果没有分出任何段（可能 tokens 不含标点），回退为按时间间隔分段
  if (segments.length === 0 && tokens.length > 0) {
    const fullText = tokens
      .filter(t => !t.startsWith('<|') || !t.endsWith('|>'))
      .join('')
      .trim()
    if (fullText) {
      segments.push({
        start: timestamps[0] || 0,
        end: lastEnd || totalDuration,
        text: fullText,
      })
    }
  }

  return segments
}

/**
 * 项目启动时检查 sherpa-onnx 是否可用
 */
export async function preloadWhisperModel(model = 'sensevoice'): Promise<void> {
  const { installed, modelDir } = findInstalledModel(model)

  if (installed) {
    console.log(`[ASR] ✅ sherpa-onnx 已就绪 (model=${modelDir})`)
  } else {
    console.warn('[ASR] ⚠️ sherpa-onnx 模型未安装。请在设置页面下载 SenseVoice 模型。')
  }
}

// ============================================================
// 模型管理：列表 & 下载
// ============================================================

/** 模型信息（与前端接口兼容） */
export interface WhisperModelInfo {
  id: string
  name: string
  size: string
  desc: string
  installed: boolean
  filePath?: string
  fileSize?: number
  downloadUrl: string
}

/**
 * 获取所有模型的安装状态
 */
export function listWhisperModels(): WhisperModelInfo[] {
  return SHERPA_MODELS_CONFIG.map(cfg => {
    const { installed, modelDir } = findInstalledModel(cfg.id)
    let fileSize: number | undefined
    if (installed && modelDir) {
      const modelFile = join(modelDir, cfg.checkFile)
      try { fileSize = statSync(modelFile).size } catch { /* ignore */ }
    }

    return {
      id: cfg.id,
      name: cfg.name,
      size: cfg.size,
      desc: cfg.desc,
      installed,
      filePath: modelDir || undefined,
      fileSize,
      downloadUrl: cfg.downloadUrl,
    }
  })
}

/**
 * 下载 sherpa-onnx 模型
 * 下载 tar.bz2 压缩包并解压到模型目录
 */
export async function downloadWhisperModel(
  modelId: string,
  onProgress?: (pct: number, msg: string) => void
): Promise<string> {
  const cfg = SHERPA_MODELS_CONFIG.find(m => m.id === modelId)
  if (!cfg) throw new Error(`未知模型: ${modelId}`)

  const baseDir = getModelBaseDir()
  const modelDir = join(baseDir, cfg.dirName)

  // 确保目录存在
  if (!existsSync(baseDir)) {
    mkdirSync(baseDir, { recursive: true })
  }

  const archiveName = cfg.downloadUrl.split('/').pop() || `${modelId}.tar.bz2`
  const archivePath = join(baseDir, archiveName)

  onProgress?.(0, `开始下载 ${cfg.name}...`)
  console.log(`[ASR] 开始下载模型: ${cfg.downloadUrl} -> ${archivePath}`)

  // 使用 Electron 的 net 模块下载（支持代理）
  const { net } = await import('electron')

  // 步骤 1: 下载压缩包
  await downloadFile(net, cfg.downloadUrl, archivePath, (pct, msg) => {
    // 下载占总进度的 80%
    onProgress?.(Math.round(pct * 0.8), msg)
  })

  // 步骤 2: 解压 tar.bz2
  onProgress?.(80, '正在解压模型文件...')
  console.log(`[ASR] 解压模型: ${archivePath} -> ${baseDir}`)

  try {
    const { execSync } = require('child_process')
    execSync(`tar -xjf "${archivePath}" -C "${baseDir}"`, { timeout: 120_000 })
    console.log(`[ASR] ✅ 模型解压完成: ${modelDir}`)
  } catch (err: any) {
    throw new Error(`解压模型失败: ${err.message}`)
  }

  // 步骤 3: 清理压缩包
  try {
    const { unlinkSync } = require('fs')
    unlinkSync(archivePath)
  } catch { /* ignore */ }

  // 验证
  const checkPath = join(modelDir, cfg.checkFile)
  if (!existsSync(checkPath)) {
    throw new Error(`模型解压后未找到关键文件: ${checkPath}`)
  }

  onProgress?.(100, '模型安装完成！')
  console.log(`[ASR] ✅ 模型安装完成: ${modelDir}`)

  return modelDir
}

/** 使用 Electron net 下载文件（支持重定向） */
async function downloadFile(
  net: any,
  url: string,
  destPath: string,
  onProgress?: (pct: number, msg: string) => void
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const request = net.request(url)

    request.on('response', (response: any) => {
      // 处理重定向
      if (response.statusCode === 301 || response.statusCode === 302) {
        const location = response.headers['location']
        const redirectUrl = Array.isArray(location) ? location[0] : location
        if (redirectUrl) {
          console.log(`[ASR] 重定向到: ${redirectUrl}`)
          downloadFile(net, redirectUrl, destPath, onProgress).then(resolve).catch(reject)
          return
        }
      }

      if (response.statusCode !== 200) {
        reject(new Error(`下载失败: HTTP ${response.statusCode}`))
        return
      }

      const contentLength = response.headers['content-length']
      const totalBytes = contentLength
        ? parseInt(Array.isArray(contentLength) ? contentLength[0] : contentLength, 10)
        : 0

      const writeStream = createWriteStream(destPath)
      let receivedBytes = 0

      response.on('data', (chunk: Buffer) => {
        writeStream.write(chunk)
        receivedBytes += chunk.length

        if (totalBytes > 0) {
          const pct = Math.round((receivedBytes / totalBytes) * 100)
          const receivedMB = (receivedBytes / 1024 / 1024).toFixed(1)
          const totalMB = (totalBytes / 1024 / 1024).toFixed(1)
          onProgress?.(pct, `下载中 ${receivedMB}MB / ${totalMB}MB`)
        }
      })

      response.on('end', () => {
        writeStream.end(() => {
          console.log(`[ASR] 文件下载完成: ${destPath} (${(receivedBytes / 1024 / 1024).toFixed(1)}MB)`)
          resolve()
        })
      })

      response.on('error', (err: Error) => {
        writeStream.destroy()
        reject(new Error(`下载出错: ${err.message}`))
      })
    })

    request.on('error', (err: Error) => {
      reject(new Error(`请求失败: ${err.message}`))
    })

    request.end()
  })
}
