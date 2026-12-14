import { Lock, MonitorSmartphone, Plus, SearchX } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '../../components/layout/page-header.jsx';
import { Button } from '../../components/ui/button.jsx';
import { EmptyState, ErrorState, SkeletonCard } from '../../components/ui/states.jsx';
import { PcSignInCard } from '../pc/pc-sign-in-card.jsx';
import { useSession } from '../session/session-context.js';
import { DeviceCard } from './components/device-card.jsx';
import { useSortedDevices } from './use-sorted-devices.js';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'online', label: 'Online' },
  { id: 'offline', label: 'Offline' },
];

export function DevicesPage() {
  const session = useSession();
  const navigate = useNavigate();
  const [filter, setFilter] = useState('all');
  const { isPaired, devices, me, loadState, loadError, selectedDeviceId } = session;
  const sorted = useSortedDevices(devices, me?.id);
  const visible = sorted.filter((d) => filter === 'all' || d.status === filter);

  if (!isPaired && (session.role === 'pc-signed-out' || session.role === 'unknown')) {
    return (
      <>
        <PageHeader title="Connected devices" description="Sign this browser in to see devices." />
        <PcSignInCard pcPaired={session.requester.pcPaired} />
      </>
    );
  }

  if (!isPaired) {
    return (
      <>
        <PageHeader title="Connected devices" />
        <EmptyState
          icon={Lock}
          title="Pair this browser first"
          description="Only paired devices can see the device list."
          action={
            <Button icon={Plus} onClick={() => navigate('/pair')}>
              Pair with a PC
            </Button>
          }
        />
      </>
    );
  }

  const counts = {
    all: devices.length,
    online: devices.filter((d) => d.status === 'online').length,
    offline: devices.filter((d) => d.status !== 'online').length,
  };

  return (
    <>
      <PageHeader
        title="Connected devices"
        description="Select the device you want to work with. Each one is identified by a permanent ID that never changes with its IP address."
        action={
          <Button icon={Plus} onClick={() => navigate('/pair')}>
            Add device
          </Button>
        }
      />

      <div className="mb-5 inline-flex animate-rise rounded-2xl border border-white/[0.07] bg-ink-850/80 p-1" role="tablist">
        {FILTERS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            onClick={() => setFilter(id)}
            className={`rounded-xl px-3.5 py-2 text-sm font-medium transition-colors ${
              filter === id ? 'bg-white/[0.08] text-ink-100' : 'text-ink-300 hover:text-ink-100'
            }`}
          >
            {label} <span className="ml-1 font-mono text-xs text-ink-400">{counts[id]}</span>
          </button>
        ))}
      </div>

      {loadState === 'error' && <ErrorState title="Couldn’t load devices" description={loadError} onRetry={session.refresh} />}
      {loadState === 'loading' && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      )}
      {loadState === 'ready' && visible.length === 0 && (
        <EmptyState
          icon={filter === 'all' ? MonitorSmartphone : SearchX}
          title={filter === 'all' ? 'No devices yet' : `No ${filter} devices`}
          description={filter === 'online' ? 'Start the PC Agent on a paired PC to bring it online.' : undefined}
        />
      )}
      {loadState === 'ready' && visible.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((device, index) => (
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
  );
}
