import { useTaskStore } from '../store/useTaskStore'
import { Slider, Switch } from 'antd'
import { Scissors, Clock, Languages, FileText, Zap, SlidersHorizontal } from 'lucide-react'
import type { ProcessMode, ClipGranularity } from '@shared/types/task'

const modeOptions: Array<{
  key: ProcessMode
  label: string
  desc: string
  icon: React.ReactNode
}> = [
  { key: 'clip', label: '自动切片', desc: '智能识别精彩片段', icon: <Scissors className="w-4 h-4" /> },
  { key: 'summary', label: '精华压缩', desc: '浓缩核心内容', icon: <Zap className="w-4 h-4" /> },
  { key: 'subtitle_cn', label: '中文字幕', desc: '自动生成字幕', icon: <FileText className="w-4 h-4" /> },
  { key: 'subtitle_bilingual', label: '双语字幕', desc: '中英对照字幕', icon: <Languages className="w-4 h-4" /> }
]

const granularityOptions: Array<{
  key: ClipGranularity
  label: string
  desc: string
}> = [
  { key: 'coarse', label: '粗', desc: '大段主题，切片较少' },
  { key: 'medium', label: '中', desc: '按话题切分（默认）' },
  { key: 'fine', label: '细', desc: '小段话题，切片更多' }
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

      {/* 处理模式 - Card 选项卡 */}
      <div className="space-y-2">
        <label className="text-2xs font-medium text-text-muted uppercase tracking-wider">模式</label>
        <div className="flex flex-col gap-1.5">
          {modeOptions.map((opt) => {
            const active = taskConfig.modes.includes(opt.key)
            return (
              <button
                key={opt.key}
                onClick={() => toggleMode(opt.key)}
                className={`
                  relative flex items-center gap-2.5 px-3 py-2.5 rounded-lg transition-all duration-200 cursor-pointer
                  ${active
                    ? 'bg-brand-blue/10 shadow-[0_0_16px_rgba(41,204,255,0.08)]'
                    : 'bg-surface-800/40 hover:bg-surface-750/60'}
                `}
              >
                {/* 左侧选中指示条 */}
                {active && (
                  <div className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 rounded-r-full bg-brand-blue" />
                )}
                <div className={`w-5 h-5 flex items-center justify-center shrink-0 ${active ? 'text-brand-blue' : 'text-text-muted'} transition-colors`}>
                  {opt.icon}
                </div>
                <div className="text-left min-w-0">
                  <span className={`text-xs font-medium block ${active ? 'text-text-primary' : 'text-text-secondary'}`}>
                    {opt.label}
                  </span>
                  <p className={`text-2xs ${active ? 'text-text-muted' : 'text-text-dim'}`}>{opt.desc}</p>
                </div>
                {/* 右侧选中勾 */}
                {active && (
                  <div className="ml-auto shrink-0 w-4 h-4 rounded-full bg-brand-blue/20 flex items-center justify-center">
                    <svg className="w-2.5 h-2.5 text-brand-blue" fill="none" viewBox="0 0 12 12">
                      <path d="M10 3L4.5 8.5 2 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </div>
                )}
              </button>
            )
          })}
        </div>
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
              track: { background: '#29CCFF' },
              handle: { borderColor: '#29CCFF' }
            }}
          />
        </div>
      )}

      {/* 切片粒度 */}
      {taskConfig.modes.includes('clip') && (
        <div className="space-y-2 animate-fade-in">
          <label className="text-2xs text-text-muted flex items-center gap-1">
            <SlidersHorizontal className="w-3 h-3" />
            切片粒度
          </label>
          <div className="flex gap-1.5">
            {granularityOptions.map((opt) => {
              const active = (taskConfig.clipGranularity || 'medium') === opt.key
              return (
                <button
                  key={opt.key}
                  onClick={() => setTaskConfig({ clipGranularity: opt.key })}
                  className={`
                    flex-1 px-2 py-2 rounded-lg text-center transition-all duration-200 cursor-pointer
                    ${active
                      ? 'bg-brand-blue/15 border border-brand-blue/40'
                      : 'bg-surface-800/40 border border-transparent hover:bg-surface-750/60'}
                  `}
                >
                  <span className={`text-xs font-medium block ${active ? 'text-brand-blue' : 'text-text-secondary'}`}>
                    {opt.label}
                  </span>
                  <p className={`text-2xs mt-0.5 ${active ? 'text-text-muted' : 'text-text-dim'}`}>{opt.desc}</p>
                </button>
              )
            })}
          </div>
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
