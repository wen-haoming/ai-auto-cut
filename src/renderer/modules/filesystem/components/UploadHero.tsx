import { useState, useCallback, useRef } from 'react'
import { Plus, Upload } from 'lucide-react'

interface UploadHeroProps {
  onVideoSelected: (path: string) => void
}

export function UploadHero({ onVideoSelected }: UploadHeroProps) {
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
  }, [])

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setIsDragging(false)

      const files = e.dataTransfer.files
      if (files.length > 0) {
        const file = files[0]
        if (file.type.startsWith('video/') || /\.(mp4|mkv|avi|mov|flv|wmv|webm|ts|m4v)$/i.test(file.name)) {
          const filePath = (file as any).path || file.name
          onVideoSelected(filePath)
        }
      }
    },
    [onVideoSelected]
  )

  const handleClick = async () => {
    if (typeof window.electronAPI !== 'undefined') {
      const path = await window.electronAPI.selectVideo()
      if (path) onVideoSelected(path)
    } else {
      fileInputRef.current?.click()
    }
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) onVideoSelected(file.name)
  }

  return (
    <div className="w-full">
      <div
        className={`
          flex flex-col items-center justify-center py-12 px-8 cursor-pointer transition-all duration-200
          rounded-xl border-2 border-dashed
          ${isDragging
            ? 'border-brand-blue bg-brand-blue/6 shadow-[0_0_40px_rgba(41,204,255,0.1)]'
            : 'border-surface-600 hover:border-surface-500 bg-surface-800/40 hover:bg-surface-800/60'}
        `}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={handleClick}
      >
        {/* 图标 + 标题 — 参考剪映风格 */}
        <div className="flex items-center gap-2.5 mb-3">
          <div className={`
            w-7 h-7 rounded-full flex items-center justify-center transition-all duration-200
            ${isDragging ? 'bg-brand-blue text-white' : 'bg-brand-blue text-white'}
          `}>
            {isDragging ? <Upload className="w-3.5 h-3.5" /> : <Plus className="w-4 h-4" strokeWidth={2.5} />}
          </div>
          <span className="text-base font-medium text-text-primary">
            {isDragging ? '松开导入' : '导入'}
          </span>
        </div>

        {/* 描述文字 */}
        <p className="text-xs text-text-muted">
          视频、音频、图片，支持 <span className="text-brand-blue">拖拽导入</span>
        </p>
      </div>

      <input ref={fileInputRef} type="file" accept="video/*" className="hidden" onChange={handleFileChange} />
    </div>
  )
}
