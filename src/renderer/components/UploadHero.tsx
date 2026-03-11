import { useState, useCallback, useRef } from 'react'
import { Upload, Film } from 'lucide-react'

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
    <div className="w-full max-w-md">
      <div
        className={`
          panel-card flex flex-col items-center justify-center py-14 px-6 cursor-pointer transition-all duration-150
          ${isDragging
            ? 'border-brand-blue bg-brand-blue/5'
            : 'hover:border-surface-500 hover:bg-surface-800'}
        `}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={handleClick}
      >
        <div className={`
          w-10 h-10 rounded flex items-center justify-center mb-3 transition-colors duration-150
          ${isDragging ? 'bg-brand-blue/15 text-brand-blue' : 'bg-surface-700 text-text-muted'}
        `}>
          {isDragging ? <Upload className="w-5 h-5" /> : <Film className="w-5 h-5" />}
        </div>

        <p className="text-sm text-text-primary mb-0.5">
          {isDragging ? '松开导入' : '拖拽视频到此处'}
        </p>
        <p className="text-2xs text-text-muted mb-3">或点击选择文件</p>

        <div className="flex items-center gap-1.5">
          {['MP4', 'MKV', 'AVI', 'MOV', 'WebM'].map((fmt) => (
            <span key={fmt} className="text-2xs text-text-dim px-1 py-0.5 rounded-sm bg-surface-750">
              {fmt}
            </span>
          ))}
        </div>
      </div>

      <input ref={fileInputRef} type="file" accept="video/*" className="hidden" onChange={handleFileChange} />
    </div>
  )
}
