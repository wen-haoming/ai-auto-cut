import { useSettingsStore } from '../store/useSettingsStore'
import { Modal, Input, Select, Button, Space, message, Tooltip, Progress } from 'antd'
import { Key, Brain, FolderOutput, RotateCcw, Eye, EyeOff, CheckCircle2, AlertCircle, ExternalLink, TestTube2, Mic, Download, Check, Loader2 } from 'lucide-react'
import { useState, useEffect, useCallback } from 'react'
import { MINIMAX_MODELS, MINIMAX_BASE_URL } from '@shared/types/settings'

/** 语音识别模型信息 (sherpa-onnx) */
interface WhisperModelInfo {
  id: string
  name: string
  size: string
  desc: string
  installed: boolean
  filePath?: string
  fileSize?: number
  downloadUrl: string
}

export function SettingsModal() {
  const { settings, isOpen, closeSettings, setLLMConfig, setOutputDir, saveSettings, resetSettings } = useSettingsStore()
  const [showApiKey, setShowApiKey] = useState(false)
  const [testStatus, setTestStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle')
  const [testMessage, setTestMessage] = useState('')

  // 语音识别模型管理状态 (sherpa-onnx)
  const [whisperModels, setWhisperModels] = useState<WhisperModelInfo[]>([])
  const [downloadingModel, setDownloadingModel] = useState<string | null>(null)
  const [downloadProgress, setDownloadProgress] = useState(0)
  const [downloadMsg, setDownloadMsg] = useState('')

  // 加载语音识别模型列表
  const loadWhisperModels = useCallback(async () => {
    if (typeof window.electronAPI !== 'undefined' && window.electronAPI.whisperModelList) {
      try {
        const models = await window.electronAPI.whisperModelList()
        setWhisperModels(models)
      } catch (err) {
        console.warn('获取语音识别模型列表失败:', err)
      }
    }
  }, [])

  useEffect(() => {
    if (isOpen) {
      loadWhisperModels()
    }
  }, [isOpen, loadWhisperModels])

  // 监听下载进度
  useEffect(() => {
    if (typeof window.electronAPI === 'undefined' || !window.electronAPI.onWhisperModelDownloadProgress) return
    const cleanup = window.electronAPI.onWhisperModelDownloadProgress((modelId, pct, msg) => {
      if (modelId === downloadingModel) {
        setDownloadProgress(pct)
        setDownloadMsg(msg)
      }
    })
    return cleanup
  }, [downloadingModel])

  // 下载模型
  const handleDownloadModel = async (modelId: string) => {
    if (downloadingModel) {
      message.warning('正在下载其他模型，请等待完成')
      return
    }
    if (typeof window.electronAPI === 'undefined' || !window.electronAPI.whisperModelDownload) return

    setDownloadingModel(modelId)
    setDownloadProgress(0)
    setDownloadMsg('准备下载...')

    try {
      const result = await window.electronAPI.whisperModelDownload(modelId)
      if (result.success) {
        message.success(`模型 ${modelId} 下载完成！`)
        await loadWhisperModels()
      } else {
        message.error(`下载失败: ${result.message}`)
      }
    } catch (err: any) {
      message.error(`下载出错: ${err.message}`)
    } finally {
      setDownloadingModel(null)
      setDownloadProgress(0)
      setDownloadMsg('')
    }
  }

  const handleSave = () => {
    if (!settings.llm.apiKey.trim()) { message.warning('请先填写 API Key'); return }
    saveSettings()
    if (typeof window.electronAPI !== 'undefined' && window.electronAPI.syncSettings) {
      window.electronAPI.syncSettings(settings)
    }
    message.success('设置已保存')
    closeSettings()
  }

  const handleReset = () => { resetSettings(); message.info('已恢复默认') }

  const handleSelectOutputDir = async () => {
    if (typeof window.electronAPI !== 'undefined') {
      const dir = await window.electronAPI.selectOutputDir()
      if (dir) setOutputDir(dir)
    }
  }

  const handleTestConnection = async () => {
    if (!settings.llm.apiKey.trim()) { message.warning('请先填写 API Key'); return }
    setTestStatus('loading'); setTestMessage('正在测试 API 连接...')
    try {
      if (typeof window.electronAPI === 'undefined' || !window.electronAPI.testApiConnection) throw new Error('当前环境不支持 API 测试')
      const result = await window.electronAPI.testApiConnection(settings.llm.apiKey, settings.llm.model)
      if (result.success) { setTestStatus('success'); setTestMessage('API 连接测试成功'); message.success('API 连接正常') }
      else { setTestStatus('error'); setTestMessage(`API 连接失败: ${result.message}`); message.error(`API 连接失败: ${result.message}`) }
    } catch (error: any) {
      setTestStatus('error'); setTestMessage(`连接错误: ${error.message || '网络连接失败'}`); message.error(`连接错误: ${error.message || '网络连接失败'}`)
    }
  }

  return (
    <Modal open={isOpen} onCancel={closeSettings} title={null} footer={null} width={460} centered destroyOnClose
      styles={{
        content: { background: 'var(--color-panel-card-bg)', border: '1px solid var(--color-panel-card-border)', borderRadius: 8, padding: 0, backdropFilter: 'blur(20px)' },
        mask: { background: 'rgba(5, 5, 15, 0.60)', backdropFilter: 'blur(4px)' },
        body: { maxHeight: '80vh', overflowY: 'auto' }
      }}
    >
      <div className="p-4">
        <div className="flex items-center gap-2 mb-4">
          <div className="w-7 h-7 rounded bg-brand-blue/15 flex items-center justify-center"><Key className="w-3.5 h-3.5 text-brand-blue" /></div>
          <div><h2 className="text-sm font-medium text-text-primary">设置</h2><p className="text-2xs text-text-dim">配置 AI 模型和导出</p></div>
        </div>
        <div className="space-y-4">
          <div>
            <div className="flex items-center gap-1 mb-2"><Brain className="w-3 h-3 text-brand-blue" /><span className="text-xs font-medium text-text-primary">AI 模型</span></div>
            <div className="space-y-3">
              <div className="flex items-center gap-2 p-2 rounded-sm bg-surface-850 border border-surface-700">
                <Brain className="w-3.5 h-3.5 text-brand-purple" />
                <div className="flex-1 min-w-0"><p className="text-xs text-text-primary">MiniMax Coding Plan</p><p className="text-2xs text-text-dim">{MINIMAX_BASE_URL}</p></div>
                <a href="https://platform.minimaxi.com/user-center/payment/coding-plan" target="_blank" rel="noopener noreferrer" className="text-text-dim hover:text-brand-blue"><ExternalLink className="w-3 h-3" /></a>
              </div>
              <div>
                <label className="text-2xs text-text-muted mb-1 block">API Key</label>
                <Input value={settings.llm.apiKey}
                  onChange={(e) => { setLLMConfig({ apiKey: e.target.value }); if (testStatus !== 'idle') { setTestStatus('idle'); setTestMessage('') } }}
                  type={showApiKey ? 'text' : 'password'} placeholder="输入 API Key"
                  prefix={<Key className="w-3 h-3 text-text-dim" />}
                  suffix={<button onClick={() => setShowApiKey(!showApiKey)} className="text-text-dim hover:text-text-secondary cursor-pointer bg-transparent border-none p-0">{showApiKey ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}</button>}
                />
                <p className="text-2xs text-text-dim mt-1">前往 <a href="https://platform.minimaxi.com/user-center/basic-information/interface-key" target="_blank" rel="noopener noreferrer" className="text-brand-blue hover:underline">MiniMax 接口密钥</a> 获取</p>
                <div className="mt-2">
                  <Button onClick={handleTestConnection} loading={testStatus === 'loading'} icon={<TestTube2 className="w-3 h-3" />} size="small" type={testStatus === 'success' ? 'primary' : testStatus === 'error' ? 'dashed' : 'default'} className="w-full">
                    {testStatus === 'loading' ? '测试中...' : '测试 API 连接'}
                  </Button>
                  {testMessage && (
                    <div className={`mt-2 p-2 rounded-sm text-2xs ${testStatus === 'success' ? 'bg-functional-success/8 border border-functional-success/15 text-functional-success' : testStatus === 'error' ? 'bg-functional-error/8 border border-functional-error/15 text-functional-error' : 'bg-surface-850 border border-surface-700 text-text-dim'}`}>{testMessage}</div>
                  )}
                </div>
              </div>
              <div>
                <label className="text-2xs text-text-muted mb-1 block">模型</label>
                <Select value={settings.llm.model} onChange={(val) => setLLMConfig({ model: val })} className="w-full"
                  options={MINIMAX_MODELS.map((m) => ({ value: m.value, label: (<div className="flex items-center justify-between w-full"><span>{m.label}</span><span className="text-2xs text-text-dim">{m.desc}</span></div>) }))} />
              </div>
              {settings.llm.apiKey ? (
                <div className="flex items-center gap-1.5 p-2 rounded-sm bg-functional-success/8 border border-functional-success/15"><CheckCircle2 className="w-3 h-3 text-functional-success shrink-0" /><span className="text-2xs text-functional-success">Key 已配置 · {settings.llm.model}</span></div>
              ) : (
                <div className="flex items-center gap-1.5 p-2 rounded-sm bg-functional-warning/8 border border-functional-warning/15"><AlertCircle className="w-3 h-3 text-functional-warning shrink-0" /><span className="text-2xs text-functional-warning">请配置 API Key</span></div>
              )}
            </div>
          </div>
          <div className="border-t border-surface-700" />
          <div>
            <div className="flex items-center gap-1 mb-2"><FolderOutput className="w-3 h-3 text-brand-blue" /><span className="text-xs font-medium text-text-primary">导出设置</span></div>
            <div>
              <label className="text-2xs text-text-muted mb-1 block">默认导出目录</label>
              <div className="flex gap-1.5"><Input value={settings.outputDir} onChange={(e) => setOutputDir(e.target.value)} placeholder="选择目录..." readOnly className="flex-1" /><Button onClick={handleSelectOutputDir} size="small">浏览</Button></div>
            </div>
          </div>

          {/* 语音识别模型 (sherpa-onnx) */}
          <div className="border-t border-surface-700" />
          <div>
            <div className="flex items-center gap-1 mb-2">
              <Mic className="w-3 h-3 text-brand-blue" />
              <span className="text-xs font-medium text-text-primary">语音识别模型</span>
              <span className="text-2xs text-text-dim ml-auto">{whisperModels.filter(m => m.installed).length}/{whisperModels.length} 已安装</span>
            </div>
            <p className="text-2xs text-text-dim mb-2">基于 sherpa-onnx 引擎，CPU 低负载、中文简体直出。推荐下载 SenseVoice 模型。</p>
            <div className="space-y-1.5 max-h-[180px] overflow-y-auto">
              {whisperModels.map((model) => (
                <div
                  key={model.id}
                  className={`flex items-center gap-2 p-2 rounded-sm border transition-colors ${
                    model.installed
                      ? 'bg-functional-success/5 border-functional-success/20'
                      : 'bg-surface-850 border-surface-700'
                  }`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-text-primary font-medium">{model.name}</span>
                      <span className="text-2xs text-text-dim">({model.size})</span>
                      {model.id === 'sensevoice' && !model.installed && (
                        <span className="text-2xs bg-brand-blue/15 text-brand-blue px-1 py-0.5 rounded">推荐</span>
                      )}
                    </div>
                    <p className="text-2xs text-text-dim mt-0.5">{model.desc}</p>
                  </div>
                  {downloadingModel === model.id ? (
                    <div className="flex flex-col items-end gap-0.5 min-w-[80px]">
                      <div className="flex items-center gap-1">
                        <Loader2 className="w-3 h-3 text-brand-blue animate-spin" />
                        <span className="text-2xs text-brand-blue">{downloadProgress}%</span>
                      </div>
                      <Progress
                        percent={downloadProgress}
                        size="small"
                        showInfo={false}
                        strokeColor="var(--color-brand-blue)"
                        trailColor="var(--color-surface-700)"
                        className="!m-0 w-[80px]"
                      />
                    </div>
                  ) : model.installed ? (
                    <div className="flex items-center gap-1">
                      <Check className="w-3.5 h-3.5 text-functional-success" />
                      <span className="text-2xs text-functional-success">已安装</span>
                    </div>
                  ) : (
                    <Button
                      size="small"
                      icon={<Download className="w-3 h-3" />}
                      onClick={() => handleDownloadModel(model.id)}
                      disabled={!!downloadingModel}
                      className="!text-2xs"
                    >
                      下载
                    </Button>
                  )}
                </div>
              ))}
              {whisperModels.length === 0 && (
                <div className="text-center py-3 text-2xs text-text-dim">
                  加载中...
                </div>
              )}
            </div>
            {downloadingModel && downloadMsg && (
              <div className="mt-1.5 p-1.5 rounded-sm bg-brand-blue/8 border border-brand-blue/15">
                <p className="text-2xs text-brand-blue">{downloadMsg}</p>
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center justify-between mt-4 pt-3 border-t border-surface-700">
          <button onClick={handleReset} className="flex items-center gap-1 text-2xs text-text-dim hover:text-functional-warning cursor-pointer bg-transparent border-none"><RotateCcw className="w-3 h-3" />重置</button>
          <Space size={4}><Button size="small" onClick={closeSettings}>取消</Button><Button type="primary" size="small" onClick={handleSave}>保存</Button></Space>
        </div>
      </div>
    </Modal>
  )
}
