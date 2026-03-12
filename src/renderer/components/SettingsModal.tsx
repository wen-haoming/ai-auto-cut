import { useSettingsStore } from '../store/useSettingsStore'
import { Modal, Input, Select, Button, Space, message, Tooltip } from 'antd'
import {
  Key,
  Brain,
  FolderOutput,
  RotateCcw,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  TestTube2,
  Sun,
  Moon,
  Monitor,
  Palette
} from 'lucide-react'
import { useState } from 'react'
import { MINIMAX_MODELS, MINIMAX_BASE_URL } from '@shared/types/settings'
import type { ThemeMode } from '@shared/types/settings'

export function SettingsModal() {
  const { settings, isOpen, closeSettings, setLLMConfig, setOutputDir, setTheme, saveSettings, resetSettings } =
    useSettingsStore()
  const [showApiKey, setShowApiKey] = useState(false)
  const [testStatus, setTestStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle')
  const [testMessage, setTestMessage] = useState('')

  const handleSave = () => {
    if (!settings.llm.apiKey.trim()) {
      message.warning('请先填写 API Key')
      return
    }
    saveSettings()
    // 同步到主进程
    if (typeof window.electronAPI !== 'undefined' && window.electronAPI.syncSettings) {
      window.electronAPI.syncSettings(settings)
    }
    message.success('设置已保存')
    closeSettings()
  }

  const handleReset = () => {
    resetSettings()
    message.info('已恢复默认')
  }

  const handleSelectOutputDir = async () => {
    if (typeof window.electronAPI !== 'undefined') {
      const dir = await window.electronAPI.selectOutputDir()
      if (dir) setOutputDir(dir)
    }
  }

  const handleTestConnection = async () => {
    if (!settings.llm.apiKey.trim()) {
      message.warning('请先填写 API Key')
      return
    }

    setTestStatus('loading')
    setTestMessage('正在测试 API 连接...')

    try {
      if (typeof window.electronAPI === 'undefined' || !window.electronAPI.testApiConnection) {
        throw new Error('当前环境不支持 API 测试')
      }

      const result = await window.electronAPI.testApiConnection(settings.llm.apiKey, settings.llm.model)

      if (result.success) {
        setTestStatus('success')
        setTestMessage('✅ API 连接测试成功')
        message.success('API 连接正常')
      } else {
        setTestStatus('error')
        setTestMessage(`❌ API 连接失败: ${result.message}`)
        message.error(`API 连接失败: ${result.message}`)
      }
    } catch (error: any) {
      setTestStatus('error')
      setTestMessage(`❌ 连接错误: ${error.message || '网络连接失败'}`)
      message.error(`连接错误: ${error.message || '网络连接失败'}`)
    }
  }

  return (
    <Modal
      open={isOpen}
      onCancel={closeSettings}
      title={null}
      footer={null}
      width={420}
      centered
      destroyOnClose
      styles={{
        content: {
          background: 'var(--color-panel-card-bg)',
          border: '1px solid var(--color-panel-card-border)',
          borderRadius: 6,
          padding: 0
        },
        mask: {
          background: 'rgba(0, 0, 0, 0.5)',
          backdropFilter: 'blur(2px)'
        }
      }}
    >
      <div className="p-4">
        {/* 标题 */}
        <div className="flex items-center gap-2 mb-4">
          <div className="w-7 h-7 rounded bg-brand-blue/15 flex items-center justify-center">
            <Key className="w-3.5 h-3.5 text-brand-blue" />
          </div>
          <div>
            <h2 className="text-sm font-medium text-text-primary">设置</h2>
            <p className="text-2xs text-text-dim">配置 AI 模型和导出</p>
          </div>
        </div>

        <div className="space-y-4">
          {/* AI 模型 */}
          <div>
            <div className="flex items-center gap-1 mb-2">
              <Brain className="w-3 h-3 text-brand-blue" />
              <span className="text-xs font-medium text-text-primary">AI 模型</span>
            </div>

            <div className="space-y-3">
              {/* 提供商 */}
              <div className="flex items-center gap-2 p-2 rounded-sm bg-surface-850 border border-surface-700">
                <Brain className="w-3.5 h-3.5 text-brand-purple" />
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-text-primary">MiniMax Coding Plan</p>
                  <p className="text-2xs text-text-dim">{MINIMAX_BASE_URL}</p>
                </div>
                <a
                  href="https://platform.minimaxi.com/user-center/payment/coding-plan"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-text-dim hover:text-brand-blue"
                >
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {/* API Key */}
              <div>
                <label className="text-2xs text-text-muted mb-1 block">API Key</label>
                <Input
                  value={settings.llm.apiKey}
                  onChange={(e) => {
                    setLLMConfig({ apiKey: e.target.value })
                    // 重置测试状态当API Key改变时
                    if (testStatus !== 'idle') {
                      setTestStatus('idle')
                      setTestMessage('')
                    }
                  }}
                  type={showApiKey ? 'text' : 'password'}
                  placeholder="输入 API Key"
                  prefix={<Key className="w-3 h-3 text-text-dim" />}
                  suffix={
                    <button
                      onClick={() => setShowApiKey(!showApiKey)}
                      className="text-text-dim hover:text-text-secondary cursor-pointer bg-transparent border-none p-0"
                    >
                      {showApiKey ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    </button>
                  }
                />
                <p className="text-2xs text-text-dim mt-1">
                  前往{' '}
                  <a href="https://platform.minimaxi.com/user-center/basic-information/interface-key" target="_blank" rel="noopener noreferrer" className="text-brand-blue hover:underline">
                    MiniMax 接口密钥
                  </a>
                  {' '}获取
                </p>
                
                {/* 测试按钮 */}
                <div className="mt-2">
                  <Button
                    onClick={handleTestConnection}
                    loading={testStatus === 'loading'}
                    icon={<TestTube2 className="w-3 h-3" />}
                    size="small"
                    type={testStatus === 'success' ? 'primary' : testStatus === 'error' ? 'dashed' : 'default'}
                    className="w-full"
                  >
                    {testStatus === 'loading' ? '测试中...' : '测试 API 连接'}
                  </Button>
                  
                  {/* 测试结果显示 */}
                  {testMessage && (
                    <div className={`mt-2 p-2 rounded-sm text-2xs ${
                      testStatus === 'success' 
                        ? 'bg-functional-success/8 border border-functional-success/15 text-functional-success'
                        : testStatus === 'error'
                        ? 'bg-functional-error/8 border border-functional-error/15 text-functional-error'
                        : 'bg-surface-850 border border-surface-700 text-text-dim'
                    }`}>
                      {testMessage}
                    </div>
                  )}
                </div>
              </div>

              {/* 模型 */}
              <div>
                <label className="text-2xs text-text-muted mb-1 block">模型</label>
                <Select
                  value={settings.llm.model}
                  onChange={(val) => setLLMConfig({ model: val })}
                  className="w-full"
                  options={MINIMAX_MODELS.map((m) => ({
                    value: m.value,
                    label: (
                      <div className="flex items-center justify-between w-full">
                        <span>{m.label}</span>
                        <span className="text-2xs text-text-dim">{m.desc}</span>
                      </div>
                    )
                  }))}
                />
              </div>

              {/* 状态 */}
              {settings.llm.apiKey ? (
                <div className="flex items-center gap-1.5 p-2 rounded-sm bg-functional-success/8 border border-functional-success/15">
                  <CheckCircle2 className="w-3 h-3 text-functional-success shrink-0" />
                  <span className="text-2xs text-functional-success">Key 已配置 · {settings.llm.model}</span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 p-2 rounded-sm bg-functional-warning/8 border border-functional-warning/15">
                  <AlertCircle className="w-3 h-3 text-functional-warning shrink-0" />
                  <span className="text-2xs text-functional-warning">请配置 API Key</span>
                </div>
              )}
            </div>
          </div>

          <div className="border-t border-surface-700" />

          {/* 主题切换 */}
          <div>
            <div className="flex items-center gap-1 mb-2">
              <Palette className="w-3 h-3 text-brand-blue" />
              <span className="text-xs font-medium text-text-primary">外观主题</span>
            </div>
            <div className="flex gap-2">
              {([{ key: 'dark', icon: <Moon className="w-3.5 h-3.5" />, label: '深色' },
                { key: 'light', icon: <Sun className="w-3.5 h-3.5" />, label: '浅色' },
                { key: 'system', icon: <Monitor className="w-3.5 h-3.5" />, label: '跟随系统' }
              ] as { key: ThemeMode; icon: React.ReactNode; label: string }[]).map((item) => (
                <button
                  key={item.key}
                  onClick={() => setTheme(item.key)}
                  className={`
                    flex-1 flex items-center justify-center gap-1.5 h-8 rounded-sm border text-xs cursor-pointer transition-colors
                    ${settings.theme === item.key
                      ? 'bg-brand-blue/15 border-brand-blue/40 text-brand-blue'
                      : 'bg-surface-850 border-surface-700 text-text-secondary hover:border-surface-600 hover:text-text-primary'
                    }
                  `}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-surface-700" />

          {/* 导出 */}
          <div>
            <div className="flex items-center gap-1 mb-2">
              <FolderOutput className="w-3 h-3 text-brand-blue" />
              <span className="text-xs font-medium text-text-primary">导出设置</span>
            </div>
            <div>
              <label className="text-2xs text-text-muted mb-1 block">默认导出目录</label>
              <div className="flex gap-1.5">
                <Input value={settings.outputDir} onChange={(e) => setOutputDir(e.target.value)} placeholder="选择目录..." readOnly className="flex-1" />
                <Button onClick={handleSelectOutputDir} size="small">浏览</Button>
              </div>
            </div>
          </div>
        </div>

        {/* 底部 */}
        <div className="flex items-center justify-between mt-4 pt-3 border-t border-surface-700">
          <button
            onClick={handleReset}
            className="flex items-center gap-1 text-2xs text-text-dim hover:text-functional-warning cursor-pointer bg-transparent border-none"
          >
            <RotateCcw className="w-3 h-3" />
            重置
          </button>
          <Space size={4}>
            <Button size="small" onClick={closeSettings}>取消</Button>
            <Button type="primary" size="small" onClick={handleSave}>保存</Button>
          </Space>
        </div>
      </div>
    </Modal>
  )
}
