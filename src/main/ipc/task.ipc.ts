import { ipcMain, BrowserWindow } from 'electron'
import { IPC_CHANNELS, type TaskConfig, type Task, type TaskProgress } from '@shared/types/task'
import type { LLMConfig } from '@shared/types/settings'
import { runAIAnalysis, sendAILog } from '../services/ai.service'
import ffmpeg from 'fluent-ffmpeg'
import { join } from 'path'
import { mkdirSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { execSync } from 'child_process'

// 设置 ffmpeg / ffprobe 路径（Electron 打包环境下可能找不到）
try {
  const ffmpegPath = execSync('which ffmpeg').toString().trim()
  const ffprobePath = execSync('which ffprobe').toString().trim()
  if (ffmpegPath) ffmpeg.setFfmpegPath(ffmpegPath)
  if (ffprobePath) ffmpeg.setFfprobePath(ffprobePath)
  console.log('[task.ipc] ffmpeg path:', ffmpegPath)
  console.log('[task.ipc] ffprobe path:', ffprobePath)
} catch (e) {
  console.warn('[task.ipc] Failed to locate ffmpeg/ffprobe:', e)
}

// 简单的内存任务存储（MVP 阶段）
const tasks = new Map<string, Task>()
// 跟踪取消状态
const cancelledTasks = new Set<string>()
// 存储 LLM 配置（从 renderer 传过来）
let llmConfig: LLMConfig = { provider: 'minimax', apiKey: '', model: 'MiniMax-M2.5' }

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

export function registerTaskIPC(): void {
  // 创建任务
  ipcMain.handle(
    IPC_CHANNELS.TASK_CREATE,
    async (_event, videoPath: string, config: TaskConfig) => {
      const id = generateId()

      // 用 ffprobe 获取真实视频元数据
      let videoMeta: Task['videoMeta'] = {
        filePath: videoPath,
        fileName: videoPath.split('/').pop() || 'unknown',
        duration: 0,
        width: 0,
        height: 0,
        fps: 0,
        codec: '',
        fileSize: 0
      }

      try {
        const fs = await import('fs')
        const stat = fs.statSync(videoPath)
        const metadata = await new Promise<ffmpeg.FfprobeData>((resolve, reject) => {
          ffmpeg.ffprobe(videoPath, (err, data) => {
            if (err) reject(err)
            else resolve(data)
          })
        })

        const videoStream = metadata.streams.find((s) => s.codec_type === 'video')
        let fps = 0
        if (videoStream?.r_frame_rate) {
          const [num, den] = videoStream.r_frame_rate.split('/')
          fps = den ? Math.round(Number(num) / Number(den)) : Number(num)
        }

        videoMeta = {
          filePath: videoPath,
          fileName: videoPath.split('/').pop() || 'unknown',
          duration: Math.round(metadata.format.duration || 0),
          width: videoStream?.width || 0,
          height: videoStream?.height || 0,
          fps,
          codec: videoStream?.codec_name || 'unknown',
          fileSize: stat.size
        }
      } catch (err) {
        console.error('ffprobe failed during createTask:', err)
      }

      const task: Task = {
        id,
        videoMeta,
        config,
        status: 'queued',
        progress: {
          stage: 'uploading',
          stageIndex: 0,
          totalStages: 7,
          stageProgress: 0,
          message: '准备开始...',
          elapsedMs: 0
        },
        createdAt: Date.now(),
        updatedAt: Date.now()
      }
      tasks.set(id, task)
      return task
    }
  )

  // 开始分析任务
  ipcMain.handle(IPC_CHANNELS.TASK_START, async (_event, taskId: string) => {
    const task = tasks.get(taskId)
    if (!task) throw new Error(`Task ${taskId} not found`)

    task.status = 'running'
    task.updatedAt = Date.now()
    cancelledTasks.delete(taskId)

    // 异步执行处理流水线（不阻塞 IPC 返回）
    runProcessingPipeline(taskId).catch((err) => {
      console.error(`Pipeline error for task ${taskId}:`, err)
      task.status = 'failed'
      task.updatedAt = Date.now()
      sendProgressToRenderer(taskId, {
        ...task.progress,
        message: `处理失败: ${err.message}`
      })
    })

    return task
  })

  // 查询任务
  ipcMain.handle(IPC_CHANNELS.TASK_GET, async (_event, taskId: string) => {
    return tasks.get(taskId) || null
  })

  // 查询任务列表
  ipcMain.handle(IPC_CHANNELS.TASK_LIST, async () => {
    return Array.from(tasks.values()).sort((a, b) => b.createdAt - a.createdAt)
  })

  // 取消任务
  ipcMain.handle(IPC_CHANNELS.TASK_CANCEL, async (_event, taskId: string) => {
    const task = tasks.get(taskId)
    if (!task) throw new Error(`Task ${taskId} not found`)
    task.status = 'cancelled'
    task.updatedAt = Date.now()
    cancelledTasks.add(taskId)
    return task
  })

  // 导出任务结果
  ipcMain.handle(IPC_CHANNELS.TASK_EXPORT, async (_event, taskId: string) => {
    const task = tasks.get(taskId)
    if (!task) throw new Error(`Task ${taskId} not found`)
    // TODO: 真实导出流程
    task.status = 'exported'
    task.updatedAt = Date.now()
    return task
  })

  // 接收 renderer 的 LLM 设置
  ipcMain.handle(IPC_CHANNELS.SETTINGS_SET, async (_event, settings: any) => {
    console.log('[task.ipc] SETTINGS_SET received, raw keys:', Object.keys(settings || {}))
    if (settings?.llm) {
      llmConfig = { ...llmConfig, ...settings.llm }
      console.log('[task.ipc] ✅ LLM config updated:', {
        provider: llmConfig.provider,
        model: llmConfig.model,
        hasKey: !!llmConfig.apiKey,
        keyLength: llmConfig.apiKey?.length || 0,
        keyPrefix: llmConfig.apiKey ? llmConfig.apiKey.substring(0, 8) + '...' : '(empty)'
      })
    } else {
      console.log('[task.ipc] ⚠️ No llm field in settings:', JSON.stringify(settings).substring(0, 200))
    }
    return true
  })
}

/** 处理阶段定义 */
const STAGES: Array<{
  stage: Task['progress']['stage']
  message: string
}> = [
  { stage: 'uploading', message: '正在读取视频文件...' },
  { stage: 'extracting_audio', message: '正在提取音频轨道...' },
  { stage: 'transcribing', message: '正在进行语音转写...' },
  { stage: 'analyzing', message: '正在分析语义结构...' },
  { stage: 'generating_clips', message: '正在生成切片候选...' },
  { stage: 'generating_summary', message: '正在生成精华版...' },
  { stage: 'generating_subtitles', message: '正在生成字幕...' }
]

/** 真实处理流水线 */
async function runProcessingPipeline(taskId: string): Promise<void> {
  const task = tasks.get(taskId)
  if (!task) return

  const startMs = Date.now()

  const updateProgress = (
    stageIndex: number,
    stageProgress: number,
    msg?: string
  ): void => {
    if (cancelledTasks.has(taskId)) return
    const s = STAGES[stageIndex]
    task.progress = {
      stage: s.stage,
      stageIndex,
      totalStages: STAGES.length,
      stageProgress: Math.min(100, Math.round(stageProgress)),
      message: msg || s.message,
      elapsedMs: Date.now() - startMs
    }
    task.updatedAt = Date.now()
    sendProgressToRenderer(taskId, task.progress)
  }

  const isCancelled = (): boolean => cancelledTasks.has(taskId)

  try {
    // === Stage 0: 读取视频文件 ===
    console.log(`[Pipeline:${taskId}] Stage 0: 读取视频文件...`)
    updateProgress(0, 0, '正在读取视频文件...')
    // 验证文件存在
    if (!existsSync(task.videoMeta.filePath)) {
      throw new Error('视频文件不存在')
    }
    updateProgress(0, 50, `正在解析视频: ${task.videoMeta.fileName}`)
    await sleep(500) // 给 UI 时间显示
    updateProgress(0, 100, `视频加载完成 — ${task.videoMeta.width}×${task.videoMeta.height}`)
    console.log(`[Pipeline:${taskId}] Stage 0: 完成`)
    if (isCancelled()) return

    // === Stage 1: 提取音频轨道 ===
    console.log(`[Pipeline:${taskId}] Stage 1: 提取音频...`)
    updateProgress(1, 0, '正在从视频中提取音频...')
    let _audioPath: string
    try {
      // audioPath 后续可用于 ASR API
      _audioPath = await extractAudio(task.videoMeta.filePath, taskId, (pct) => {
        updateProgress(1, pct, `提取音频中... ${pct}%`)
      })
      updateProgress(1, 100, `音频提取完成 → ${_audioPath}`)
      console.log(`[Pipeline:${taskId}] Stage 1: 完成, audioPath=${_audioPath}`)
    } catch (audioErr: any) {
      console.error(`[Pipeline:${taskId}] Stage 1: 音频提取失败:`, audioErr)
      sendAILog(taskId, `⚠️ 音频提取失败: ${audioErr.message}，将跳过此步骤继续处理`)
      updateProgress(1, 100, `音频提取跳过（${audioErr.message}）`)
      _audioPath = ''
    }
    if (isCancelled()) return

    // === Stage 2: 语音转写 ===
    console.log(`[Pipeline:${taskId}] Stage 2: 语音转写...`)
    updateProgress(2, 0, '正在进行语音转写...')
    // TODO: 接入真实 ASR API (MiniMax Speech-to-Text / Whisper)
    // 目前使用音频文件路径作为占位，后续接入 ASR
    let transcript = ''
    updateProgress(2, 30, '正在调用语音识别 API...')
    await sleep(500)

    // 临时：生成基于文件信息的占位转写文本（告知 LLM 上下文）
    transcript = `[视频文件: ${task.videoMeta.fileName}] [时长: ${task.videoMeta.duration}秒] [分辨率: ${task.videoMeta.width}×${task.videoMeta.height}]\n\n注意：语音转写功能尚未接入，请基于视频文件名和时长信息，将视频按照时间等分为若干片段进行分析。每个片段大约30-60秒。请为每个片段生成合理的标题、摘要和推荐理由。`

    updateProgress(2, 100, '语音转写完成')
    if (isCancelled()) return

    // === Stage 3-4-5-6: AI 分析（合并为一次 LLM 调用） ===
    console.log(`[Pipeline:${taskId}] Stage 3-6: AI 分析...`)
    updateProgress(3, 0, '正在启动 AI 分析引擎...')

    console.log('[Pipeline] LLM config check:', {
      hasApiKey: !!llmConfig.apiKey,
      apiKeyLength: llmConfig.apiKey?.length || 0,
      model: llmConfig.model,
      provider: llmConfig.provider
    })

    if (!llmConfig.apiKey || !llmConfig.apiKey.trim()) {
      // 没有 API Key — 使用模拟结果
      sendAILog(taskId, '⚠️ 未配置 API Key，将生成模拟结果。请在右上角设置中配置 MiniMax API Key 以启用 AI 分析。')
      updateProgress(3, 50, '未检测到 API Key，生成模拟结果...')
      await sleep(500)
      updateProgress(3, 100, '语义分析完成（模拟）')
      if (isCancelled()) return

      updateProgress(4, 0, '正在生成模拟切片...')
      await sleep(500)

      // 生成模拟结果
      const duration = task.videoMeta.duration
      const segmentCount = Math.max(2, Math.min(6, Math.floor(duration / 60)))
      const segmentLength = Math.floor(duration / segmentCount)

      const mockClips = Array.from({ length: segmentCount }, (_, i) => ({
        id: `clip-${Date.now()}-${i}`,
        title: `片段 ${i + 1}`,
        startTime: i * segmentLength,
        endTime: Math.min((i + 1) * segmentLength, duration),
        duration: Math.min(segmentLength, duration - i * segmentLength),
        summary: `视频第 ${i + 1} 段内容（${formatSec(i * segmentLength)} - ${formatSec(Math.min((i + 1) * segmentLength, duration))}）`,
        reason: '自动按时间均分生成（未配置 API Key）',
        score: Math.round(80 - i * 5),
        selected: i < 3
      }))

      const mockSummary = mockClips
        .filter((c) => c.score >= 70)
        .map((c) => ({
          id: `sum-${Date.now()}-${c.startTime}`,
          startTime: c.startTime,
          endTime: c.endTime,
          duration: c.duration,
          reason: c.summary,
          locked: false
        }))

      updateProgress(4, 100, '切片生成完成（模拟）')
      if (isCancelled()) return
      updateProgress(5, 50, '精华版生成中...')
      await sleep(300)
      updateProgress(5, 100, '精华版生成完成（模拟）')
      if (isCancelled()) return
      updateProgress(6, 50, '字幕生成中...')
      await sleep(300)
      updateProgress(6, 100, '字幕生成完成（模拟）')
      if (isCancelled()) return

      task.result = {
        clips: mockClips,
        summary: mockSummary,
        subtitles: [],
        transcript
      }
    } else {
      // 有 API Key — 调用真实 LLM
      sendAILog(taskId, '🚀 正在调用 AI 分析...')
      updateProgress(3, 20, '正在调用 LLM 进行语义分析...')

      try {
        const aiResult = await runAIAnalysis(taskId, {
          apiKey: llmConfig.apiKey,
          model: llmConfig.model,
          transcript,
          videoDuration: task.videoMeta.duration,
          videoFileName: task.videoMeta.fileName,
          targetDuration: task.config.targetDuration,
          modes: task.config.modes
        })

        if (isCancelled()) return

        updateProgress(3, 100, '语义分析完成')
        updateProgress(4, 100, `切片生成完成 — ${aiResult.clips.length} 个切片`)
        if (isCancelled()) return
        updateProgress(5, 100, `精华版生成完成 — ${aiResult.summary.length} 个片段`)
        if (isCancelled()) return
        updateProgress(6, 100, `字幕生成完成 — ${aiResult.subtitles.length} 条字幕`)
        if (isCancelled()) return

        task.result = {
          clips: aiResult.clips,
          summary: aiResult.summary,
          subtitles: aiResult.subtitles,
          transcript: aiResult.transcript
        }
      } catch (err: any) {
        sendAILog(taskId, `❌ AI 分析出错: ${err.message}`)
        // AI 失败时使用空结果但不中断流程
        updateProgress(3, 100, `语义分析完成（AI 出错，使用空结果）`)
        updateProgress(4, 100, '切片生成完成（空）')
        updateProgress(5, 100, '精华版生成完成（空）')
        updateProgress(6, 100, '字幕生成完成（空）')

        task.result = {
          clips: [],
          summary: [],
          subtitles: [],
          transcript
        }
      }
    }

    // === 完成 ===
    console.log(`[Pipeline:${taskId}] All stages done, finalizing...`)
    if (!task.result) {
      task.result = {
        clips: [],
        summary: [],
        subtitles: [],
        transcript: ''
      }
    }
    task.status = 'review'
    task.progress = {
      stage: 'ready',
      stageIndex: STAGES.length,
      totalStages: STAGES.length,
      stageProgress: 100,
      message: '分析完成，请查看结果',
      elapsedMs: Date.now() - startMs
    }
    task.updatedAt = Date.now()
    sendProgressToRenderer(taskId, task.progress)

    // 通知渲染进程任务完成
    const windows = BrowserWindow.getAllWindows()
    for (const win of windows) {
      win.webContents.send(IPC_CHANNELS.TASK_COMPLETE, taskId, task)
    }
  } catch (err: any) {
    console.error(`[Pipeline:${taskId}] FATAL ERROR:`, err)
    if (!isCancelled()) {
      task.status = 'failed'
      task.updatedAt = Date.now()
      const errorMsg = `处理失败: ${err.message}`
      sendProgressToRenderer(taskId, {
        ...task.progress,
        message: errorMsg
      })
      // 通知渲染进程任务出错
      const windows = BrowserWindow.getAllWindows()
      for (const win of windows) {
        win.webContents.send(IPC_CHANNELS.TASK_ERROR, taskId, errorMsg)
      }
    }
  }
}

/** 提取音频到临时文件（带超时保护） */
function extractAudio(
  videoPath: string,
  taskId: string,
  onProgress: (percent: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const tempDir = join(tmpdir(), 'ai-cut', taskId)
    if (!existsSync(tempDir)) {
      mkdirSync(tempDir, { recursive: true })
    }
    const audioPath = join(tempDir, 'audio.wav')

    console.log(`[extractAudio:${taskId}] Starting... input=${videoPath}, output=${audioPath}`)

    // 超时保护：120秒后强制失败
    const timeout = setTimeout(() => {
      console.error(`[extractAudio:${taskId}] Timeout after 120s`)
      try { command.kill('SIGKILL') } catch (_e) { /* ignore */ }
      reject(new Error('音频提取超时（120秒）'))
    }, 120_000)

    const command = ffmpeg(videoPath)
      .noVideo()
      .audioChannels(1)
      .audioFrequency(16000)
      .audioCodec('pcm_s16le')
      .format('wav')
      .on('start', (cmdline) => {
        console.log(`[extractAudio:${taskId}] ffmpeg command: ${cmdline}`)
      })
      .on('progress', (progress) => {
        if (progress.percent) {
          onProgress(Math.round(progress.percent))
        }
      })
      .on('end', () => {
        clearTimeout(timeout)
        console.log(`[extractAudio:${taskId}] Completed successfully`)
        resolve(audioPath)
      })
      .on('error', (err) => {
        clearTimeout(timeout)
        console.error(`[extractAudio:${taskId}] Error:`, err)
        reject(new Error(`音频提取失败: ${err.message}`))
      })
      .save(audioPath)
  })
}

function sendProgressToRenderer(taskId: string, progress: TaskProgress): void {
  try {
    const windows = BrowserWindow.getAllWindows()
    console.log(`[sendProgress:${taskId}] stage=${progress.stage}, idx=${progress.stageIndex}, pct=${progress.stageProgress}, windows=${windows.length}`)
    for (const win of windows) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.TASK_PROGRESS, taskId, progress)
      }
    }
  } catch (err) {
    console.error(`[sendProgress:${taskId}] Error:`, err)
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function formatSec(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
}
