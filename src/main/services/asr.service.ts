import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import { sendAILog } from './ai.service'

/**
 * ASR 语音转写服务
 *
 * 优先使用 whisper.cpp（whisper-cli），C++ 实现，Apple Silicon Metal 加速
 * 如果 whisper-cli 不可用，回退到 Python faster-whisper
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
// whisper.cpp (whisper-cli) 支持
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
 * whisper.cpp 的模型名与 OpenAI Whisper 不同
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
 * 使用 whisper.cpp (whisper-cli) 进行语音转写
 * 比 Python faster-whisper 快 4-10 倍，支持 Apple Silicon Metal 加速
 */
async function transcribeWithWhisperCpp(options: ASROptions): Promise<ASRResult> {
  const {
    audioPath,
    language = 'zh',
    model = 'base',
    taskId,
    onProgress
  } = options

  const cliPath = findWhisperCli()
  const modelPath = findWhisperModel(model)

  if (!cliPath) throw new Error('whisper-cli 未安装')
  if (!modelPath) throw new Error(`whisper.cpp 模型文件未找到: ${model}`)

  if (taskId) {
    sendAILog(taskId, `⚡ 使用 whisper.cpp (${model}) 进行本地语音转写 — C++ Metal 加速`)
    sendAILog(taskId, `📍 CLI: ${cliPath}`)
    sendAILog(taskId, `📍 模型: ${modelPath}`)
  }

  onProgress?.(0, '正在启动 whisper.cpp...')

  return new Promise<ASRResult>((resolve, reject) => {
    // whisper-cli 参数：
    //   -m: 模型路径
    //   -l: 语言
    //   -oj: 输出 JSON 格式
    //   -of: 输出文件路径（不含扩展名，whisper 会自动加 .json）
    //   -t: 线程数（M4 Pro 用 8 线程）
    //   -f: 输入音频文件
    //   --no-prints: 不打印到 stdout（只输出到文件）
    //   -pp: 打印进度
    //   -fa: flash attention (默认已启用)
    const { tmpdir } = require('os')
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

    // stdout 可能也有输出（取决于 --no-prints 是否使用）
    proc.stdout.on('data', () => { /* ignore stdout, we read from file */ })

    // 超时保护：5 分钟（whisper.cpp 应该很快）
    const timeout = setTimeout(() => {
      proc.kill('SIGKILL')
      reject(new Error('whisper.cpp 转写超时（5分钟）'))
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
        const { readFileSync, unlinkSync } = require('fs')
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
// Python faster-whisper 支持（回退方案）
// ============================================================

/**
 * 查找 Python3 可执行文件路径
 */
function findPython3(): string {
  const { execSync } = require('child_process')
  try {
    return execSync('which python3').toString().trim()
  } catch {
    // 回退尝试常见路径
    const candidates = [
      '/usr/bin/python3',
      '/usr/local/bin/python3',
      '/opt/homebrew/bin/python3'
    ]
    for (const p of candidates) {
      if (existsSync(p)) return p
    }
    throw new Error('未找到 python3，请确保系统已安装 Python 3')
  }
}

/**
 * 获取转写脚本路径
 * 开发模式下在项目根目录 scripts/transcribe.py
 * 打包后在 resources/scripts/transcribe.py
 */
function getScriptPath(): string {
  const { app } = require('electron')

  // 开发模式：项目根目录
  const devPath = join(app.getAppPath(), 'scripts', 'transcribe.py')
  if (existsSync(devPath)) return devPath

  // 开发模式（备用路径，electron-vite dev 模式下 appPath 可能在 out 下）
  const devPath2 = join(app.getAppPath(), '..', 'scripts', 'transcribe.py')
  if (existsSync(devPath2)) return devPath2

  // 再向上一级查找（从 out/main 向上）
  const devPath3 = join(app.getAppPath(), '..', '..', 'scripts', 'transcribe.py')
  if (existsSync(devPath3)) return devPath3

  // 打包模式
  const prodPath = join(process.resourcesPath || '', 'scripts', 'transcribe.py')
  if (existsSync(prodPath)) return prodPath

  throw new Error('未找到转写脚本 transcribe.py')
}

/**
 * 使用 Python faster-whisper 进行语音转写（回退方案）
 */
async function transcribeWithFasterWhisper(options: ASROptions): Promise<ASRResult> {
  const {
    audioPath,
    language = 'zh',
    model = 'base',
    taskId,
    onProgress
  } = options

  const python3 = findPython3()
  const scriptPath = getScriptPath()

  if (taskId) {
    sendAILog(taskId, `🎙️ 使用 faster-whisper (${model}) 进行本地语音转写（Python 回退方案）`)
    sendAILog(taskId, `📍 Python: ${python3}`)
    sendAILog(taskId, `📍 脚本: ${scriptPath}`)
  }

  onProgress?.(0, '正在启动 faster-whisper...')

  return new Promise<ASRResult>((resolve, reject) => {
    const args = [
      scriptPath,
      audioPath,
      '--model', model,
      '--language', language,
      '--device', 'auto'
    ]

    if (taskId) {
      sendAILog(taskId, `🚀 执行: python3 ${args.join(' ')}`)
    }

    const proc = spawn(python3, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONPATH: process.env.PYTHONPATH || '',
      }
    })

    let stdout = ''
    let stderr = ''

    proc.stdout.on('data', (data: Buffer) => {
      stdout += data.toString()
    })

    proc.stderr.on('data', (data: Buffer) => {
      const lines = data.toString().split('\n').filter(Boolean)
      for (const line of lines) {
        stderr += line + '\n'
        try {
          const info = JSON.parse(line)
          if (info.type === 'progress') {
            const pct = info.percent || 0
            const msg = info.message || ''
            onProgress?.(pct, msg)
            if (taskId && msg) {
              sendAILog(taskId, `📊 [${pct}%] ${msg}`)
            }
          } else if (info.type === 'error') {
            if (taskId) {
              sendAILog(taskId, `❌ ${info.message}`)
            }
          }
        } catch {
          if (taskId && line.trim()) {
            console.log(`[ASR:${taskId}] stderr: ${line.trim()}`)
          }
        }
      }
    })

    // 超时保护：10 分钟
    const timeout = setTimeout(() => {
      proc.kill('SIGKILL')
      reject(new Error('语音转写超时（10分钟），音频文件可能过大，请尝试使用更小的模型'))
    }, 10 * 60 * 1000)

    proc.on('close', (code) => {
      clearTimeout(timeout)

      if (code !== 0) {
        const errMsg = stderr.trim().split('\n').pop() || `转写进程退出码: ${code}`
        if (taskId) {
          sendAILog(taskId, `❌ faster-whisper 执行失败 (exit ${code})`)
        }
        reject(new Error(`语音转写失败: ${errMsg}`))
        return
      }

      try {
        const result = JSON.parse(stdout.trim())
        if (taskId) {
          const segCount = result.segments?.length || 0
          sendAILog(taskId, `✅ 语音转写完成！识别到 ${segCount} 个语音片段，语言: ${result.language}`)
        }
        resolve({
          text: result.text || '',
          segments: (result.segments || []).map((s: any) => ({
            start: s.start || 0,
            end: s.end || 0,
            text: s.text || ''
          })),
          language: result.language,
          duration: result.duration
        })
      } catch (parseErr: any) {
        if (taskId) {
          sendAILog(taskId, `❌ 解析转写结果失败: ${parseErr.message}`)
          sendAILog(taskId, `stdout 前200字符: ${stdout.substring(0, 200)}`)
        }
        reject(new Error(`解析转写结果失败: ${parseErr.message}`))
      }
    })

    proc.on('error', (err) => {
      clearTimeout(timeout)
      if (taskId) {
        sendAILog(taskId, `❌ 无法启动 Python 进程: ${err.message}`)
      }
      reject(new Error(`无法启动 Python 进程: ${err.message}`))
    })
  })
}

// ============================================================
// 统一入口（自动选择引擎）
// ============================================================

/**
 * 使用本地 ASR 进行语音转写
 *
 * 优先使用 whisper.cpp（C++ Metal 加速，比 Python 快 4-10 倍）
 * 如果 whisper.cpp 不可用，回退到 Python faster-whisper
 */
export async function transcribeAudio(options: ASROptions): Promise<ASRResult> {
  const {
    audioPath,
    model = 'base',
    taskId,
  } = options

  if (!existsSync(audioPath)) {
    throw new Error(`音频文件不存在: ${audioPath}`)
  }

  // 检查 whisper.cpp 是否可用
  const whisperCpp = isWhisperCppAvailable(model)

  if (whisperCpp.available) {
    // 优先使用 whisper.cpp
    if (taskId) {
      sendAILog(taskId, `🏎️ 检测到 whisper.cpp (C++ Metal 加速)，优先使用！`)
    }
    try {
      return await transcribeWithWhisperCpp(options)
    } catch (cppErr: any) {
      // whisper.cpp 失败，回退到 Python
      console.error(`[ASR] whisper.cpp failed, falling back to Python:`, cppErr)
      if (taskId) {
        sendAILog(taskId, `⚠️ whisper.cpp 失败: ${cppErr.message}，回退到 Python faster-whisper...`)
      }
      return await transcribeWithFasterWhisper(options)
    }
  } else {
    // whisper.cpp 不可用，直接使用 Python
    if (taskId) {
      const reason = !whisperCpp.cli
        ? 'whisper-cli 未安装（brew install whisper-cpp）'
        : `模型文件未找到（需下载 ggml-${model}.bin）`
      sendAILog(taskId, `ℹ️ whisper.cpp 不可用: ${reason}，使用 Python faster-whisper`)
    }
    return await transcribeWithFasterWhisper(options)
  }
}

/**
 * 项目启动时预加载 whisper 模型
 * whisper.cpp 不需要预加载（直接在命令行指定模型路径即可）
 * 此函数保留兼容性，仅在需要 Python 方案时预加载
 */
let modelPreloaded = false

export async function preloadWhisperModel(model = 'base'): Promise<void> {
  // 检查 whisper.cpp 是否可用
  const whisperCpp = isWhisperCppAvailable(model)
  if (whisperCpp.available) {
    console.log(`[ASR] ✅ whisper.cpp 可用 (cli=${whisperCpp.cli}, model=${whisperCpp.model})，无需预加载`)
    modelPreloaded = true
    return
  }

  // whisper.cpp 不可用，尝试预加载 Python faster-whisper
  if (modelPreloaded) {
    console.log('[ASR] 模型已预加载，跳过')
    return
  }

  let python3: string
  let scriptPath: string
  try {
    python3 = findPython3()
    scriptPath = getScriptPath()
  } catch (e: any) {
    console.warn(`[ASR] 预加载跳过: ${e.message}`)
    return
  }

  console.log(`[ASR] 开始预加载 faster-whisper 模型 (${model})...`)
  console.log(`[ASR] Python: ${python3}, Script: ${scriptPath}`)

  return new Promise<void>((resolve) => {
    const args = [
      scriptPath,
      '--model', model,
      '--preload'
    ]

    const proc = spawn(python3, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env }
    })

    let stdout = ''

    proc.stdout.on('data', (data: Buffer) => {
      stdout += data.toString()
    })

    proc.stderr.on('data', (data: Buffer) => {
      const lines = data.toString().split('\n').filter(Boolean)
      for (const line of lines) {
        try {
          const info = JSON.parse(line)
          if (info.type === 'progress' && info.message) {
            console.log(`[ASR:preload] [${info.percent}%] ${info.message}`)
          }
        } catch {
          if (line.trim()) console.log(`[ASR:preload] ${line.trim()}`)
        }
      }
    })

    // 预加载超时 5 分钟（首次需要下载模型）
    const timeout = setTimeout(() => {
      proc.kill('SIGKILL')
      console.warn('[ASR] 模型预加载超时（5分钟），将在首次转写时再加载')
      resolve()
    }, 5 * 60 * 1000)

    proc.on('close', (code) => {
      clearTimeout(timeout)
      if (code === 0) {
        modelPreloaded = true
        try {
          const result = JSON.parse(stdout.trim())
          console.log(`[ASR] ✅ 模型预加载完成! model=${result.model}, 耗时=${result.load_time}s`)
        } catch {
          console.log('[ASR] ✅ 模型预加载完成')
        }
      } else {
        console.warn(`[ASR] 模型预加载失败 (exit ${code})，将在首次转写时再加载`)
      }
      resolve()
    })

    proc.on('error', (err) => {
      clearTimeout(timeout)
      console.warn(`[ASR] 模型预加载出错: ${err.message}，将在首次转写时再加载`)
      resolve()
    })
  })
}
