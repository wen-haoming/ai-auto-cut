import { ipcMain, BrowserWindow, shell } from 'electron'
import { IPC_CHANNELS, type TaskConfig, type Task, type TaskProgress } from '@shared/types/task'
import type { LLMConfig } from '@shared/types/settings'
import { runAIAnalysis, sendAILog } from '../services/ai.service'
import ffmpeg from 'fluent-ffmpeg'
import { join } from 'path'
import { mkdirSync, existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { tmpdir, homedir } from 'os'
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
    // 延迟 500ms 启动，确保渲染进程已处理 startTask 的返回并准备好接收进度事件
    console.log(`[task.ipc] >>> Scheduling runProcessingPipeline for task ${taskId} (500ms delay)`)
    setTimeout(() => {
      console.log(`[task.ipc] >>> Starting runProcessingPipeline for task ${taskId}`)
      runProcessingPipeline(taskId).then(() => {
        console.log(`[task.ipc] <<< Pipeline completed for task ${taskId}`)
      }).catch((err) => {
        console.error(`[task.ipc] <<< Pipeline FATAL error for task ${taskId}:`, err)
        console.error(`[task.ipc] Error stack:`, err.stack || 'no stack')
        task.status = 'failed'
        task.updatedAt = Date.now()
        sendProgressToRenderer(taskId, {
          ...task.progress,
          message: `处理失败: ${err.message}`
        })
        // 也发送错误事件让 UI 显示
        const windows = BrowserWindow.getAllWindows()
        for (const win of windows) {
          if (!win.isDestroyed()) {
            win.webContents.send(IPC_CHANNELS.TASK_ERROR, taskId, `处理失败: ${err.message}`)
          }
        }
      })
    }, 500)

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

  // 导出任务结果（标记状态 + 在 Finder 中打开）
  ipcMain.handle(IPC_CHANNELS.TASK_EXPORT, async (_event, taskId: string) => {
    const task = tasks.get(taskId)
    if (!task) throw new Error(`Task ${taskId} not found`)
    task.status = 'exported'
    task.updatedAt = Date.now()
    // 自动在 Finder 中打开输出目录
    if (task.outputDir && existsSync(task.outputDir)) {
      shell.openPath(task.outputDir)
    }
    return task
  })

  // 手动导出视频切片（当自动导出未执行或需要重新导出时）
  ipcMain.handle(IPC_CHANNELS.TASK_EXPORT_CLIPS, async (_event, taskId: string) => {
    const task = tasks.get(taskId)
    if (!task) throw new Error(`Task ${taskId} not found`)
    if (!task.result) throw new Error('任务尚未完成分析')

    const outputDir = task.outputDir || join(homedir(), 'ai-cut-output', new Date().toISOString().split('T')[0], task.videoMeta.fileName.replace(/\.[^.]+$/, ''))
    if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true })

    const results: { type: string; title: string; filePath: string; success: boolean; error?: string }[] = []

    // 切割 clips
    if (task.result.clips.length > 0) {
      const clipsDir = join(outputDir, 'clips')
      if (!existsSync(clipsDir)) mkdirSync(clipsDir, { recursive: true })
      for (let i = 0; i < task.result.clips.length; i++) {
        const clip = task.result.clips[i]
        const safeTitle = clip.title.replace(/[/\\:*?"<>|]/g, '_').substring(0, 50)
        const clipFileName = `${String(i + 1).padStart(2, '0')}_${safeTitle}.mp4`
        const clipPath = join(clipsDir, clipFileName)
        try {
          await cutVideoSegment(task.videoMeta.filePath, clipPath, clip.startTime, clip.endTime)
          clip.filePath = clipPath
          results.push({ type: 'clip', title: clip.title, filePath: clipPath, success: true })
        } catch (err: any) {
          results.push({ type: 'clip', title: clip.title, filePath: clipPath, success: false, error: err.message })
        }
      }
    }

    // 切割 summary
    if (task.result.summary.length > 0) {
      const summaryDir = join(outputDir, 'summary')
      if (!existsSync(summaryDir)) mkdirSync(summaryDir, { recursive: true })
      for (let i = 0; i < task.result.summary.length; i++) {
        const seg = task.result.summary[i]
        const segFileName = `summary_${String(i + 1).padStart(2, '0')}.mp4`
        const segPath = join(summaryDir, segFileName)
        try {
          await cutVideoSegment(task.videoMeta.filePath, segPath, seg.startTime, seg.endTime)
          seg.filePath = segPath
          results.push({ type: 'summary', title: `精华版片段${i + 1}`, filePath: segPath, success: true })
        } catch (err: any) {
          results.push({ type: 'summary', title: `精华版片段${i + 1}`, filePath: segPath, success: false, error: err.message })
        }
      }
    }

    task.outputDir = outputDir
    task.status = 'exported'
    task.updatedAt = Date.now()

    return { outputDir, results, task }
  })

  // 裁切导出：对视频的指定时间段进行裁切并保存
  ipcMain.handle(IPC_CHANNELS.TASK_TRIM_EXPORT, async (_event, videoPath: string, startTime: number, endTime: number, outputFileName?: string) => {
    if (!videoPath || !existsSync(videoPath)) {
      throw new Error('视频文件不存在: ' + videoPath)
    }
    if (startTime >= endTime) {
      throw new Error('开始时间必须小于结束时间')
    }

    // 输出目录: ~/ai-cut-output/trimmed/
    const trimDir = join(homedir(), 'ai-cut-output', 'trimmed')
    if (!existsSync(trimDir)) mkdirSync(trimDir, { recursive: true })

    // 生成输出文件名
    const baseName = videoPath.split('/').pop()?.replace(/\.[^.]+$/, '') || 'video'
    const fmtSec = (s: number) => {
      const m = Math.floor(s / 60)
      const sec = Math.floor(s % 60)
      return `${m.toString().padStart(2, '0')}m${sec.toString().padStart(2, '0')}s`
    }
    const safeName = outputFileName
      ? outputFileName.replace(/[/\\:*?"<>|]/g, '_')
      : `${baseName}_${fmtSec(startTime)}-${fmtSec(endTime)}`
    const outputPath = join(trimDir, `${safeName}.mp4`)

    console.log(`[trimExport] Trimming ${videoPath} [${startTime}s - ${endTime}s] -> ${outputPath}`)

    await cutVideoSegment(videoPath, outputPath, startTime, endTime)

    // 打开输出文件夹
    shell.showItemInFolder(outputPath)

    return { outputPath, duration: endTime - startTime }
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

  // API 连接测试
  ipcMain.handle(IPC_CHANNELS.API_TEST, async (_event, apiKey: string, model: string) => {
    console.log('[task.ipc] API_TEST: testing connection...')
    try {
      const { net } = await import('electron')
      const response = await net.fetch('https://api.minimaxi.com/anthropic/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2024-06-01'
        },
        body: JSON.stringify({
          model: model || 'MiniMax-M2.5',
          max_tokens: 10,
          messages: [
            {
              role: 'user',
              content: 'Hi'
            }
          ]
        })
      })

      const data = await response.json() as any
      console.log('[task.ipc] API_TEST response status:', response.status, 'data:', JSON.stringify(data).substring(0, 200))

      if (response.ok) {
        return { success: true, message: 'API 连接正常，密钥有效 ✅' }
      } else {
        const errMsg = data?.error?.message || data?.message || response.statusText
        // 余额不足说明连接和密钥都没问题，只是账户需要充值
        if (response.status === 402 || errMsg?.includes('insufficient balance') || errMsg?.includes('1008')) {
          return { success: true, message: 'API 连接正常，密钥有效 ✅（但账户余额不足，请前往 MiniMax 平台充值）' }
        }
        // 401 / 403 说明密钥无效
        if (response.status === 401 || response.status === 403) {
          return { success: false, message: `API Key 无效: ${errMsg}` }
        }
        return { success: false, message: errMsg }
      }
    } catch (err: any) {
      console.error('[task.ipc] API_TEST error:', err)
      return { success: false, message: err.message || '网络连接失败' }
    }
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
    console.log(`[Pipeline:${taskId}] Stage 0: 读取视频文件... filePath=${task.videoMeta.filePath}`)
    updateProgress(0, 0, '正在读取视频文件...')
    // 验证文件存在
    const fileExists = existsSync(task.videoMeta.filePath)
    console.log(`[Pipeline:${taskId}] File exists: ${fileExists}`)
    if (!fileExists) {
      throw new Error(`视频文件不存在: ${task.videoMeta.filePath}`)
    }
    updateProgress(0, 50, `正在解析视频: ${task.videoMeta.fileName}`)
    await sleep(500) // 给 UI 时间显示
    updateProgress(0, 100, `视频加载完成 — ${task.videoMeta.width}×${task.videoMeta.height}`)
    console.log(`[Pipeline:${taskId}] Stage 0: 完成`)
    if (isCancelled()) return

    // === 检查转写缓存：如果该视频之前已转写过，直接复用结果 ===
    let transcript = ''
    let usedCache = false
    console.log(`[Pipeline:${taskId}] 正在查找转写缓存... fileName=${task.videoMeta.fileName}, duration=${task.videoMeta.duration}`)
    sendAILog(taskId, `🔍 正在检查是否有该视频的历史转写缓存...`)
    const cachedTranscript = findCachedTranscript(task.videoMeta.fileName, task.videoMeta.duration)
    console.log(`[Pipeline:${taskId}] 缓存查找结果: ${cachedTranscript ? '命中 ✅' : '未命中 ❌'}`)
    if (cachedTranscript) {
      console.log(`[Pipeline:${taskId}] 🎯 发现转写缓存: ${cachedTranscript.cacheDir}`)
      sendAILog(taskId, `🎯 发现该视频的历史转写结果，直接复用，跳过音频提取和语音转写！`)
      sendAILog(taskId, `📁 缓存位置: ${cachedTranscript.cacheDir}`)
      sendAILog(taskId, `📊 缓存信息: ${cachedTranscript.data.totalSegments} 个语音片段，${cachedTranscript.data.fullText.length} 个字符`)

      // Stage 1: 跳过音频提取
      updateProgress(1, 100, '音频提取跳过（使用缓存）')
      if (isCancelled()) return

      // Stage 2: 直接从缓存还原 transcript
      updateProgress(2, 0, '正在读取缓存的转写结果...')
      if (cachedTranscript.data.segments && cachedTranscript.data.segments.length > 0) {
        transcript = cachedTranscript.data.segments
          .map((s: any) => `[${formatSec(s.start)}-${formatSec(s.end)}] ${s.text}`)
          .join('\n')
      } else {
        transcript = cachedTranscript.data.fullText
      }
      usedCache = true

      // 设置 task 的产物路径
      task.transcriptPaths = {
        txt: join(cachedTranscript.cacheDir, 'transcript.txt'),
        json: join(cachedTranscript.cacheDir, 'transcript.json')
      }
      task.outputDir = cachedTranscript.cacheDir

      updateProgress(2, 100, `转写缓存加载完成 — ${transcript.length} 个字符`)
      sendAILog(taskId, `✅ 缓存加载完成，共 ${transcript.length} 个字符，节省了大量时间！`)
      if (isCancelled()) return
    }

    // === 无缓存时，执行完整的音频提取 + ASR 流程 ===
    if (!usedCache) {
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

    // === Stage 2: 语音转写（ASR） ===
    console.log(`[Pipeline:${taskId}] Stage 2: 语音转写...`)
    updateProgress(2, 0, '正在进行语音转写...')

    if (_audioPath) {
      // 有音频文件 → 调用 faster-whisper 本地 ASR（不需要 API Key）
      try {
        const { transcribeAudio } = await import('../services/asr.service')
        const asrResult = await transcribeAudio({
          audioPath: _audioPath,
          language: 'zh',
          model: 'base',  // 可选: tiny, base, small, medium, large-v3
          taskId,
          onProgress: (pct, msg) => {
            updateProgress(2, pct, msg || `语音转写中... ${pct}%`)
          }
        })

        if (asrResult.text && asrResult.text.trim().length > 0) {
          // ASR 成功，使用真实转写文本
          transcript = asrResult.text
          // 如果有分段信息，添加时间戳标记方便 AI 分析
          if (asrResult.segments && asrResult.segments.length > 0) {
            transcript = asrResult.segments
              .map(s => `[${formatSec(s.start)}-${formatSec(s.end)}] ${s.text}`)
              .join('\n')
          }
          console.log(`[Pipeline:${taskId}] Stage 2: ASR 成功，转写文本长度: ${transcript.length}`)
          sendAILog(taskId, `✅ 语音转写完成，共 ${transcript.length} 个字符`)

          // 保存转写产物文件 — 按日期/视频名分文件夹
          try {
            const { writeFileSync } = await import('fs')

            // 按时间划分文件夹: ~/ai-cut-output/YYYY-MM-DD/视频名/
            const now = new Date()
            const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
            const videoBaseName = task.videoMeta.fileName.replace(/\.[^.]+$/, '') // 去掉扩展名
            const outputBaseDir = join(homedir(), 'ai-cut-output', dateStr, videoBaseName)
            if (!existsSync(outputBaseDir)) mkdirSync(outputBaseDir, { recursive: true })

            // 保存纯文本版本（带时间线）
            const txtPath = join(outputBaseDir, 'transcript.txt')
            writeFileSync(txtPath, transcript, 'utf-8')

            // 保存 JSON 版本（结构化数据，含分段信息）
            const jsonPath = join(outputBaseDir, 'transcript.json')
            const transcriptData = {
              videoFile: task.videoMeta.fileName,
              videoDuration: task.videoMeta.duration,
              language: asrResult.language || 'zh',
              totalSegments: asrResult.segments?.length || 0,
              fullText: asrResult.text,
              segments: asrResult.segments || [],
              createdAt: now.toISOString()
            }
            writeFileSync(jsonPath, JSON.stringify(transcriptData, null, 2), 'utf-8')

            // 保存 SRT 字幕格式（方便直接导入剪辑软件）
            const srtPath = join(outputBaseDir, 'transcript.srt')
            if (asrResult.segments && asrResult.segments.length > 0) {
              const srtContent = asrResult.segments.map((seg, idx) => {
                const startSrt = formatSrtTime(seg.start)
                const endSrt = formatSrtTime(seg.end)
                return `${idx + 1}\n${startSrt} --> ${endSrt}\n${seg.text.trim()}\n`
              }).join('\n')
              writeFileSync(srtPath, srtContent, 'utf-8')
            }

            console.log(`[Pipeline:${taskId}] 转写产物已保存到: ${outputBaseDir}`)
            sendAILog(taskId, `📄 转写产物已保存到:\n  📁 ${outputBaseDir}\n  · transcript.txt（带时间线纯文本）\n  · transcript.json（结构化数据）\n  · transcript.srt（SRT 字幕）`)

            // 将路径记录到 task 上以便后续使用
            task.transcriptPaths = { txt: txtPath, json: jsonPath }
            task.outputDir = outputBaseDir
          } catch (saveErr: any) {
            console.warn(`[Pipeline:${taskId}] 保存转写产物失败:`, saveErr)
          }
        } else {
          // ASR 返回空文本，使用占位
          console.log(`[Pipeline:${taskId}] Stage 2: ASR 返回空文本，使用占位`)
          sendAILog(taskId, '⚠️ 语音识别未检测到语音内容，将使用备用方案')
          transcript = ''
        }
      } catch (asrErr: any) {
        // ASR 失败，记录错误并使用占位
        console.error(`[Pipeline:${taskId}] Stage 2: ASR 失败:`, asrErr)
        sendAILog(taskId, `⚠️ 语音转写失败: ${asrErr.message}，将使用备用方案`)
        transcript = ''
      }
    } else {
      console.log(`[Pipeline:${taskId}] Stage 2: 无音频文件，跳过 ASR`)
    }
    } // end if (!usedCache)

    // 如果 ASR 失败或未执行，生成占位文本
    if (!transcript) {
      const dur = task.videoMeta.duration
      transcript = [
        `[视频文件: ${task.videoMeta.fileName}]`,
        `[时长: ${dur}秒 (${Math.floor(dur / 60)}分${dur % 60}秒)]`,
        `[分辨率: ${task.videoMeta.width}×${task.videoMeta.height}]`,
        '',
        '注意：语音转写未成功，请基于视频文件名和总时长进行智能分段。',
        '要求：',
        '1. 不要简单等分！根据一般视频结构（开头、发展、高潮、结尾等），生成长短不一的片段',
        '2. 每个片段时长可以从30秒到5分钟不等',
        '3. 片段标题要有意义',
        '4. score 分数要有区分度',
      ].join('\n')
    }

    updateProgress(2, 100, '语音转写完成')
    if (isCancelled()) return

    // === Stage 3-4-5-6: AI 分析（合并为一次 LLM 调用） ===
    console.log(`[Pipeline:${taskId}] Stage 3-6: AI 分析...`)
    updateProgress(3, 0, '正在启动 AI 分析引擎...')

    console.log(`[Pipeline:${taskId}] LLM config check:`, {
      hasApiKey: !!llmConfig.apiKey,
      apiKeyLength: llmConfig.apiKey?.length || 0,
      apiKeyPrefix: llmConfig.apiKey ? llmConfig.apiKey.substring(0, 10) + '...' : '(empty)',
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
      // 有 API Key — 调用 Agent 多步分析
      sendAILog(taskId, '🚀 正在启动 AI Agent 分析...')
      updateProgress(3, 10, '正在启动 AI Agent...')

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

        // Agent 完成，更新各阶段进度
        updateProgress(3, 100, '语义分析完成 ✅')
        if (isCancelled()) return
        updateProgress(4, 100, `切片生成完成 — ${aiResult.clips.length} 个切片 ✅`)
        if (isCancelled()) return
        updateProgress(5, 100, `精华版完成 — ${aiResult.summary.length} 个片段 ✅`)
        if (isCancelled()) return
        updateProgress(6, 100, `字幕完成 — ${aiResult.subtitles.length} 条字幕 ✅`)
        if (isCancelled()) return

        task.result = {
          clips: aiResult.clips,
          summary: aiResult.summary,
          subtitles: aiResult.subtitles,
          transcript: aiResult.transcript
        }
      } catch (err: any) {
        sendAILog(taskId, `❌ AI Agent 分析出错: ${err.message}`)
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

    // === 自动切片导出视频文件 ===
    if (task.result.clips.length > 0 || task.result.summary.length > 0) {
      try {
        sendAILog(taskId, '🎬 正在导出视频切片...')
        const outputDir = task.outputDir || join(homedir(), 'ai-cut-output', new Date().toISOString().split('T')[0], task.videoMeta.fileName.replace(/\.[^.]+$/, ''))
        if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true })

        // 创建 clips 子目录
        const clipsDir = join(outputDir, 'clips')
        if (!existsSync(clipsDir)) mkdirSync(clipsDir, { recursive: true })

        // 切割每个 clip
        for (let i = 0; i < task.result.clips.length; i++) {
          if (isCancelled()) break
          const clip = task.result.clips[i]
          const safeTitle = clip.title.replace(/[/\\:*?"<>|]/g, '_').substring(0, 50)
          const clipFileName = `${String(i + 1).padStart(2, '0')}_${safeTitle}.mp4`
          const clipPath = join(clipsDir, clipFileName)
          try {
            await cutVideoSegment(task.videoMeta.filePath, clipPath, clip.startTime, clip.endTime)
            clip.filePath = clipPath
            sendAILog(taskId, `  ✅ 切片 ${i + 1}/${task.result.clips.length}: ${clip.title}`)
          } catch (cutErr: any) {
            console.error(`[Pipeline:${taskId}] 切片失败: ${clip.title}`, cutErr)
            sendAILog(taskId, `  ⚠️ 切片失败: ${clip.title} — ${cutErr.message}`)
          }
        }

        // 切割精华版片段
        if (task.result.summary.length > 0) {
          const summaryDir = join(outputDir, 'summary')
          if (!existsSync(summaryDir)) mkdirSync(summaryDir, { recursive: true })
          for (let i = 0; i < task.result.summary.length; i++) {
            if (isCancelled()) break
            const seg = task.result.summary[i]
            const segFileName = `summary_${String(i + 1).padStart(2, '0')}.mp4`
            const segPath = join(summaryDir, segFileName)
            try {
              await cutVideoSegment(task.videoMeta.filePath, segPath, seg.startTime, seg.endTime)
              seg.filePath = segPath
              sendAILog(taskId, `  ✅ 精华版片段 ${i + 1}/${task.result.summary.length}`)
            } catch (cutErr: any) {
              console.error(`[Pipeline:${taskId}] 精华版切片失败`, cutErr)
              sendAILog(taskId, `  ⚠️ 精华版片段 ${i + 1} 切割失败: ${cutErr.message}`)
            }
          }
        }

        task.outputDir = outputDir
        sendAILog(taskId, `📁 视频切片已保存到: ${outputDir}`)
      } catch (exportErr: any) {
        console.error(`[Pipeline:${taskId}] 导出切片失败:`, exportErr)
        sendAILog(taskId, `⚠️ 视频切片导出失败: ${exportErr.message}`)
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

/** 使用 ffmpeg 无损切割视频片段 */
function cutVideoSegment(
  inputPath: string,
  outputPath: string,
  startTime: number,
  endTime: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    const duration = endTime - startTime
    console.log(`[cutVideo] Cutting ${inputPath} -> ${outputPath} (${startTime}s - ${endTime}s, duration=${duration}s)`)

    // 超时保护：每秒视频允许 2 秒处理时间，最少 30 秒
    const timeoutMs = Math.max(30_000, duration * 2000)
    const timeout = setTimeout(() => {
      try { command.kill('SIGKILL') } catch (_e) { /* ignore */ }
      reject(new Error(`视频切割超时（${Math.round(timeoutMs / 1000)}秒）`))
    }, timeoutMs)

    const command = ffmpeg(inputPath)
      .setStartTime(startTime)
      .setDuration(duration)
      .outputOptions(['-c', 'copy', '-avoid_negative_ts', 'make_zero'])
      .on('start', (cmdline) => {
        console.log(`[cutVideo] ffmpeg command: ${cmdline}`)
      })
      .on('end', () => {
        clearTimeout(timeout)
        console.log(`[cutVideo] Completed: ${outputPath}`)
        resolve(outputPath)
      })
      .on('error', (err) => {
        clearTimeout(timeout)
        console.error(`[cutVideo] Error:`, err)
        reject(new Error(`视频切割失败: ${err.message}`))
      })
      .save(outputPath)
  })
}

function sendProgressToRenderer(taskId: string, progress: TaskProgress): void {
  try {
    const windows = BrowserWindow.getAllWindows()
    console.log(`[sendProgress:${taskId}] stage=${progress.stage}, idx=${progress.stageIndex}, pct=${progress.stageProgress}, windows=${windows.length}`)
    for (const win of windows) {
      const destroyed = win.isDestroyed()
      console.log(`[sendProgress:${taskId}] window id=${win.id}, destroyed=${destroyed}, url=${!destroyed ? win.webContents.getURL().substring(0, 80) : 'N/A'}`)
      if (!destroyed) {
        console.log(`[sendProgress:${taskId}] >>> Calling webContents.send('${IPC_CHANNELS.TASK_PROGRESS}', '${taskId}', {stage: '${progress.stage}', idx: ${progress.stageIndex}, pct: ${progress.stageProgress}})`)
        win.webContents.send(IPC_CHANNELS.TASK_PROGRESS, taskId, progress)
        console.log(`[sendProgress:${taskId}] >>> webContents.send completed`)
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

/** 格式化为 SRT 时间格式：HH:MM:SS,mmm */
function formatSrtTime(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  const ms = Math.round((seconds - Math.floor(seconds)) * 1000)
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')},${ms.toString().padStart(3, '0')}`
}

/**
 * 查找已缓存的转写结果
 * 在 ~/ai-cut-output/ 的所有日期目录中查找匹配的 transcript.json
 * 匹配条件：视频文件名相同 + 视频时长差异不超过 5 秒
 * 返回最新的缓存结果
 */
function findCachedTranscript(
  videoFileName: string,
  videoDuration: number
): { data: any; cacheDir: string } | null {
  try {
    const baseDir = join(homedir(), 'ai-cut-output')
    console.log(`[findCachedTranscript] 开始查找缓存: videoFileName=${videoFileName}, duration=${videoDuration}`)
    console.log(`[findCachedTranscript] 缓存根目录: ${baseDir}, exists=${existsSync(baseDir)}`)
    if (!existsSync(baseDir)) {
      console.log(`[findCachedTranscript] 缓存根目录不存在，跳过`)
      return null
    }

    const videoBaseName = videoFileName.replace(/\.[^.]+$/, '') // 去掉扩展名
    console.log(`[findCachedTranscript] 视频基础名: ${videoBaseName}`)

    // 遍历所有日期文件夹（降序，最新日期优先）
    const dateDirs = readdirSync(baseDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .sort((a, b) => b.name.localeCompare(a.name))
    console.log(`[findCachedTranscript] 发现 ${dateDirs.length} 个日期目录: ${dateDirs.map(d => d.name).join(', ')}`)

    for (const dateDir of dateDirs) {
      const videoDir = join(baseDir, dateDir.name, videoBaseName)
      const jsonPath = join(videoDir, 'transcript.json')
      console.log(`[findCachedTranscript] 检查: ${jsonPath}, exists=${existsSync(jsonPath)}`)

      if (!existsSync(jsonPath)) continue

      try {
        const raw = readFileSync(jsonPath, 'utf-8')
        const data = JSON.parse(raw)

        // 验证数据完整性
        if (!data.fullText || !data.segments || data.segments.length === 0) {
          console.log(`[findCachedTranscript] 跳过无效缓存: ${jsonPath} (无转写内容, fullText=${!!data.fullText}, segments=${data.segments?.length || 0})`)
          continue
        }

        // 验证视频文件名匹配（支持模糊匹配：去掉扩展名比较）
        if (data.videoFile) {
          const cachedBaseName = data.videoFile.replace(/\.[^.]+$/, '')
          if (cachedBaseName !== videoBaseName && data.videoFile !== videoFileName) {
            console.log(`[findCachedTranscript] 跳过不匹配的缓存: ${jsonPath} (文件名: ${data.videoFile} vs ${videoFileName})`)
            continue
          }
        }

        // 验证视频时长匹配（允许 5 秒误差，避免因 ffprobe 精度差异导致缓存失效）
        if (data.videoDuration && Math.abs(data.videoDuration - videoDuration) > 5) {
          console.log(`[findCachedTranscript] 跳过不匹配的缓存: ${jsonPath} (时长差异过大: ${data.videoDuration}s vs ${videoDuration}s, diff=${Math.abs(data.videoDuration - videoDuration)}s)`)
          continue
        }

        console.log(`[findCachedTranscript] ✅ 找到有效缓存: ${jsonPath} (segments=${data.segments.length}, chars=${data.fullText.length})`)
        return { data, cacheDir: videoDir }
      } catch (parseErr) {
        console.warn(`[findCachedTranscript] 解析缓存失败: ${jsonPath}`, parseErr)
        continue
      }
    }

    // 如果按目录名没找到，尝试扫描所有子目录中的 transcript.json 进行模糊匹配
    console.log(`[findCachedTranscript] 精确匹配未找到，尝试模糊扫描...`)
    for (const dateDir of dateDirs) {
      const datePath = join(baseDir, dateDir.name)
      try {
        const subDirs = readdirSync(datePath, { withFileTypes: true }).filter(d => d.isDirectory())
        for (const subDir of subDirs) {
          const jsonPath = join(datePath, subDir.name, 'transcript.json')
          if (!existsSync(jsonPath)) continue
          try {
            const raw = readFileSync(jsonPath, 'utf-8')
            const data = JSON.parse(raw)
            if (!data.fullText || !data.segments || data.segments.length === 0) continue
            // 用 videoFile 字段匹配
            if (data.videoFile === videoFileName) {
              console.log(`[findCachedTranscript] ✅ 模糊扫描找到缓存: ${jsonPath}`)
              return { data, cacheDir: join(datePath, subDir.name) }
            }
          } catch (_e) { continue }
        }
      } catch (_e) { continue }
    }

    console.log(`[findCachedTranscript] ❌ 未找到任何有效缓存`)
    return null
  } catch (err) {
    console.error('[findCachedTranscript] 查找缓存出错:', err)
    return null
  }
}
