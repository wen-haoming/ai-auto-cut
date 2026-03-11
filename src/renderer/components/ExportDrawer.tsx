import { useState } from 'react'
import { Drawer, Switch, Radio, Progress } from 'antd'
import { Download, FolderOpen, Film, Captions, FileText, Zap } from 'lucide-react'

interface ExportDrawerProps {
  open: boolean
  onClose: () => void
}

export function ExportDrawer({ open, onClose }: ExportDrawerProps) {
  const [exportVideo, setExportVideo] = useState(true)
  const [exportSrt, setExportSrt] = useState(true)
  const [exportScript, setExportScript] = useState(true)
  const [burnSubtitle, setBurnSubtitle] = useState(false)
  const [subtitleStyle, setSubtitleStyle] = useState<'cn' | 'bilingual'>('cn')
  const [exporting, setExporting] = useState(false)
  const [exportProgress, setExportProgress] = useState(0)

  const handleExport = () => {
    setExporting(true)
    setExportProgress(0)
    const timer = setInterval(() => {
      setExportProgress((prev) => {
        if (prev >= 100) { clearInterval(timer); setExporting(false); return 100 }
        return prev + Math.random() * 15
      })
    }, 500)
  }

  return (
    <Drawer
      title={
        <div className="flex items-center gap-1.5 text-sm">
          <Download className="w-3.5 h-3.5 text-brand-blue" />
          <span>导出</span>
        </div>
      }
      open={open}
      onClose={onClose}
      width={320}
      styles={{
        body: { padding: '12px 16px' },
        header: { borderBottom: '1px solid #2A2A2A', padding: '8px 16px' }
      }}
    >
      <div className="space-y-4">
        {/* 输出内容 */}
        <div className="space-y-2">
          <h4 className="text-xs font-medium text-text-primary">输出内容</h4>
          {[
            { icon: <Film className="w-3 h-3 text-brand-blue" />, label: '视频切片', checked: exportVideo, onChange: setExportVideo },
            { icon: <Zap className="w-3 h-3 text-brand-purple" />, label: '精华版', checked: true, onChange: () => {} },
            { icon: <Captions className="w-3 h-3 text-brand-blue" />, label: 'SRT 字幕', checked: exportSrt, onChange: setExportSrt },
            { icon: <FileText className="w-3 h-3 text-functional-warning" />, label: '文案脚本', checked: exportScript, onChange: setExportScript }
          ].map(({ icon, label, checked, onChange }) => (
            <div key={label} className="flex items-center justify-between py-1 px-2 rounded-sm bg-surface-850">
              <div className="flex items-center gap-1.5">
                {icon}
                <span className="text-xs">{label}</span>
              </div>
              <Switch size="small" checked={checked} onChange={onChange} />
            </div>
          ))}
        </div>

        {/* 字幕选项 */}
        <div className="space-y-2">
          <h4 className="text-xs font-medium text-text-primary">字幕设置</h4>
          <div className="flex items-center justify-between py-1 px-2 rounded-sm bg-surface-850">
            <span className="text-xs">烧录字幕</span>
            <Switch size="small" checked={burnSubtitle} onChange={setBurnSubtitle} />
          </div>
          {burnSubtitle && (
            <Radio.Group value={subtitleStyle} onChange={(e) => setSubtitleStyle(e.target.value)} className="ml-2" size="small">
              <Radio value="cn">中文</Radio>
              <Radio value="bilingual">双语</Radio>
            </Radio.Group>
          )}
        </div>

        {/* 输出目录 */}
        <div className="space-y-1.5">
          <h4 className="text-xs font-medium text-text-primary">输出目录</h4>
          <button className="w-full flex items-center gap-1.5 py-1.5 px-2 rounded-sm bg-surface-850 text-xs text-text-secondary hover:bg-surface-750 cursor-pointer transition-colors border border-surface-700">
            <FolderOpen className="w-3 h-3" />
            <span className="flex-1 text-left truncate">~/Desktop/AI-Cut-Output</span>
            <span className="text-2xs text-brand-blue">更改</span>
          </button>
        </div>

        {/* 进度 */}
        {exporting && (
          <div className="space-y-1">
            <Progress percent={Math.round(exportProgress)} strokeColor="#4A90D9" trailColor="#2A2A2A" size="small" />
            <p className="text-2xs text-text-muted text-center">导出中 {Math.round(exportProgress)}%</p>
          </div>
        )}

        {/* 导出按钮 */}
        <button
          onClick={handleExport}
          disabled={exporting}
          className="btn-primary w-full py-2 flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <Download className="w-3.5 h-3.5" />
          {exporting ? '导出中...' : '开始导出'}
        </button>
      </div>
    </Drawer>
  )
}
