import { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, AlertTriangle, Save, Loader2, Cpu, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import type { AppSettings, VisionMode } from '@shared/types';

interface SettingsPageProps {
  onBack: () => void;
}

export function SettingsPage({ onBack }: SettingsPageProps) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [aiVisionMode, setAiVisionMode] = useState<VisionMode>('mock');
  const [aiBaseUrl, setAiBaseUrl] = useState('');
  const [aiApiKey, setAiApiKey] = useState('');
  const [aiDirectorModel, setAiDirectorModel] = useState('');
  const [aiVisionModel, setAiVisionModel] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.getSettings().then(({ settings: s }) => {
      setSettings(s);
      setAiVisionMode(s.aiVisionMode);
      setAiBaseUrl(s.aiBaseUrl);
      setAiDirectorModel(s.aiDirectorModel);
      setAiVisionModel(s.aiVisionModel);
    });
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    try {
      const { settings: updated } = await api.updateSettings({
        aiVisionMode,
        aiBaseUrl,
        aiApiKey: aiApiKey.trim() || undefined,
        aiDirectorModel,
        aiVisionModel,
      });
      setSettings(updated);
      setAiApiKey('');
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  const isMock = aiVisionMode === 'mock';

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800/80 px-6 py-4">
        <div className="mx-auto flex max-w-2xl items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
          >
            <ArrowLeft className="h-4 w-4" />
            返回
          </button>
          <h1 className="text-base font-semibold">系统设置</h1>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-6 py-8 space-y-6">
        {/* FFmpeg status */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-3">
            本地视频引擎（FFmpeg）
          </h2>
          {settings ? (
            <div className="flex items-start gap-2.5 text-xs">
              {settings.ffmpegAvailable ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-emerald-300 font-medium">FFmpeg / FFprobe 已就绪</p>
                    <p className="mt-1 font-mono text-[11px] text-zinc-500">{settings.ffmpegVersion}</p>
                  </div>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-amber-300 font-medium">未检测到 FFmpeg</p>
                    <p className="mt-1 text-zinc-500">请安装 FFmpeg 并加入系统 PATH 后重启后端服务。</p>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="text-xs text-zinc-500">检测中…</div>
          )}
        </section>

        {/* AI Analysis Mode & Provider Settings */}
        <form
          onSubmit={handleSave}
          className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-5 space-y-5"
        >
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
              AI 分析模式（VisionProvider）
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              默认启用本地 Mock Vision 模式，无需任何 API Key 即可跑通完整 Phase 2 流程；后续可一键切换为真实多模态 API。
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setAiVisionMode('mock')}
              className={[
                'text-left rounded-xl border p-4 transition-all space-y-1.5',
                isMock
                  ? 'border-emerald-500 bg-emerald-500/10'
                  : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700',
              ].join(' ')}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-100">
                  <Cpu className="h-4 w-4 text-emerald-400" />
                  Mock Vision
                </span>
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                  默认 · 免费
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                不调用外部 API，无需 API Key。基于真实视频元数据、关键帧亮度/色温统计与 4fps 运动特征生成结构化 ClipAnalysis。
              </p>
            </button>

            <button
              type="button"
              onClick={() => setAiVisionMode('api')}
              className={[
                'text-left rounded-xl border p-4 transition-all space-y-1.5',
                !isMock
                  ? 'border-indigo-500 bg-indigo-500/10'
                  : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700',
              ].join(' ')}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-100">
                  <Sparkles className="h-4 w-4 text-indigo-400" />
                  API Vision
                </span>
                <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                  预留 · OpenAI 兼容
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                接入 OpenAI / Gemini / Qwen-VL 等多模态模型，通过相同 VisionProvider 接口替换，无需改动业务代码。
              </p>
            </button>
          </div>

          {/* API fields: disabled / grayed out in Mock mode */}
          <div
            className={[
              'space-y-4 rounded-xl border border-zinc-800/80 p-4 transition-opacity',
              isMock ? 'opacity-45 pointer-events-none select-none bg-zinc-950/40' : 'bg-zinc-950/60',
            ].join(' ')}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-300">
                API Vision 配置（OpenAI 兼容协议）
              </span>
              {isMock && (
                <span className="text-[11px] text-emerald-400">
                  当前为 Mock 模式，无需填写以下项
                </span>
              )}
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Base URL</label>
              <input
                type="text"
                disabled={isMock}
                value={aiBaseUrl}
                onChange={(e) => setAiBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100 font-mono focus:border-indigo-500 focus:outline-none disabled:cursor-not-allowed"
              />
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">
                API Key{' '}
                {settings?.hasApiKey && (
                  <span className="ml-1 font-mono text-[11px] text-emerald-400">
                    已配置 ({settings.aiApiKeyMasked})
                  </span>
                )}
              </label>
              <input
                type="password"
                disabled={isMock}
                value={aiApiKey}
                onChange={(e) => setAiApiKey(e.target.value)}
                placeholder={settings?.hasApiKey ? '留空表示保持当前密钥不变' : 'sk-...'}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100 font-mono focus:border-indigo-500 focus:outline-none disabled:cursor-not-allowed"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">Vision 理解模型（Phase 2）</label>
                <input
                  type="text"
                  disabled={isMock}
                  value={aiVisionModel}
                  onChange={(e) => setAiVisionModel(e.target.value)}
                  placeholder="gpt-4o / gemini-2.5-flash / qwen-vl-max"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100 font-mono focus:border-indigo-500 focus:outline-none disabled:cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">AI 导演模型（Phase 3 预留）</label>
                <input
                  type="text"
                  disabled={isMock}
                  value={aiDirectorModel}
                  onChange={(e) => setAiDirectorModel(e.target.value)}
                  placeholder="gpt-4o / gemini-2.5-pro / deepseek-chat"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100 font-mono focus:border-indigo-500 focus:outline-none disabled:cursor-not-allowed"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-emerald-400">{saved ? '设置已保存' : ''}</span>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              保存配置
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
