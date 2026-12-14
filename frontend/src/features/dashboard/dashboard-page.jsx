import { Activity, ArrowRight, Crosshair, Layers, Monitor, Plus, QrCode, ShieldCheck, WifiOff } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { PageHeader } from '../../components/layout/page-header.jsx';
import { Button } from '../../components/ui/button.jsx';
import { Card } from '../../components/ui/card.jsx';
import { EmptyState, ErrorState, SkeletonCard } from '../../components/ui/states.jsx';
import { StatusDot } from '../../components/ui/status-dot.jsx';
import { DeviceCard } from '../devices/components/device-card.jsx';
import { StatTile } from '../devices/components/stat-tile.jsx';
import { useSortedDevices } from '../devices/use-sorted-devices.js';
import { PcSignInCard } from '../pc/pc-sign-in-card.jsx';
import { ThisPcCard } from '../pc/this-pc-card.jsx';
import { summarizeConnection } from '../session/connection-summary.js';
import { useSession } from '../session/session-context.js';

function ConnectionCard() {
  const session = useSession();
  const summary = summarizeConnection(session);
  return (
    <Card className="animate-rise">
      <div className="flex items-start gap-4">
        <span
          className={`grid size-12 shrink-0 place-items-center rounded-2xl ${
            summary.tone === 'online' ? 'bg-online/10 text-online' : summary.tone === 'danger' ? 'bg-danger/10 text-danger' : 'bg-warn/10 text-warn'
          }`}
        >
          {summary.tone === 'danger' ? <WifiOff className="size-5" aria-hidden /> : <Activity className="size-5" aria-hidden />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink-100" data-testid="connection-status">
            <StatusDot tone={summary.tone} />
            {summary.label}
          </p>
          <p className="mt-1 text-sm text-ink-300">{summary.detail}</p>
          {session.hub.info && (
            <p className="mt-2 text-xs text-ink-400">
              Hub <span className="text-ink-200">{session.hub.info.hubName}</span> · v{session.hub.info.version}
              {session.me && (
                <>
                  {' '}· signed in as <span className="text-ink-200">{session.me.name}</span>
                </>
              )}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}

function Welcome() {
  const navigate = useNavigate();
  const steps = [
    { icon: Monitor, title: 'Start the PC Agent', text: 'Run "npm run agent" on the Windows PC. It shows a QR code and an 8-character code.' },
    { icon: QrCode, title: 'Scan or enter the code', text: 'Scan the QR with this phone’s camera, or tap Pair and type the code.' },
    { icon: ShieldCheck, title: 'Confirm on the PC', text: 'Check that both screens show the same 4-digit number, then allow it on the PC.' },
  ];
  return (
    <Card className="animate-rise overflow-hidden [animation-delay:80ms]">
      <h2 className="text-lg font-semibold tracking-tight">Pair this phone with a PC</h2>
      <p className="mt-1 text-sm text-ink-300">Being on the same Wi-Fi is not enough. Each device is trusted only after you confirm it on the PC.</p>
      <ol className="mt-5 space-y-4">
        {steps.map(({ icon: Icon, title, text }, i) => (
          <li key={title} className="flex gap-3.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/[0.05] font-mono text-sm text-brand">{i + 1}</span>
            <div>
              <p className="flex items-center gap-2 text-sm font-semibold text-ink-100">
                <Icon className="size-4 text-ink-300" aria-hidden /> {title}
              </p>
              <p className="mt-0.5 text-sm text-ink-300">{text}</p>
            </div>
          </li>
        ))}
      </ol>
      <Button size="lg" className="mt-6 w-full" icon={Plus} onClick={() => navigate('/pair')}>
        Pair with a PC
      </Button>
    </Card>
  );
}

/** Signed out, not recognisably a PC, not Android: offer both paths instead of guessing. */
function ChooseRole() {
  const navigate = useNavigate();
  return (
    <div className="grid gap-4 md:grid-cols-2" data-testid="choose-role">
      <PcSignInCard pcPaired={null} />
      <Card className="animate-rise [animation-delay:120ms]">
        <h2 className="text-lg font-semibold tracking-tight">On an Android phone?</h2>
        <p className="mt-1 text-sm text-ink-300">Pair the phone with a PC using the code its Forward agent shows, then confirm on the PC.</p>
        <Button size="lg" variant="secondary" className="mt-6 w-full" icon={Plus} onClick={() => navigate('/pair')}>
          Pair with a PC
        </Button>
      </Card>
    </div>
  );
}

export function DashboardPage() {
  const session = useSession();
  const navigate = useNavigate();
  const { isPaired, devices, me, loadState, loadError, selectedDeviceId, role } = session;
  const sorted = useSortedDevices(devices, me?.id);
  const online = devices.filter((d) => d.status === 'online').length;
  const selected = devices.find((d) => d.id === selectedDeviceId);
  const hasOtherPcs = devices.some((d) => d.type === 'windows' && d.id !== me?.id);

  return (
    <>
      <PageHeader
        eyebrow="Forward"
        title="Your devices"
        description="Private, device-to-device. Everything here is live from the hub on your network."
        action={
          role === 'phone' && (
            <Button icon={Plus} onClick={() => navigate('/pair')}>
              Add device
            </Button>
          )
        }
      />

      <div className="space-y-5">
        <ConnectionCard />

        {(role === 'detecting' || role === 'loading') && <SkeletonCard />}
        {role === 'phone-unpaired' && <Welcome />}
        {role === 'pc-signed-out' && <PcSignInCard pcPaired={session.requester.pcPaired} />}
        {role === 'unknown' && <ChooseRole />}
        {role === 'pc' && me && <ThisPcCard device={me} />}

        {isPaired && (
          <>
            <div className="grid grid-cols-3 gap-3">
              <StatTile label="Paired" value={loadState === 'ready' ? devices.length : '–'} icon={Layers} index={0} />
              <StatTile label="Online" value={loadState === 'ready' ? online : '–'} tone="online" index={1} />
              <StatTile label="Offline" value={loadState === 'ready' ? devices.length - online : '–'} tone="offline" index={2} />
            </div>

            {selected && (
              <Link
                to={`/devices/${selected.id}`}
                className="flex animate-rise items-center gap-3 rounded-2xl border border-brand/25 bg-brand/[0.06] px-4 py-3 text-sm"
              >
                <Crosshair className="size-4 text-brand" aria-hidden />
                <span className="text-ink-300">Selected device</span>
                <span className="truncate font-semibold text-ink-100">{selected.name}</span>
                <ArrowRight className="ml-auto size-4 text-ink-300" aria-hidden />
              </Link>
            )}

            {loadState === 'error' && <ErrorState title="Couldn’t load devices" description={loadError} onRetry={session.refresh} />}

            {loadState === 'loading' && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <SkeletonCard />
                <SkeletonCard />
              </div>
            )}

            {loadState === 'ready' && !hasOtherPcs && role === 'phone' && (
              <EmptyState
                icon={Monitor}
                title="No PCs yet"
                description="Run the PC Agent on a Windows PC and pair it to see it here."
                action={
                  <Button icon={Plus} onClick={() => navigate('/pair')}>
                    Add device
                  </Button>
                }
              />
            )}

            {loadState === 'ready' && devices.length > 0 && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="device-grid">
                {sorted.map((device, index) => (
                  <DeviceCard
                    key={device.id}
                    device={device}
                    index={index}
                    isSelf={device.id === me?.id}
                    isSelected={device.id === selectedDeviceId}
                    onSelect={session.selectDevice}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
