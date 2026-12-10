import { Check, ChevronLeft, Copy, Crosshair, Network, Pencil, Radar, Smartphone, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useToast } from '../../components/feedback/toast-context.js';
import { Button } from '../../components/ui/button.jsx';
import { Card, CardTitle } from '../../components/ui/card.jsx';
import { ConfirmDialog } from '../../components/ui/confirm-dialog.jsx';
import { EmptyState, LoadingState } from '../../components/ui/states.jsx';
import { StatusDot } from '../../components/ui/status-dot.jsx';
import { useNow } from '../../hooks/use-now.js';
import { absoluteTime, connectionLabel, connectionTone, copyText, deviceTypeLabel, relativeTime } from '../../lib/format.js';
import { useSession } from '../session/session-context.js';
import { DeviceIcon } from './components/device-icon.jsx';

function Row({ label, children, mono = false }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-white/[0.05] py-3 last:border-0">
      <dt className="shrink-0 text-sm text-ink-300">{label}</dt>
      <dd className={`min-w-0 text-right text-sm text-ink-100 ${mono ? 'break-all font-mono text-[13px]' : ''}`}>{children}</dd>
    </div>
  );
}

const REACH_LABELS = {
  reachable: 'Reachable',
  unreachable: 'Not answering',
  unknown: 'Not checked',
  'not-applicable': 'Not applicable',
};

function RenameForm({ device, onDone }) {
  const { renameDevice } = useSession();
  const toast = useToast();
  const [name, setName] = useState(device.name);
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await renameDevice(device.id, name.trim());
      toast({ tone: 'success', title: 'Device renamed' });
      onDone();
    } catch (error) {
      toast({ tone: 'error', title: 'Rename failed', description: error.errors?.[0]?.message ?? error.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex w-full items-center gap-2">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={60}
        autoFocus
        aria-label="Device name"
        className="h-11 min-w-0 flex-1 rounded-xl border border-white/10 bg-ink-900 px-3 text-base text-ink-100 outline-none focus:border-brand/50"
      />
      <Button type="submit" size="md" loading={saving} disabled={!name.trim()} aria-label="Save name" icon={Check} />
      <Button variant="ghost" size="md" onClick={onDone} aria-label="Cancel rename" icon={X} />
    </form>
  );
}

export function DeviceDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const now = useNow(5000);
  const session = useSession();
  const { devices, me, loadState, isPaired, selectedDeviceId } = session;
  const [renaming, setRenaming] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(null);
  const [directResult, setDirectResult] = useState(null);

  if (!isPaired) {
    return <EmptyState icon={Smartphone} title="Pair this browser first" description="Device details are only visible to paired devices." />;
  }
  if (loadState === 'loading') return <LoadingState label="Loading device…" />;

  const device = devices.find((d) => d.id === id);
  if (!device) {
    return (
      <EmptyState
        icon={Smartphone}
        title="Device not found"
        description="It may have been removed."
        action={
          <Button variant="secondary" onClick={() => navigate('/devices')}>
            Back to devices
          </Button>
        }
      />
    );
  }

  const isSelf = device.id === me?.id;
  const online = device.status === 'online';
  const tone = connectionTone(device);
  const isSelected = selectedDeviceId === device.id;
  const reach = device.reachability ?? { state: 'unknown' };

  const run = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (error) {
      toast({ tone: 'error', title: 'Action failed', description: error.message });
    } finally {
      setBusy(null);
    }
  };

  const probe = () =>
    run('probe', async () => {
      const result = await session.probeDevice(device.id);
      toast({
        tone: result.state === 'reachable' ? 'success' : 'error',
        title: result.state === 'reachable' ? `Hub reached ${device.name} directly` : 'Hub could not reach this PC directly',
        description: result.state === 'reachable' ? `${result.address} · ${result.latencyMs} ms` : result.reason,
      });
    });

  const testFromHere = () =>
    run('direct', async () => {
      const result = await session.testDirectRoute(device.id);
      setDirectResult(result);
    });

  const remove = () =>
    run('remove', async () => {
      await session.removeDevice(device.id);
      setConfirmRemove(false);
      toast({ tone: 'success', title: `${device.name} removed`, description: 'Its credentials no longer work.' });
      navigate(isSelf ? '/' : '/devices');
    });

  return (
    <>
      <Link to="/devices" className="mb-5 inline-flex items-center gap-1 text-sm text-ink-300 hover:text-ink-100">
        <ChevronLeft className="size-4" aria-hidden /> Devices
      </Link>

      <div className="mb-6 flex animate-rise items-center gap-4">
        <DeviceIcon type={device.type} online={online} size="lg" />
        <div className="min-w-0 flex-1">
          {renaming ? (
            <RenameForm device={device} onDone={() => setRenaming(false)} />
          ) : (
            <div className="flex items-center gap-2">
              <h1 className="truncate text-2xl font-bold tracking-tight md:text-3xl" data-testid="device-name">
                {device.name}
              </h1>
              <button type="button" onClick={() => setRenaming(true)} className="rounded-lg p-1.5 text-ink-300 hover:bg-white/5 hover:text-ink-100" aria-label="Rename device">
                <Pencil className="size-4" />
              </button>
            </div>
          )}
          <p className="mt-1 flex items-center gap-2 text-sm text-ink-300">
            <StatusDot tone={tone === 'warn' ? 'warn' : online ? 'online' : 'offline'} />
            {online ? 'Online' : 'Offline'} · {deviceTypeLabel(device.type)}
            {isSelf && <span className="rounded-full bg-white/[0.07] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider">This device</span>}
          </p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <div className="space-y-5">
          <Card className="animate-rise">
            <CardTitle>Status</CardTitle>
            <p className="text-sm font-semibold text-ink-100">{connectionLabel(device.connectionStatus)}</p>
            <p className="mt-1 text-sm text-ink-300" data-testid="status-message">
              {device.statusMessage}
            </p>
            <dl className="mt-4">
              <Row label="Last seen">{online ? 'Now' : `${relativeTime(device.lastSeenAt, now)}${device.lastSeenAt ? ` · ${absoluteTime(device.lastSeenAt)}` : ''}`}</Row>
              <Row label="Pairing">{device.pairingStatus === 'paired' ? 'Paired' : device.pairingStatus}</Row>
              <Row label="Paired on">{absoluteTime(device.pairedAt)}</Row>
            </dl>
          </Card>

          <Card className="animate-rise [animation-delay:60ms]">
            <CardTitle>Identity</CardTitle>
            <dl>
              <Row label="Device ID" mono>
                <span className="inline-flex items-center gap-2">
                  {device.id}
                  <button
                    type="button"
                    aria-label="Copy device ID"
                    className="rounded-md p-1 text-ink-300 hover:bg-white/5 hover:text-ink-100"
                    onClick={async () => toast({ tone: (await copyText(device.id)) ? 'success' : 'error', title: 'Device ID copied' })}
                  >
                    <Copy className="size-3.5" />
                  </button>
                </span>
              </Row>
              <Row label="Type">{deviceTypeLabel(device.type)}</Row>
              {device.agentVersion && <Row label="Agent version">{device.agentVersion}</Row>}
            </dl>
            <p className="mt-3 text-xs text-ink-400">The ID is random and permanent. It does not change when the device’s IP address changes.</p>
          </Card>
        </div>

        <div className="space-y-5">
          {!isSelf && (
            <Card className="animate-rise [animation-delay:90ms]">
              <Button
                className="w-full"
                variant={isSelected ? 'primary' : 'secondary'}
                icon={isSelected ? Check : Crosshair}
                onClick={() => session.selectDevice(isSelected ? null : device.id)}
              >
                {isSelected ? 'Selected' : 'Select this device'}
              </Button>
              <p className="mt-2 text-center text-xs text-ink-400">The selected device will be the target for transfers in the next phase.</p>
            </Card>
          )}

          {device.type === 'windows' && (
            <Card className="animate-rise [animation-delay:120ms]">
              <CardTitle icon={Network}>Local network</CardTitle>
              <dl>
                <Row label="Hub → PC">
                  <span className="inline-flex items-center gap-2">
                    <StatusDot tone={reach.state === 'reachable' ? 'online' : reach.state === 'unreachable' ? 'danger' : 'offline'} />
                    {REACH_LABELS[reach.state] ?? reach.state}
                    {reach.latencyMs !== undefined && <span className="text-ink-400">{reach.latencyMs} ms</span>}
                  </span>
                </Row>
                {reach.reason && <Row label="Detail">{reach.reason}</Row>}
                <Row label="Addresses" mono>
                  {device.network?.addresses?.length
                    ? device.network.addresses.map((a) => `${a.address}:${device.network.lanPort}`).join(', ')
                    : 'None reported'}
                  {device.network?.stale && <span className="ml-1 font-sans text-xs text-warn">(stale)</span>}
                </Row>
                {device.network?.reportedAt && <Row label="Reported">{relativeTime(device.network.reportedAt, now)}</Row>}
              </dl>
              <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                <Button variant="secondary" icon={Radar} loading={busy === 'probe'} onClick={probe} disabled={!online}>
                  Check from hub
                </Button>
                <Button variant="secondary" icon={Smartphone} loading={busy === 'direct'} onClick={testFromHere} disabled={!device.network}>
                  Test from this browser
                </Button>
              </div>
              {directResult && (
                <div
                  className={`mt-3 rounded-2xl border p-3 text-sm ${directResult.verified ? 'border-online/25 bg-online/[0.06]' : 'border-danger/25 bg-danger/[0.06]'}`}
                  data-testid="direct-result"
                >
                  <p className="font-semibold text-ink-100">
                    {directResult.verified ? `This browser reached ${device.name} directly (${directResult.latencyMs} ms)` : 'This browser could not reach the PC directly'}
                  </p>
                  {directResult.verified && <p className="mt-0.5 font-mono text-xs text-ink-300">{directResult.url}</p>}
                  {!directResult.verified && (
                    <p className="mt-1 text-xs text-ink-300">
                      {directResult.failures?.join(' · ') || 'No address answered.'} Allow TCP {device.network?.lanPort} in Windows Firewall (Private), and note that some hotspots block device-to-device traffic.
                    </p>
                  )}
                </div>
              )}
              {!online && <p className="mt-3 text-xs text-ink-400">Checks need the PC Agent to be running.</p>}
            </Card>
          )}

          <Card className="animate-rise [animation-delay:150ms]">
            <Button variant="danger" className="w-full" icon={Trash2} onClick={() => setConfirmRemove(true)}>
              {isSelf ? 'Unpair this device' : 'Remove device'}
            </Button>
            <p className="mt-2 text-center text-xs text-ink-400">Revokes its credentials immediately. It must pair again to come back.</p>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirmRemove}
        title={isSelf ? 'Unpair this device?' : `Remove ${device.name}?`}
        description={
          isSelf
            ? 'This browser will lose access to Forward until it is paired again.'
            : 'Its credential stops working right away. A PC Agent will need to be paired again.'
        }
        confirmLabel={isSelf ? 'Unpair' : 'Remove'}
        loading={busy === 'remove'}
        onConfirm={remove}
        onCancel={() => setConfirmRemove(false)}
      />
    </>
  );
}
