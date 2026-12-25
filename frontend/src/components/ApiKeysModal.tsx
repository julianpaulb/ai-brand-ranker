import React, { useState } from 'react';
import { CheckCircle2, KeyRound, X } from 'lucide-react';
import { EngineId, EngineInfo } from '../types';

interface ApiKeysModalProps {
  open: boolean;
  engines: EngineInfo[];
  sessionKeys: Record<string, string>;
  onSaveKeys: (keys: Record<string, string>) => void;
  onClose: () => void;
}

export const ApiKeysModal: React.FC<ApiKeysModalProps> = ({
  open,
  engines,
  sessionKeys,
  onSaveKeys,
  onClose,
}) => {
  const [draft, setDraft] = useState<Record<string, string>>(sessionKeys);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(draft)) {
      if (v.trim()) cleaned[k] = v.trim();
    }
    onSaveKeys(cleaned);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Live AI Agent API Keys"
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-hairline bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-ink" />
            <h2 className="text-sm font-semibold text-ink">AI Agent API Keys (Live Mode)</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-subtle hover:bg-slate-100 hover:text-ink"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <p className="text-xs text-muted leading-relaxed">
            Add any subset of keys to query live AI agents. Engines without a key stay safely
            skipped while configured engines run. Session keys are kept in browser memory only and
            never stored on disk—or configure them permanently via server environment variables.
          </p>

          <div className="space-y-3">
            {engines.map((eng) => {
              const id = eng.id as EngineId;
              const serverReady = eng.configured;
              return (
                <label key={id} className="block">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-ink">
                      {eng.label}{' '}
                      <span className="font-mono text-[11px] text-subtle">({eng.default_model})</span>
                    </span>
                    {serverReady ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Configured in env
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] text-subtle">{eng.env_key}</span>
                    )}
                  </div>
                  <input
                    type="password"
                    value={draft[id] || ''}
                    onChange={(e) => setDraft({ ...draft, [id]: e.target.value })}
                    placeholder={
                      serverReady
                        ? 'Using server environment key (paste to override)'
                        : `Paste ${eng.label} API key...`
                    }
                    className="mt-1 w-full rounded-lg border border-hairline px-3 py-2 font-mono text-xs text-ink placeholder:font-sans placeholder:text-subtle focus:border-slate-400 focus:outline-none"
                  />
                </label>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-hairline">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-hairline px-3.5 py-2 text-xs font-medium text-muted hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              id="save-api-keys-btn"
              type="submit"
              className="rounded-lg bg-ink px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              Save Session Keys
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
