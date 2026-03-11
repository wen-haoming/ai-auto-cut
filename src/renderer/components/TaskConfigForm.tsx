import { useTaskStore } from '../store/useTaskStore'
import { Slider, Switch } from 'antd'
import { Scissors, Clock, Languages, FileText, Zap } from 'lucide-react'
import type { ProcessMode } from '@shared/types/task'

const modeOptions: Array<{
  key: ProcessMode
  label: string
  desc: string
  icon: React.ReactNode
}> = [
  { key: 'clip', label: '自动切片', desc: '智能识别精彩片段', icon: <Scissors className="w-3 h-3" /> },
  { key: 'summary', label: '精华压缩', desc: '浓缩核心内容', icon: <Zap className="w-3 h-3" /> },
  { key: 'subtitle_cn', label: '中文字幕', desc: '自动生成字幕', icon: <FileText className="w-3 h-3" /> },
  { key: 'subtitle_bilingual', label: '双语字幕', desc: '中英对照字幕', icon: <Languages className="w-3 h-3" /> }
]

export function TaskConfigForm() {
  const { taskConfig, setTaskConfig } = useTaskStore()

  const toggleMode = (mode: ProcessMode) => {
    const modes = taskConfig.modes.includes(mode)
      ? taskConfig.modes.filter((m) => m !== mode)
      : [...taskConfig.modes, mode]
    setTaskConfig({ modes })
  }

  const targetMinutes = Math.round((taskConfig.targetDuration || 600) / 60)

  return (
    <div className="space-y-4">
      {/* 标题 */}
      <div>
        <h3 className="text-sm font-medium text-text-primary mb-0.5">任务配置</h3>
        <p className="text-2xs text-text-dim">选择处理模式</p>
      </div>

      {/* 处理模式 */}
      <div className="space-y-1.5">
        <label className="text-2xs font-medium text-text-muted uppercase tracking-wider">模式</label>
        {modeOptions.map((opt) => {
          const active = taskConfig.modes.includes(opt.key)
          return (
            <button
              key={opt.key}
              onClick={() => toggleMode(opt.key)}
              className={`
                w-full text-left p-2 rounded-sm border transition-colors duration-100 cursor-pointer
                ${active
                  ? 'border-brand-blue/40 bg-brand-blue/8'
                  : 'border-surface-700 bg-surface-800 hover:border-surface-600 hover:bg-surface-750'}
              `}
            >
              <div className="flex items-center gap-2">
                <div className={`${active ? 'text-brand-blue' : 'text-text-muted'}`}>
                  {opt.icon}
                </div>
                <div className="flex-1 min-w-0">
                  <span className={`text-xs ${active ? 'text-text-primary' : 'text-text-secondary'}`}>
                    {opt.label}
                  </span>
                  <p className="text-2xs text-text-dim">{opt.desc}</p>
                </div>
                <div className={`w-3 h-3 rounded-full border flex items-center justify-center shrink-0
                  ${active ? 'border-brand-blue bg-brand-blue' : 'border-surface-500'}
                `}>
                  {active && (
                    <svg className="w-2 h-2 text-white" fill="currentColor" viewBox="0 0 12 12">
                      <path d="M10 3L4.5 8.5 2 6" stroke="currentColor" strokeWidth="2" fill="none" />
                    </svg>
                  )}
                </div>
              </div>
            </button>
          )
        })}
      </div>

      {/* 目标时长 */}
      {taskConfig.modes.includes('summary') && (
        <div className="space-y-2 animate-fade-in">
          <div className="flex items-center justify-between">
            <label className="text-2xs text-text-muted flex items-center gap-1">
              <Clock className="w-3 h-3" />
              目标时长
            </label>
            <span className="text-xs font-medium text-brand-blue">{targetMinutes}min</span>
          </div>
          <Slider
            min={1}
            max={30}
            value={targetMinutes}
            onChange={(val) => setTaskConfig({ targetDuration: val * 60 })}
            tooltip={{ formatter: (val) => `${val}min` }}
            styles={{
              track: { background: '#4A90D9' },
              handle: { borderColor: '#4A90D9' }
            }}
          />
        </div>
      )}

      {/* 分隔线 */}
      <div className="border-t border-surface-700" />

      {/* 导出选项 */}
      <div className="space-y-2">
        <label className="text-2xs font-medium text-text-muted uppercase tracking-wider">输出</label>
        {[
          { key: 'video', label: '视频片段' },
          { key: 'srt', label: 'SRT 字幕' },
          { key: 'json', label: '文案脚本' }
        ].map(({ key, label }) => (
          <div key={key} className="flex items-center justify-between py-0.5">
            <span className="text-xs text-text-secondary">{label}</span>
            <Switch
              size="small"
              checked={taskConfig.exportFormats.includes(key as any)}
              onChange={(checked) => {
                const formats = checked
                  ? [...taskConfig.exportFormats, key as any]
                  : taskConfig.exportFormats.filter((f) => f !== key)
                setTaskConfig({ exportFormats: formats })
              }}
            />
          </div>
        ))}
      </div>
    </div>
  )
}
