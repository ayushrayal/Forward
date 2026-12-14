import { CircleCheck, CircleX, KeyRound, LoaderCircle, Monitor, QrCode, ShieldCheck, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { PageHeader } from '../../components/layout/page-header.jsx';
import { Button } from '../../components/ui/button.jsx';
import { Card } from '../../components/ui/card.jsx';
import { useNow } from '../../hooks/use-now.js';
import { apiRequest } from '../../lib/api-client.js';
import { formatPairingInput, isAndroidBrowser } from '../../lib/format.js';
import { agentPageUrl } from '../../lib/local-agent.js';
import { PcSignInCard } from '../pc/pc-sign-in-card.jsx';
import { useSession } from '../session/session-context.js';

const POLL_MS = 1500;

function Countdown({ expiresAt }) {
  const now = useNow(1000);
  const seconds = Math.max(0, Math.round((Date.parse(expiresAt) - now) / 1000));
  return (
    <span className="font-mono tabular-nums">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </span>
  );
}

/** Waits for the PC to confirm, polling the hub with the one-time claim secret. */
function WaitingForPc({ claim, onFinished }) {
  useEffect(() => {
    let cancelled = false;
    let timer = null;
    const poll = async () => {
      try {
        const { data } = await apiRequest(`/pairing/claims/${claim.claimId}`, { headers: { 'X-Claim-Secret': claim.claimSecret } });
        if (cancelled) return;
        if (data.status === 'awaiting_confirmation') {
          timer = setTimeout(poll, POLL_MS);
          return;
        }
        onFinished(data);
      } catch (error) {
        if (cancelled) return;
        if (error.isNetwork) timer = setTimeout(poll, POLL_MS * 2);
        else onFinished({ status: 'error', message: error.message });
      }
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [claim, onFinished]);

  return (
    <Card className="animate-rise text-center">
      <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl bg-brand/10 text-brand">
        <ShieldCheck className="size-6" aria-hidden />
      </div>
      <h2 className="text-lg font-semibold">Confirm on {claim.pc.name}</h2>
      <p className="mx-auto mt-1 max-w-xs text-sm text-ink-300">Check that the PC shows this same number, then allow the pairing there.</p>
      <p className="my-6 font-mono text-5xl font-bold tracking-[0.25em] text-brand" data-testid="verification-code">
        {claim.verificationCode}
      </p>
      <p className="inline-flex items-center gap-2 text-sm text-ink-300">
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
        Waiting for the PC · <Countdown expiresAt={claim.expiresAt} />
      </p>
    </Card>
  );
}

export function PairPage() {
  const session = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const codeFromQr = params.get('code');
  const [code, setCode] = useState(() => formatPairingInput(codeFromQr ?? ''));
  const [deviceName, setDeviceName] = useState('Android phone');
  const [phase, setPhase] = useState('enter'); // enter | waiting | done
  const [claim, setClaim] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef(null);
  const android = isAndroidBrowser();
  const { role } = session;
  const complete = code.replace('-', '').length === 8;

  const submit = async (event) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { data } = await apiRequest('/pairing/claim', {
        method: 'POST',
        token: session.identity?.token,
        body: { code, deviceName: deviceName.trim() || 'Android phone' },
      });
      setClaim(data);
      setPhase('waiting');
    } catch (err) {
      setError(err.status === 429 ? 'Too many attempts. Wait a minute and try again.' : err.message);
      inputRef.current?.focus();
    } finally {
      setSubmitting(false);
    }
  };

  const finished = useRef(false);
  const { savePairing, refresh } = session;
  const onFinished = useCallback(
    (data) => {
      if (finished.current) return;
      finished.current = true;
      if (data.status === 'confirmed' && data.deviceToken && data.device) {
        savePairing({ deviceId: data.device.id, deviceToken: data.deviceToken });
      } else if (data.status === 'confirmed') {
        refresh();
      }
      setResult(data);
      setPhase('done');
    },
    [savePairing, refresh],
  );

  const reset = () => {
    finished.current = false;
    setClaim(null);
    setResult(null);
    setCode('');
    setPhase('enter');
  };

  if (role === 'pc-signed-out') {
    return (
      <>
        <PageHeader title="Pair new device" description="Pairing codes are entered on the Android phone. On this PC, the Forward agent shows the code." />
        <PcSignInCard pcPaired={session.requester.pcPaired} />
      </>
    );
  }

  if (role === 'pc') {
    return (
      <>
        <PageHeader title="Pair new device" />
        <Card className="animate-rise">
          <div className="flex gap-4">
            <Monitor className="mt-0.5 size-5 shrink-0 text-ink-300" aria-hidden />
            <div className="text-sm text-ink-300">
              <p className="font-semibold text-ink-100">You’re signed in as a PC</p>
              <p className="mt-1">
                To add another device, run <code className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-ink-100">npm run agent</code> on that PC, then
                enter its code on your Android phone.
              </p>
            </div>
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={session.isPaired ? 'Add device' : 'Get started'}
        title="Pair new device"
        description="Start the Forward PC Agent on the Windows PC. It shows a QR code and a pairing code that expires after a few minutes."
      />

      <div className="mx-auto max-w-lg space-y-5">
        {phase === 'enter' && (
          <>
            {!android && (
              <div className="animate-rise rounded-2xl border border-warn/25 bg-warn/[0.07] p-4 text-sm text-ink-100">
                <p className="font-semibold">Pairing codes are entered on an Android phone</p>
                <p className="mt-1 text-ink-300">
                  Open this page on the phone you want to pair. If this is a PC running the Forward agent, use{' '}
                  <a href={agentPageUrl()} className="font-semibold text-brand underline-offset-2 hover:underline">
                    Open Forward dashboard on this PC
                  </a>{' '}
                  instead.
                </p>
              </div>
            )}

            <Card as="form" onSubmit={submit} className="animate-rise space-y-5">
              <div>
                <label htmlFor="pair-code" className="flex items-center gap-2 text-sm font-semibold text-ink-200">
                  <KeyRound className="size-4 text-ink-300" aria-hidden /> Pairing code
                </label>
                <input
                  id="pair-code"
                  ref={inputRef}
                  value={code}
                  onChange={(e) => setCode(formatPairingInput(e.target.value))}
                  inputMode="text"
                  autoCapitalize="characters"
                  autoComplete="one-time-code"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="XXXX-XXXX"
                  className="mt-2 h-16 w-full rounded-2xl border border-white/10 bg-ink-900 text-center font-mono text-3xl font-semibold uppercase tracking-[0.2em] text-ink-100 outline-none transition-colors placeholder:text-ink-600 focus:border-brand/60"
                  aria-describedby="pair-code-help"
                  data-testid="pair-code-input"
                />
                <p id="pair-code-help" className="mt-2 text-xs text-ink-400">
                  {codeFromQr ? 'Filled in from the QR code.' : 'Shown in the PC Agent window. Letters and digits, single use.'}
                </p>
              </div>

              {!session.isPaired && (
                <div>
                  <label htmlFor="device-name" className="flex items-center gap-2 text-sm font-semibold text-ink-200">
                    <Smartphone className="size-4 text-ink-300" aria-hidden /> Name for this phone
                  </label>
                  <input
                    id="device-name"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    maxLength={60}
                    className="mt-2 h-12 w-full rounded-xl border border-white/10 bg-ink-900 px-3.5 text-base text-ink-100 outline-none focus:border-brand/60"
                    data-testid="device-name-input"
                  />
                </div>
              )}

              {error && (
                <p className="flex items-start gap-2 rounded-xl bg-danger/[0.08] p-3 text-sm text-danger" role="alert" data-testid="pair-error">
                  <CircleX className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {error}
                </p>
              )}

              <Button type="submit" size="lg" className="w-full" loading={submitting} disabled={!complete || !android}>
                Pair
              </Button>
            </Card>

            <div className="flex animate-rise items-start gap-3 px-1 text-sm text-ink-300 [animation-delay:80ms]">
              <QrCode className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p>Scanning the QR code with the phone’s camera opens this page with the code filled in. In-page scanning needs HTTPS, which Phase 1 doesn’t use.</p>
            </div>
          </>
        )}

        {phase === 'waiting' && claim && <WaitingForPc claim={claim} onFinished={onFinished} />}

        {phase === 'done' && result && (
          <Card className="animate-rise text-center" data-testid="pair-result" data-status={result.status}>
            {result.status === 'confirmed' ? (
              <>
                <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl bg-online/10 text-online">
                  <CircleCheck className="size-7" aria-hidden />
                </div>
                <h2 className="text-lg font-semibold">Paired with {result.pc.name}</h2>
                <p className="mt-1 text-sm text-ink-300">It now appears in your devices with its live status.</p>
                <div className="mt-6 grid gap-2 sm:grid-cols-2">
                  <Button variant="secondary" onClick={reset}>
                    Pair another PC
                  </Button>
                  <Button onClick={() => navigate(result.pc.deviceId ? `/devices/${result.pc.deviceId}` : '/')}>View device</Button>
                </div>
              </>
            ) : (
              <>
                <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl bg-danger/10 text-danger">
                  <CircleX className="size-7" aria-hidden />
                </div>
                <h2 className="text-lg font-semibold">
                  {result.status === 'rejected' ? 'Pairing was rejected on the PC' : result.status === 'expired' ? 'Pairing timed out' : 'Pairing didn’t complete'}
                </h2>
                <p className="mt-1 text-sm text-ink-300">{result.message ?? 'The PC Agent will show a new code. Enter it to try again.'}</p>
                <Button className="mt-6 w-full" onClick={reset}>
                  Try again
                </Button>
              </>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
