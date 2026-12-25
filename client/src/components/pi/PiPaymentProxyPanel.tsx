import { useState } from 'react';
import Card from '../ui/Card';
import Button from '../ui/Button';
import Input from '../ui/Input';
import { useToast } from '../ui/Toast';
import { extractApiError, projectsApi } from '../../lib/api';

interface PiPaymentProxyPanelProps {
  projectId: string;
  enabled?: boolean;
}

export default function PiPaymentProxyPanel({ projectId, enabled = false }: PiPaymentProxyPanelProps) {
  const { success, error: toastError } = useToast();
  const [apiKey, setApiKey] = useState('');
  const [maxAmount, setMaxAmount] = useState('1');
  const [memoPrefix, setMemoPrefix] = useState('');
  const [saving, setSaving] = useState(false);
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [urls, setUrls] = useState<{ approveUrl: string; completeUrl: string } | null>(null);

  async function enable(): Promise<void> {
    const amount = Number(maxAmount);
    if (!apiKey.trim() || !Number.isFinite(amount) || amount <= 0) {
      toastError('Enter the project Pi API key and a maximum payment amount.');
      return;
    }
    setSaving(true);
    try {
      const res = await projectsApi.enablePiProxy(projectId, {
        piApiKey: apiKey.trim(),
        paymentPolicy: {
          maxAmount: amount,
          requiredMemoPrefix: memoPrefix.trim() || undefined,
        },
      });
      setIssuedKey(res.data.proxyKey);
      setUrls({ approveUrl: res.data.approveUrl, completeUrl: res.data.completeUrl });
      setApiKey('');
      success('Payment proxy enabled. Copy the proxy key now — it is shown once.');
    } catch (err) {
      toastError(extractApiError(err, 'Could not enable the payment proxy.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <h2 className="text-base font-semibold text-ink font-display">Managed Pi payment proxy</h2>
      <p className="text-xs text-ink-mut mt-1 leading-relaxed mb-4">
        Hosted apps can approve and complete Pi payments through Cherri. The Pi API key stays
        encrypted on the server and is never sent to the browser.
      </p>
      {enabled && !issuedKey && (
        <p className="text-xs text-live mb-3">Proxy is enabled for this project.</p>
      )}
      <div className="space-y-3">
        <Input
          label="Pi Platform API key"
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          helperText="Stored encrypted. Cherri never returns this key."
        />
        <Input
          label="Maximum payment amount (Pi)"
          value={maxAmount}
          onChange={(e) => setMaxAmount(e.target.value)}
        />
        <Input
          label="Required memo prefix (optional)"
          value={memoPrefix}
          onChange={(e) => setMemoPrefix(e.target.value)}
          placeholder="order-"
        />
        <Button size="sm" disabled={saving} onClick={() => void enable()}>
          {saving ? 'Saving…' : enabled ? 'Rotate proxy key' : 'Enable payment proxy'}
        </Button>
      </div>
      {issuedKey && urls && (
        <div className="mt-4 rounded-xl border border-hairline bg-surface-800 p-3 space-y-2">
          <p className="text-xs text-ink font-medium">Proxy key (shown once)</p>
          <p className="font-mono text-[12px] text-ink break-all">{issuedKey}</p>
          <p className="text-[12px] text-ink-mut break-all">Approve: {urls.approveUrl}</p>
          <p className="text-[12px] text-ink-mut break-all">Complete: {urls.completeUrl}</p>
        </div>
      )}
    </Card>
  );
}
