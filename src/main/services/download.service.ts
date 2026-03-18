import { spawn, execSync } from 'child_process'
import { existsSync, mkdirSync, readdirSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'

/**
 * 视频下载服务
 *
 * 使用 yt-dlp 下载 B 站 / YouTube 视频
 * 安装: pip3 install yt-dlp 或 brew install yt-dlp
 */

export interface DownloadResult {
  success: boolean
  filePath: string
  fileName: string
  title: string
  error?: string
}

/** IPC 通道 */
export const DOWNLOAD_CHANNELS = {
  START: 'download:start',
  PROGRESS: 'download:progress',
  COMPLETE: 'download:complete',
  ERROR: 'download:error',
  GET_INFO: 'download:get-info',
} as const

/**
 * 判断是否为支持的视频链接（B 站 / YouTube）
 */
export function isSupportedVideoUrl(url: string): boolean {
  if (!url || typeof url !== 'string') return false
  const t = url.trim()
  return (
    /bilibili\.com\/video\//i.test(t) ||
    /b23\.tv\//i.test(t) ||
    /youtube\.com\/watch/i.test(t) ||
    /youtu\.be\//i.test(t) ||
    /youtube\.com\/shorts\//i.test(t)
  )
}

/** 查找 yt-dlp */
function findYtDlp(): string | null {
  try {
    const p = execSync('which yt-dlp', { timeout: 5000 }).toString().trim()
    if (p && existsSync(p)) return p
  } catch { /* ignore */ }
  const candidates = [
    '/opt/homebrew/bin/yt-dlp',
    '/usr/local/bin/yt-dlp',
    join(homedir(), '.local', 'bin', 'yt-dlp'),
  ]
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return null
}

/** 获取视频标题（不下载） */
export async function getVideoInfo(url: string): Promise<{ title: string; duration: number }> {
  const ytdlp = findYtDlp()
  if (!ytdlp) throw new Error('yt-dlp 未安装。请执行: brew install yt-dlp')

  return new Promise((resolve, reject) => {
    const args = ['--no-download', '--print', '%(title)s\n%(duration)s', '--no-warnings', url.trim()]

    // B 站 / YouTube 都需要浏览器 cookie 进行身份验证
    if (/bilibili\.com|b23\.tv|youtube\.com|youtu\.be/i.test(url)) {
      args.unshift('--cookies-from-browser', 'chrome')
    }

    const proc = spawn(ytdlp, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    proc.stdout.on('data', (d: Buffer) => { stdout += d.toString() })
    proc.stderr.on('data', (d: Buffer) => { stderr += d.toString() })

    const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error('获取视频信息超时')) }, 30000)

    proc.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) { reject(new Error(stderr.trim() || `exit ${code}`)); return }
      const lines = stdout.trim().split('\n')
      resolve({ title: lines[0] || '未知', duration: parseFloat(lines[1]) || 0 })
    })
    proc.on('error', (err) => { clearTimeout(timer); reject(err) })
  })
}

/**
 * 下载视频
 * @param url       视频链接
 * @param onProgress 进度回调 (0-100, 消息)
 * @returns 下载结果
 */
export async function downloadVideo(
  url: string,
  onProgress?: (pct: number, msg: string) => void
): Promise<DownloadResult> {
  const ytdlp = findYtDlp()
  if (!ytdlp) throw new Error('yt-dlp 未安装。请执行: brew install yt-dlp')

  const downloadDir = join(homedir(), 'ai-cut-downloads')
  if (!existsSync(downloadDir)) mkdirSync(downloadDir, { recursive: true })

  onProgress?.(0, '正在获取视频信息...')

  // 记录下载前的文件列表，用于对比找到新文件
  const beforeFiles = new Set(existsSync(downloadDir) ? readdirSync(downloadDir) : [])

  const outputTemplate = join(downloadDir, '%(title)s.%(ext)s')

  return new Promise<DownloadResult>((resolve, reject) => {
    const args = [
      '-f', 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best',
      '--merge-output-format', 'mp4',
      '-o', outputTemplate,
      '--no-playlist',
      '--newline',
      '--no-warnings',
      '--progress-template', 'download:[%(progress._percent_str)s] %(progress._speed_str)s ETA %(progress._eta_str)s',
      url.trim()
    ]

    // B 站 / YouTube 都需要浏览器 cookie 进行身份验证
    if (/bilibili\.com|b23\.tv|youtube\.com|youtu\.be/i.test(url)) {
      args.unshift('--cookies-from-browser', 'chrome')
    }

    const proc = spawn(ytdlp, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env }
    })

    let stderr = ''
    let title = ''

    proc.stdout.on('data', (data: Buffer) => {
      const text = data.toString()

      // 解析 [download] 开头的进度行
      for (const line of text.split('\n')) {
        const trimmed = line.trim()

        // 解析进度
        const pctMatch = trimmed.match(/\[?\s*([\d.]+)%/)
        if (pctMatch) {
          const pct = Math.min(95, parseFloat(pctMatch[1]))
          onProgress?.(pct, `下载中... ${pct.toFixed(1)}%`)
        }

        // 解析标题：[download] Downloading video X 或 [info] title
        const titleMatch = trimmed.match(/\[download\]\s+Destination:\s+(.+)/)
        if (titleMatch) {
          const fn = titleMatch[1].split('/').pop() || ''
          title = fn.replace(/\.\w+$/, '')
        }
      }
    })

    proc.stderr.on('data', (data: Buffer) => {
      const text = data.toString()
      stderr += text

      // yt-dlp 可能在 stderr 输出进度
      for (const line of text.split('\n')) {
        const pctMatch = line.match(/([\d.]+)%/)
        if (pctMatch) {
          const pct = Math.min(95, parseFloat(pctMatch[1]))
          onProgress?.(pct, `下载中... ${pct.toFixed(1)}%`)
        }
      }
    })

    const timer = setTimeout(() => {
      proc.kill('SIGKILL')
      reject(new Error('下载超时（10分钟）'))
    }, 10 * 60 * 1000)

    proc.on('close', (code) => {
      clearTimeout(timer)

      if (code !== 0) {
        reject(new Error(`下载失败: ${stderr.trim().split('\n').pop() || `exit ${code}`}`))
        return
      }

      // 查找新下载的文件（对比 before/after）
      try {
        const afterFiles = readdirSync(downloadDir)
        const newFiles = afterFiles.filter(
          (f) => !beforeFiles.has(f) && f.endsWith('.mp4')
        )

        let filePath = ''
        let fileName = ''

        if (newFiles.length > 0) {
          // 找到新文件
          fileName = newFiles[0]
          filePath = join(downloadDir, fileName)
        } else {
          // 可能文件名已存在（重复下载），找最新修改的 mp4
          const mp4Files = afterFiles
            .filter((f) => f.endsWith('.mp4'))
            .map((f) => ({
              name: f,
              path: join(downloadDir, f),
              mtime: require('fs').statSync(join(downloadDir, f)).mtimeMs
            }))
            .sort((a, b) => b.mtime - a.mtime)

          if (mp4Files.length > 0) {
            fileName = mp4Files[0].name
            filePath = mp4Files[0].path
          }
        }

        if (!filePath || !existsSync(filePath)) {
          reject(new Error('下载完成但未找到视频文件'))
          return
        }

        onProgress?.(100, '下载完成')

        resolve({
          success: true,
          filePath,
          fileName,
          title: title || fileName.replace(/\.mp4$/, '')
        })
      } catch (err: any) {
        reject(new Error(`查找下载文件失败: ${err.message}`))
      }
    })

    proc.on('error', (err) => {
      clearTimeout(timer)
      reject(new Error(`无法启动 yt-dlp: ${err.message}`))
    })
  })
}
