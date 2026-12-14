import { Copy, Info, LogOut, Server, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useToast } from '../../components/feedback/toast-context.js';
import { PageHeader } from '../../components/layout/page-header.jsx';
import { Button } from '../../components/ui/button.jsx';
import { Card, CardTitle } from '../../components/ui/card.jsx';
import { ConfirmDialog } from '../../components/ui/confirm-dialog.jsx';
import { StatusDot } from '../../components/ui/status-dot.jsx';
import { copyText, deviceTypeLabel } from '../../lib/format.js';
import { summarizeConnection } from '../session/connection-summary.js';
import { useSession } from '../session/session-context.js';

function Row({ label, children, mono }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-white/[0.05] py-3 last:border-0">
      <dt className="shrink-0 text-sm text-ink-300">{label}</dt>
      <dd className={`min-w-0 text-right text-sm text-ink-100 ${mono ? 'break-all font-mono text-[13px]' : ''}`}>{children}</dd>
    </div>
  );
}

export function SettingsPage() {
  const session = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { me, credentialKind, hub, hubConfig, hubNetwork, isPaired } = session;
  const summary = summarizeConnection(session);
  const isPcBrowser = me?.type === 'windows' && credentialKind === 'browser';

  const signOut = async () => {
    setBusy(true);
    try {
      await session.signOut();
      setConfirmOpen(false);
      navigate('/');
    } catch (error) {
      toast({ tone: 'error', title: 'Couldn’t sign out', description: error.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Settings" description="This browser’s identity and its connection to the hub." />

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="animate-rise">
          <CardTitle icon={Smartphone}>This device</CardTitle>
          {isPaired && me ? (
            <dl>
              <Row label="Name">{me.name}</Row>
              <Row label="Type">{deviceTypeLabel(me.type)}{isPcBrowser ? ' (browser)' : ''}</Row>
              <Row label="Device ID" mono>
                <span className="inline-flex items-center gap-2">
                  {me.id}
                  <button
                    type="button"
                    aria-label="Copy device ID"
                    className="rounded-md p-1 text-ink-300 hover:bg-white/5 hover:text-ink-100"
                    onClick={async () => toast({ tone: (await copyText(me.id)) ? 'success' : 'error', title: 'Device ID copied' })}
                  >
                    <Copy className="size-3.5" />
                  </button>
                </span>
              </Row>
              <Row label="Status">{me.status === 'online' ? 'Online' : 'Offline'}</Row>
            </dl>
          ) : (
            <p className="text-sm text-ink-300">This browser isn’t paired yet.</p>
          )}
          {isPaired && (
            <Button variant="danger" className="mt-5 w-full" icon={LogOut} onClick={() => setConfirmOpen(true)}>
              {isPcBrowser ? 'Sign this browser out' : 'Unpair this phone'}
            </Button>
          )}
        </Card>

        <Card className="animate-rise [animation-delay:60ms]">
          <CardTitle icon={Server}>Hub</CardTitle>
          <dl>
            <Row label="Connection">
              <span className="inline-flex items-center gap-2">
                <StatusDot tone={summary.tone} />
                {summary.label}
              </span>
            </Row>
            <Row label="Hub name">{hub.info?.hubName ?? '—'}</Row>
            <Row label="Version">{hub.info?.version ?? '—'}</Row>
            <Row label="Opened at" mono>
              {window.location.origin}
            </Row>
            {hubNetwork && (
              <Row label="Hub network">
                {hubNetwork.primaryInterface
                  ? `${hubNetwork.primaryInterface.name} · ${hubNetwork.primaryInterface.address}`
                  : 'No LAN address'}
              </Row>
            )}
            {hubNetwork?.frontendUrls?.length > 0 && (
              <Row label="Dashboard URLs" mono>
                {hubNetwork.frontendUrls.join(', ')}
              </Row>
            )}
            {hubConfig && <Row label="Heartbeat">every {Math.round(hubConfig.heartbeatIntervalMs / 1000)} s · offline after {Math.round(hubConfig.heartbeatTimeoutMs / 1000)} s</Row>}
          </dl>
          <Button variant="secondary" className="mt-5 w-full" onClick={() => session.checkHub()}>
            Check hub now
          </Button>
        </Card>

        <Card className="animate-rise lg:col-span-2 [animation-delay:120ms]">
          <CardTitle icon={Info}>About this version</CardTitle>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-300">
            <li>Phase 1 covers pairing, discovery and live status. File transfers arrive in Phase 2.</li>
            <li>Traffic stays on your local network over plain HTTP. Use it only on networks you trust (your home Wi-Fi or your own hotspot).</li>
            <li>Phones show as online only while Forward is open; Android pauses background tabs.</li>
          </ul>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={isPcBrowser ? 'Sign this browser out?' : 'Unpair this phone?'}
        description={
          isPcBrowser
            ? 'The PC stays paired. You can open the dashboard again from the PC Agent.'
            : 'This phone is removed from the hub. You’ll need a new code from a PC to pair again.'
        }
        confirmLabel={isPcBrowser ? 'Sign out' : 'Unpair'}
        loading={busy}
        onConfirm={signOut}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}
