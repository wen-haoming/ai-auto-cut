import { spawn } from 'child_process'
import { existsSync, readFileSync, unlinkSync } from 'fs'
import { join } from 'path'
import { homedir, tmpdir } from 'os'
import { sendAILog } from './ai.service'

/**
 * ASR 语音转写服务
 *
 * 使用 whisper.cpp (whisper-cli) 进行本地语音转写
 * 需要通过 `brew install whisper-cpp` 安装
 * 模型文件通过 whisper.cpp 官方脚本下载
 */

export interface ASROptions {
  audioPath: string
  language?: string
  model?: string   // tiny, base, small, medium, large-v3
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
// whisper.cpp (whisper-cli) 引擎
// ============================================================

/**
 * 查找 whisper-cli 可执行文件路径
 */
function findWhisperCli(): string | null {
  const { execSync } = require('child_process')
  try {
    const p = execSync('which whisper-cli', { timeout: 5000 }).toString().trim()
    if (p && existsSync(p)) return p
  } catch { /* ignore */ }

  // 常见安装路径
  const candidates = [
    '/opt/homebrew/bin/whisper-cli',
    '/usr/local/bin/whisper-cli',
    join(homedir(), '.local', 'bin', 'whisper-cli'),
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return null
}

/**
 * whisper.cpp 模型大小映射
 */
const WHISPER_CPP_MODEL_MAP: Record<string, string> = {
  'tiny': 'ggml-tiny.bin',
  'base': 'ggml-base.bin',
  'small': 'ggml-small.bin',
  'medium': 'ggml-medium.bin',
  'large-v3': 'ggml-large-v3.bin',
  'large': 'ggml-large-v3.bin',
}

/**
 * 查找 GGML 模型文件
 */
function findWhisperModel(modelSize: string): string | null {
  const modelFile = WHISPER_CPP_MODEL_MAP[modelSize] || `ggml-${modelSize}.bin`

  // 搜索多个可能的模型目录
  const searchDirs = [
    join(homedir(), '.local', 'share', 'whisper-cpp', 'models'),
    join(homedir(), '.cache', 'whisper', 'models'),
    join(homedir(), 'whisper-models'),
    '/opt/homebrew/share/whisper-cpp/models',
    '/usr/local/share/whisper-cpp/models',
  ]

  for (const dir of searchDirs) {
    const fullPath = join(dir, modelFile)
    if (existsSync(fullPath)) return fullPath
  }
  return null
}

/**
 * 检查 whisper.cpp 是否可用（有 CLI + 有模型文件）
 */
export function isWhisperCppAvailable(modelSize = 'base'): { available: boolean; cli: string | null; model: string | null } {
  const cli = findWhisperCli()
  const model = findWhisperModel(modelSize)
  return {
    available: !!cli && !!model,
    cli,
    model
  }
}

/**
 * 解析 whisper.cpp 的时间戳格式 "HH:MM:SS,mmm" → 秒数
 */
function parseWhisperTimestamp(ts: string): number {
  // 格式: "00:00:05,000" 或 "00:00:05.000"
  const match = ts.match(/(\d+):(\d+):(\d+)[,.](\d+)/)
  if (!match) return 0
  const h = parseInt(match[1])
  const m = parseInt(match[2])
  const s = parseInt(match[3])
  const ms = parseInt(match[4])
  return h * 3600 + m * 60 + s + ms / 1000
}

// ============================================================
// 统一入口
// ============================================================

/**
 * 使用 whisper.cpp (whisper-cli) 进行语音转写
 * Apple Silicon Metal 加速，高性能本地转写
 */
export async function transcribeAudio(options: ASROptions): Promise<ASRResult> {
  const {
    audioPath,
    language = 'auto',
    model = 'base',
    taskId,
    onProgress
  } = options

  if (!existsSync(audioPath)) {
    throw new Error(`音频文件不存在: ${audioPath}`)
  }

  const cliPath = findWhisperCli()
  const modelPath = findWhisperModel(model)

  if (!cliPath) {
    throw new Error(
      'whisper-cli 未安装。请执行: brew install whisper-cpp\n' +
      '详情: https://github.com/ggml-org/whisper.cpp'
    )
  }
  if (!modelPath) {
    throw new Error(
      `whisper.cpp 模型文件未找到: ggml-${model}.bin\n` +
      '请下载模型: https://github.com/ggml-org/whisper.cpp/tree/master/models\n' +
      `放置到: ${join(homedir(), '.local', 'share', 'whisper-cpp', 'models')}/`
    )
  }

  if (taskId) {
    sendAILog(taskId, `⚡ 使用 whisper.cpp (${model}) 进行本地语音转写 — C++ Metal 加速`)
    sendAILog(taskId, `📍 CLI: ${cliPath}`)
    sendAILog(taskId, `📍 模型: ${modelPath}`)
  }

  onProgress?.(0, '正在启动 whisper.cpp...')

  return new Promise<ASRResult>((resolve, reject) => {
    const outputBase = join(tmpdir(), `whisper_${Date.now()}`)
    const outputJsonPath = `${outputBase}.json`

    const args = [
      '-m', modelPath,
      '-l', language,
      '-oj',                // 输出 JSON
      '-of', outputBase,    // 输出文件前缀
      '-t', '8',            // 8 线程
      '-pp',                // 打印进度
      '-f', audioPath,      // 输入音频
    ]

    if (taskId) {
      sendAILog(taskId, `🚀 执行: whisper-cli ${args.join(' ')}`)
    }

    onProgress?.(5, '模型加载中...')

    const proc = spawn(cliPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env }
    })

    let stderr = ''
    const startTime = Date.now()

    // whisper-cli 的进度通过 stderr 输出
    proc.stderr.on('data', (data: Buffer) => {
      const text = data.toString()
      stderr += text

      // 解析 whisper-cli 进度输出：whisper_print_progress_callback: progress = XX%
      const progressMatch = text.match(/progress\s*=\s*(\d+)%/g)
      if (progressMatch) {
        for (const m of progressMatch) {
          const pctMatch = m.match(/(\d+)/)
          if (pctMatch) {
            const pct = Math.min(95, parseInt(pctMatch[1]))
            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1)
            onProgress?.(pct, `whisper.cpp 转写中... ${pct}% (${elapsed}s)`)
            if (taskId && pct % 10 === 0) {
              sendAILog(taskId, `📊 [${pct}%] whisper.cpp 转写中... (${elapsed}s)`)
            }
          }
        }
      }
    })

    // stdout 忽略，我们从输出文件读取结果
    proc.stdout.on('data', () => { /* ignore */ })

    // 超时保护：5 分钟
    const timeout = setTimeout(() => {
      proc.kill('SIGKILL')
      reject(new Error('whisper.cpp 转写超时（5分钟），音频文件可能过大'))
    }, 5 * 60 * 1000)

    proc.on('close', (code) => {
      clearTimeout(timeout)
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1)

      if (code !== 0) {
        const errMsg = stderr.trim().split('\n').pop() || `whisper-cli 退出码: ${code}`
        if (taskId) {
          sendAILog(taskId, `❌ whisper.cpp 执行失败 (exit ${code}): ${errMsg}`)
        }
        reject(new Error(`whisper.cpp 转写失败: ${errMsg}`))
        return
      }

      // 读取输出的 JSON 文件
      try {
        if (!existsSync(outputJsonPath)) {
          throw new Error(`whisper.cpp 输出文件不存在: ${outputJsonPath}`)
        }

        const raw = readFileSync(outputJsonPath, 'utf-8')
        const jsonData = JSON.parse(raw)

        // whisper.cpp JSON 格式：
        // { transcription: [{ timestamps: { from: "00:00:00,000", to: "00:00:05,000" }, text: "..." }, ...] }
        const segments: ASRResult['segments'] = []
        let fullText = ''

        if (jsonData.transcription && Array.isArray(jsonData.transcription)) {
          for (const seg of jsonData.transcription) {
            const startSec = parseWhisperTimestamp(seg.timestamps?.from || '00:00:00,000')
            const endSec = parseWhisperTimestamp(seg.timestamps?.to || '00:00:00,000')
            const text = (seg.text || '').trim()
            if (text) {
              segments.push({ start: startSec, end: endSec, text })
              fullText += (fullText ? ' ' : '') + text
            }
          }
        }

        // 清理临时文件
        try { unlinkSync(outputJsonPath) } catch { /* ignore */ }

        if (taskId) {
          sendAILog(taskId, `✅ whisper.cpp 转写完成！${segments.length} 个片段，耗时 ${elapsed}s（⚡ C++ Metal 加速）`)
        }

        onProgress?.(100, '转写完成')

        resolve({
          text: fullText,
          segments,
          language: language,
          duration: segments.length > 0 ? segments[segments.length - 1].end : 0
        })
      } catch (parseErr: any) {
        if (taskId) {
          sendAILog(taskId, `❌ 解析 whisper.cpp 结果失败: ${parseErr.message}`)
        }
        reject(new Error(`解析 whisper.cpp 结果失败: ${parseErr.message}`))
      }
    })

    proc.on('error', (err) => {
      clearTimeout(timeout)
      if (taskId) {
        sendAILog(taskId, `❌ 无法启动 whisper-cli: ${err.message}`)
      }
      reject(new Error(`无法启动 whisper-cli: ${err.message}`))
    })
  })
}

/**
 * 项目启动时检查 whisper.cpp 是否可用
 * whisper.cpp 不需要预加载模型，只需确认 CLI 和模型文件存在
 */
export async function preloadWhisperModel(model = 'base'): Promise<void> {
  const { available, cli, model: modelPath } = isWhisperCppAvailable(model)

  if (available) {
    console.log(`[ASR] ✅ whisper.cpp 已就绪 (cli=${cli}, model=${modelPath})`)
  } else {
    if (!cli) {
      console.warn('[ASR] ⚠️ whisper-cli 未安装。请执行: brew install whisper-cpp')
    }
    if (!modelPath) {
      console.warn(`[ASR] ⚠️ 模型文件 ggml-${model}.bin 未找到。请下载: https://github.com/ggml-org/whisper.cpp/tree/master/models`)
    }
  }
}
