import { ipcMain, dialog, shell, BrowserWindow } from 'electron'
import { IPC_CHANNELS } from '@shared/types/task'
import ffmpeg from 'fluent-ffmpeg'
import { downloadVideo, getVideoInfo, isSupportedVideoUrl } from '../services/download.service'

export function registerFileIPC(): void {
  // 选择视频文件
  ipcMain.handle(IPC_CHANNELS.FILE_SELECT_VIDEO, async () => {
    const result = await dialog.showOpenDialog({
      title: '选择视频文件',
      filters: [
        {
          name: '视频文件',
          extensions: ['mp4', 'mkv', 'avi', 'mov', 'flv', 'wmv', 'webm', 'ts', 'm4v']
        }
      ],
      properties: ['openFile']
    })

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    return result.filePaths[0]
  })

  // 选择输出目录
  ipcMain.handle(IPC_CHANNELS.FILE_SELECT_OUTPUT_DIR, async () => {
    const result = await dialog.showOpenDialog({
      title: '选择输出目录',
      properties: ['openDirectory', 'createDirectory']
    })

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    return result.filePaths[0]
  })

  // 获取视频元数据 — 使用 ffprobe
  ipcMain.handle(IPC_CHANNELS.FILE_GET_VIDEO_META, async (_event, filePath: string) => {
    const fileName = filePath.split('/').pop() || 'unknown'
    const fs = await import('fs')
    const stat = fs.statSync(filePath)

    try {
      const metadata = await new Promise<ffmpeg.FfprobeData>((resolve, reject) => {
        ffmpeg.ffprobe(filePath, (err, data) => {
          if (err) reject(err)
          else resolve(data)
        })
      })

      const videoStream = metadata.streams.find((s) => s.codec_type === 'video')
      const duration = metadata.format.duration || 0

      let fps = 0
      if (videoStream?.r_frame_rate) {
        const [num, den] = videoStream.r_frame_rate.split('/')
        fps = den ? Math.round(Number(num) / Number(den)) : Number(num)
      }

      return {
        filePath,
        fileName,
        duration: Math.round(duration),
        width: videoStream?.width || 0,
        height: videoStream?.height || 0,
        fps,
        codec: videoStream?.codec_name || 'unknown',
        fileSize: stat.size,
        thumbnailPath: undefined
      }
    } catch (err) {
      console.error('ffprobe error:', err)
      // fallback: 至少返回文件大小
      return {
        filePath,
        fileName,
        duration: 0,
        width: 0,
        height: 0,
        fps: 0,
        codec: 'unknown',
        fileSize: stat.size,
        thumbnailPath: undefined
      }
    }
  })

  // 用默认程序打开文件
  ipcMain.handle(IPC_CHANNELS.FILE_OPEN, async (_event, filePath: string) => {
    try {
      const fs = await import('fs')
      if (!filePath || !fs.existsSync(filePath)) {
        return { success: false, error: '文件不存在: ' + filePath }
      }
      await shell.openPath(filePath)
      return { success: true }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // 在 Finder/资源管理器 中显示文件
  ipcMain.handle(IPC_CHANNELS.FILE_SHOW_IN_FOLDER, async (_event, filePath: string) => {
    try {
      const fs = await import('fs')
      const path = await import('path')

      if (filePath && fs.existsSync(filePath)) {
        // 文件存在，直接在 Finder 中显示
        shell.showItemInFolder(filePath)
        return { success: true }
      }

      // 文件不存在，尝试打开父目录
      if (filePath) {
        const parentDir = path.dirname(filePath)
        if (fs.existsSync(parentDir)) {
          shell.openPath(parentDir)
          return { success: true, fallback: 'parent_dir' }
        }
        // 再尝试上一级目录（如 clips/ 的上级 outputDir）
        const grandParentDir = path.dirname(parentDir)
        if (fs.existsSync(grandParentDir)) {
          shell.openPath(grandParentDir)
          return { success: true, fallback: 'grandparent_dir' }
        }
      }

      return { success: false, error: '文件或目录不存在: ' + filePath }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // 读取文本文件内容
  ipcMain.handle(IPC_CHANNELS.FILE_READ_TEXT, async (_event, filePath: string) => {
    try {
      const fs = await import('fs')
      const content = fs.readFileSync(filePath, 'utf-8')
      return { success: true, content }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // 删除文件或文件夹（移到废纸篓）
  ipcMain.handle(IPC_CHANNELS.FILE_DELETE, async (_event, targetPath: string, useTrash: boolean = true) => {
    try {
      const fs = await import('fs')
      if (!fs.existsSync(targetPath)) {
        return { success: true, message: '文件不存在，无需删除' }
      }

      if (useTrash) {
        // 移到废纸篓（更安全）
        await shell.trashItem(targetPath)
      } else {
        // 直接删除
        const stat = fs.statSync(targetPath)
        if (stat.isDirectory()) {
          fs.rmSync(targetPath, { recursive: true, force: true })
        } else {
          fs.unlinkSync(targetPath)
        }
      }

      return { success: true }
    } catch (err: any) {
      console.error('[FILE_DELETE] Error:', err)
      return { success: false, error: err.message }
    }
  })

  // 扫描输出目录，返回磁盘上已有的历史文件夹结构
  ipcMain.handle(IPC_CHANNELS.FILE_SCAN_OUTPUT, async () => {
    const { homedir } = await import('os')
    const { join } = await import('path')
    const fs = await import('fs')

    const baseDir = join(homedir(), 'ai-cut-output')
    if (!fs.existsSync(baseDir)) return []

    const results: {
      videoName: string
      dateStr: string
      folderPath: string
      clips: { name: string; path: string }[]
      summaries: { name: string; path: string }[]
      transcriptPath?: string
    }[] = []

    try {
      // 遍历日期文件夹: ~/ai-cut-output/{date}/
      const dateDirs = fs.readdirSync(baseDir, { withFileTypes: true })
        .filter((d: any) => d.isDirectory())
        .sort((a: any, b: any) => b.name.localeCompare(a.name)) // 最新日期在前

      for (const dateDir of dateDirs) {
        const datePath = join(baseDir, dateDir.name)
        // 遍历视频文件夹: ~/ai-cut-output/{date}/{videoName}/
        const videoDirs = fs.readdirSync(datePath, { withFileTypes: true })
          .filter((d: any) => d.isDirectory())

        for (const videoDir of videoDirs) {
          const videoPath = join(datePath, videoDir.name)
          const clips: { name: string; path: string }[] = []
          const summaries: { name: string; path: string }[] = []
          let transcriptPath: string | undefined

          // 扫描 clips 子目录
          const clipsDir = join(videoPath, 'clips')
          if (fs.existsSync(clipsDir)) {
            const clipFiles = fs.readdirSync(clipsDir)
              .filter((f: string) => f.endsWith('.mp4'))
              .sort()
            for (const f of clipFiles) {
              clips.push({ name: f, path: join(clipsDir, f) })
            }
          }

          // 扫描 summary 子目录
          const summaryDir = join(videoPath, 'summary')
          if (fs.existsSync(summaryDir)) {
            const sumFiles = fs.readdirSync(summaryDir)
              .filter((f: string) => f.endsWith('.mp4'))
              .sort()
            for (const f of sumFiles) {
              summaries.push({ name: f, path: join(summaryDir, f) })
            }
          }

          // 查找转写文本
          const txtPath = join(videoPath, 'transcript.txt')
          if (fs.existsSync(txtPath)) {
            transcriptPath = txtPath
          }

          if (clips.length > 0 || summaries.length > 0) {
            results.push({
              videoName: videoDir.name,
              dateStr: dateDir.name,
              folderPath: videoPath,
              clips,
              summaries,
              transcriptPath
            })
          }
        }
      }
    } catch (err) {
      console.error('[scanOutputDir] Error scanning output directory:', err)
    }

    return results
  })

  // ========== 视频下载（yt-dlp） ==========

  // 获取视频信息（标题、时长）
  ipcMain.handle(IPC_CHANNELS.DOWNLOAD_GET_INFO, async (_event, url: string) => {
    if (!isSupportedVideoUrl(url)) {
      return { success: false, error: '不支持的链接，请输入 B 站或 YouTube 视频链接' }
    }
    try {
      const info = await getVideoInfo(url)
      return { success: true, ...info }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // 开始下载视频
  ipcMain.handle(IPC_CHANNELS.DOWNLOAD_START, async (_event, url: string) => {
    if (!isSupportedVideoUrl(url)) {
      return { success: false, error: '不支持的链接' }
    }

    const win = BrowserWindow.getAllWindows()[0]

    try {
      const result = await downloadVideo(url, (pct, msg) => {
        // 通过 IPC 发送进度给渲染进程
        if (win && !win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.DOWNLOAD_PROGRESS, pct, msg)
        }
      })

      // 下载成功，通知渲染进程
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.DOWNLOAD_COMPLETE, result)
      }
      return result
    } catch (err: any) {
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.DOWNLOAD_ERROR, err.message)
      }
      return { success: false, error: err.message }
    }
  })
}
