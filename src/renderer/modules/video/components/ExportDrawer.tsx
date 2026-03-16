import { useState } from 'react'
import { Drawer, Switch, Radio, Progress, message } from 'antd'
import { Download, FolderOpen, Film, Captions, FileText, Zap, CheckCircle } from 'lucide-react'
import { useTaskStore } from '../../../store/useTaskStore'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electronAPI = (window as any).electronAPI as any

interface ExportDrawerProps {
  open: boolean
  onClose: () => void
}

export function ExportDrawer({ open, onClose }: ExportDrawerProps) {
  const { currentTask } = useTaskStore()
  const [exportVideo, setExportVideo] = useState(true)
  const [exportSrt, setExportSrt] = useState(true)
  const [exportScript, setExportScript] = useState(true)
  const [burnSubtitle, setBurnSubtitle] = useState(false)
  const [subtitleStyle, setSubtitleStyle] = useState<'cn' | 'bilingual'>('cn')
  const [exporting, setExporting] = useState(false)
  const [exportProgress, setExportProgress] = useState(0)
  const [exportDone, setExportDone] = useState(false)
  const [outputDir, setOutputDir] = useState('')

  const handleExport = async () => {
    if (!currentTask?.id) {
      message.warning('没有可导出的任务')
      return
    }

    // 如果已经导出过且文件存在，直接打开目录
    if (currentTask.outputDir && exportDone) {
      if (electronAPI?.showInFolder) {
        electronAPI.showInFolder(currentTask.outputDir)
      }
      return
    }

    setExporting(true)
    setExportProgress(10)
    setExportDone(false)

    try {
      if (!electronAPI?.exportClips) {
        throw new Error('导出 API 不可用')
      }

      setExportProgress(30)
      const result = await electronAPI.exportClips(currentTask.id)
      setExportProgress(100)
      setExportDone(true)
      setOutputDir(result.outputDir || '')

      const successCount = result.results?.filter((r: any) => r.success).length || 0
      const failCount = result.results?.filter((r: any) => !r.success).length || 0

      if (failCount > 0) {
        message.warning(`导出完成：${successCount} 个成功，${failCount} 个失败`)
      } else {
        message.success(`导出完成！共 ${successCount} 个文件`)
      }
    } catch (err: any) {
      message.error(`导出失败: ${err.message}`)
      setExportProgress(0)
    } finally {
      setExporting(false)
    }
  }

  const handleOpenFolder = async () => {
    const dir = outputDir || currentTask?.outputDir
    if (dir && electronAPI?.showInFolder) {
      await electronAPI.showInFolder(dir)
    } else {
      message.info('输出目录不可用')
    }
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
        header: { borderBottom: '1px solid var(--color-divider)', padding: '8px 16px' }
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
            <div key={label} className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-850/60">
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
          <button
            onClick={handleOpenFolder}
            className="w-full flex items-center gap-1.5 py-1.5 px-2 rounded-sm bg-surface-850 text-xs text-text-secondary hover:bg-surface-750 cursor-pointer transition-colors border border-surface-700"
          >
            <FolderOpen className="w-3 h-3" />
            <span className="flex-1 text-left truncate">
              {outputDir || currentTask?.outputDir || '~/ai-cut-output/'}
            </span>
            <span className="text-2xs text-brand-blue">打开</span>
          </button>
        </div>

        {/* 进度 */}
        {(exporting || exportDone) && (
          <div className="space-y-1">
            <Progress
              percent={Math.round(exportProgress)}
              strokeColor={exportDone ? '#34C759' : '#29CCFF'}
              trailColor="var(--color-surface-700)"
              size="small"
            />
            <p className="text-2xs text-text-muted text-center">
              {exportDone ? '导出完成' : `导出中 ${Math.round(exportProgress)}%`}
            </p>
          </div>
        )}

        {/* 导出按钮 */}
        <button
          onClick={exportDone ? handleOpenFolder : handleExport}
          disabled={exporting}
          className="btn-primary w-full py-2 flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          {exportDone ? (
            <>
              <FolderOpen className="w-3.5 h-3.5" />
              在 Finder 中打开
            </>
          ) : (
            <>
              <Download className="w-3.5 h-3.5" />
              {exporting ? '导出中...' : '开始导出'}
            </>
          )}
        </button>
      </div>
    </Drawer>
  )
}
