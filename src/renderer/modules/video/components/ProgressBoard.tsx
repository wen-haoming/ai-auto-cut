import { Progress } from 'antd'
import type { TaskProgress, ProcessingStage } from '@shared/types/task'
import {
  Upload,
  Music,
  FileText,
  Brain,
  Scissors,
  Zap,
  Languages,
  CheckCircle2
} from 'lucide-react'

interface ProgressBoardProps {
  progress: TaskProgress
}

const stageConfig: Array<{
  stage: ProcessingStage
  label: string
  icon: React.ReactNode
}> = [
  { stage: 'uploading', label: '读取视频', icon: <Upload className="w-3 h-3" /> },
  { stage: 'extracting_audio', label: '提取音频', icon: <Music className="w-3 h-3" /> },
  { stage: 'transcribing', label: '语音转写', icon: <FileText className="w-3 h-3" /> },
  { stage: 'analyzing', label: '语义分析', icon: <Brain className="w-3 h-3" /> },
  { stage: 'generating_clips', label: '生成切片', icon: <Scissors className="w-3 h-3" /> },
  { stage: 'generating_summary', label: '精华压缩', icon: <Zap className="w-3 h-3" /> },
  { stage: 'generating_subtitles', label: '字幕生成', icon: <Languages className="w-3 h-3" /> }
]

export function ProgressBoard({ progress }: ProgressBoardProps) {
  const { stageIndex, stageProgress, message } = progress

  const overallProgress = Math.round(
    ((stageIndex + stageProgress / 100) / stageConfig.length) * 100
  )

  return (
    <div className="space-y-3">
      {/* 总进度 */}
      <div className="panel-card p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-text-primary">进度</span>
          <span className="text-xs font-medium text-brand-blue">{overallProgress}%</span>
        </div>
        <Progress
          percent={overallProgress}
          showInfo={false}
          strokeColor="#29CCFF"
          trailColor="var(--color-surface-700)"
          size={['100%', 4]}
        />
        <p className="text-2xs text-text-muted mt-1.5">{message}</p>
      </div>

      {/* 阶段列表 */}
      <div className="panel-card p-3">
        <h4 className="text-xs font-medium text-text-primary mb-2">处理阶段</h4>
        <div className="space-y-0.5">
          {stageConfig.map((cfg, idx) => {
            const isCompleted = idx < stageIndex
            const isCurrent = idx === stageIndex
            const isPending = idx > stageIndex

            return (
              <div
                key={cfg.stage}
                className={`
                  flex items-center gap-2 px-2 py-1.5 rounded-sm transition-colors duration-150
                  ${isCurrent ? 'bg-brand-blue/8' : ''}
                  ${isCompleted ? 'opacity-60' : ''}
                `}
              >
                <div className={`
                  w-5 h-5 rounded-sm flex items-center justify-center shrink-0
                  ${isCompleted ? 'text-functional-success' : ''}
                  ${isCurrent ? 'text-brand-blue' : ''}
                  ${isPending ? 'text-text-dim' : ''}
                `}>
                  {isCompleted ? <CheckCircle2 className="w-3 h-3" /> : cfg.icon}
                </div>

                <span className={`text-xs flex-1
                  ${isCurrent ? 'text-text-primary' : isCompleted ? 'text-text-muted' : 'text-text-dim'}
                `}>
                  {cfg.label}
                </span>

                <div className="shrink-0 w-10 text-right">
                  {isCompleted && <span className="text-2xs text-functional-success">完成</span>}
                  {isCurrent && <span className="text-2xs text-brand-blue">{stageProgress}%</span>}
                  {isPending && <span className="text-2xs text-text-dim">—</span>}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
