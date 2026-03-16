import { useState, useEffect } from 'react'
import { useTaskStore } from '../store/useTaskStore'
import { useProjectStore, UploadHero } from '../modules/filesystem'
import { TaskConfigForm } from '../components/TaskConfigForm'
import { SplitPane } from '../components/SplitPane'
import { formatDuration, formatFileSize } from '@shared/utils/timecode'
import { X, Film, Clock, Monitor, HardDrive, Play } from 'lucide-react'
import { message } from 'antd'

export function ImportPage() {
  const {
    videoPath,
    videoMeta,
    taskConfig,
    setVideoPath,
    setVideoMeta,
    setCurrentTask,
    setCurrentPage
  } = useTaskStore()
  const { addVideo, projectFiles, selectedNodeId } = useProjectStore()

  const [loading, setLoading] = useState(false)

  // 监听左侧选中视频节点变化，自动加载对应视频
  useEffect(() => {
    if (!selectedNodeId) return
    const selectedNode = projectFiles.find((f) => f.id === selectedNodeId)
    if (!selectedNode || selectedNode.type !== 'video' || !selectedNode.path) return
    // 如果已经是当前选中的视频，不重复加载
    if (videoPath === selectedNode.path) return
    handleVideoSelected(selectedNode.path)
  }, [selectedNodeId])

  const handleVideoSelected = async (path: string) => {
    setVideoPath(path)

    if (typeof window.electronAPI === 'undefined') {
      message.error('Electron API 不可用，请在 Electron 环境中运行')
      return
    }
    const meta = await window.electronAPI.getVideoMeta(path)
    setVideoMeta(meta)

    const alreadyExists = projectFiles.some((f) => f.path === path)
    if (!alreadyExists) {
      addVideo({
        id: `video-${Date.now()}`,
        name: meta.fileName,
        type: 'video',
        path,
        duration: meta.duration,
        children: [],
        createdAt: Date.now()
      })
    }
  }

  const handleClearVideo = () => {
    setVideoPath(null)
    setVideoMeta(null)
  }

  const handleStartAnalysis = async () => {
    if (!videoPath) {
      message.warning('请先选择视频文件')
      return
    }

    setLoading(true)

    if (typeof window.electronAPI === 'undefined') {
      message.error('Electron API 不可用，请在 Electron 环境中运行')
      setLoading(false)
      return
    }

    try {
      const task = await window.electronAPI.createTask(videoPath, taskConfig)
      setCurrentTask(task)
      setLoading(false)
      setCurrentPage('processing')
    } catch (err: any) {
      message.error(`创建任务失败: ${err.message}`)
      setLoading(false)
    }
  }

  return (
    <SplitPane
      direction="horizontal"
      defaultSize={256}
      minSize={200}
      maxSize={400}
      gutterSize={7}
      reversed
      className="h-full bg-surface-900"
      first={
        <div className="bg-surface-850 rounded-lg p-3 overflow-y-auto h-full">
          <TaskConfigForm />
        </div>
      }
      second={
        <div className="flex-1 flex flex-col items-center justify-center px-16 py-6 bg-surface-850 rounded-lg h-full">
          {!videoMeta ? (
            <UploadHero onVideoSelected={handleVideoSelected} />
          ) : (
            <div className="w-full max-w-md animate-fade-in">
              {/* 视频信息卡片 */}
              <div className="panel-card p-4 relative">
                <button
                  onClick={handleClearVideo}
                  className="absolute top-2 right-2 p-1 rounded-sm hover:bg-surface-600 text-text-muted hover:text-text-primary cursor-pointer bg-transparent border-none"
                >
                  <X className="w-3.5 h-3.5" />
                </button>

                {/* 缩略图 */}
                <div className="w-full h-36 rounded-sm bg-surface-900 mb-3 flex items-center justify-center overflow-hidden border border-surface-700">
                  <div className="flex flex-col items-center gap-1 text-text-muted">
                    <Film className="w-6 h-6 opacity-40" />
                    <span className="text-2xs">{videoMeta.fileName}</span>
                  </div>
                </div>

                {/* 属性 */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex items-center gap-2 p-2 rounded-sm bg-surface-800">
                    <Clock className="w-3.5 h-3.5 text-text-muted" />
                    <div>
                      <p className="text-2xs text-text-dim">时长</p>
                      <p className="text-xs text-text-primary">{formatDuration(videoMeta.duration)}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 p-2 rounded-sm bg-surface-800">
                    <Monitor className="w-3.5 h-3.5 text-text-muted" />
                    <div>
                      <p className="text-2xs text-text-dim">分辨率</p>
                      <p className="text-xs text-text-primary">{videoMeta.width}×{videoMeta.height}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 p-2 rounded-sm bg-surface-800">
                    <Film className="w-3.5 h-3.5 text-text-muted" />
                    <div>
                      <p className="text-2xs text-text-dim">编码</p>
                      <p className="text-xs text-text-primary">{videoMeta.codec.toUpperCase()} {videoMeta.fps}fps</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 p-2 rounded-sm bg-surface-800">
                    <HardDrive className="w-3.5 h-3.5 text-text-muted" />
                    <div>
                      <p className="text-2xs text-text-dim">大小</p>
                      <p className="text-xs text-text-primary">{formatFileSize(videoMeta.fileSize)}</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* 开始按钮 */}
              <button
                onClick={handleStartAnalysis}
                disabled={loading}
                className="btn-primary w-full mt-3 py-2 flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                {loading ? '创建任务...' : '开始分析'}
              </button>
            </div>
          )}
        </div>
      }
    />
  )
}
