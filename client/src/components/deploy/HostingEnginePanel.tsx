import { Cloud, Database } from 'lucide-react';
import {
  HOSTING_ENGINE_BADGE,
  IPFS_ADDON_EXPLANATION,
  IPFS_ADDON_LABEL,
} from '../../lib/hostingCopy';

interface HostingEnginePanelProps {
  ipfsAddon: boolean;
  onIpfsAddonChange: (enabled: boolean) => void;
  pinataConfigured?: boolean;
}

export default function HostingEnginePanel({
  ipfsAddon,
  onIpfsAddonChange,
  pinataConfigured = false,
}: HostingEnginePanelProps) {
  return (
    <div className="space-y-3">
      <div className="rounded-[22px] border border-cherry-500/30 bg-surface-800 p-4 shadow-gold-sm">
        <div className="flex items-start gap-3">
          <span className="shrink-0 flex items-center justify-center w-11 h-11 rounded-2xl bg-cherry-gradient text-surface-950">
            <Cloud size={20} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[12px] uppercase tracking-wider font-semibold text-gold">
              Default hosting engine
            </p>
            <p className="text-sm font-semibold text-ink mt-1 leading-snug">
              {HOSTING_ENGINE_BADGE}
            </p>
            <p className="text-xs text-ink-mut mt-1.5 leading-relaxed">
              Publishes this build to Cloudflare Edge and returns an instant preview URL.
            </p>
          </div>
        </div>
      </div>

      <label className="flex items-start gap-3 rounded-2xl border border-hairline bg-surface-900 p-4 cursor-pointer min-h-[44px] hover:border-gold/40 transition-colors">
        <input
          type="checkbox"
          className="mt-1 h-5 w-5 accent-cherry-400"
          checked={ipfsAddon}
          onChange={(e) => onIpfsAddonChange(e.target.checked)}
        />
        <span className="min-w-0">
          <span className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Database size={16} className="text-gold" aria-hidden="true" />
            {IPFS_ADDON_LABEL}
          </span>
          <span className="block text-xs text-ink-mut mt-1 leading-relaxed">
            {IPFS_ADDON_EXPLANATION}
          </span>
          {ipfsAddon && !pinataConfigured && (
            <span className="block text-xs text-gold mt-2 leading-relaxed">
              Pinata is not configured on this server. Deploy to Cloudflare will still
              finish; IPFS pinning will be skipped with a clear message.
            </span>
          )}
        </span>
      </label>
    </div>
  );
}
