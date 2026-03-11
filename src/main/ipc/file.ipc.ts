import { ipcMain, dialog } from 'electron'
import { IPC_CHANNELS } from '@shared/types/task'
import ffmpeg from 'fluent-ffmpeg'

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
}
