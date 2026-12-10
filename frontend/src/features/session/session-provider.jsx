import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { apiRequest } from '../../lib/api-client.js';
import { loadIdentity, loadSelectedDeviceId, saveIdentity, saveSelectedDeviceId } from '../../lib/device-storage.js';
import { SessionContext } from './session-context.js';

const UNPAIRED_NOTICE = 'This browser is no longer paired with the hub (it was removed or its credential was replaced). Pair again to continue.';

function upsert(list, device) {
  const index = list.findIndex((d) => d.id === device.id);
  if (index === -1) return [...list, device];
  const next = list.slice();
  next[index] = device;
  return next;
}

/**
 * Owns everything live: this browser's identity, the device list, the Socket.IO link to
 * the hub and the heartbeat that keeps this phone "online". All data comes from the hub;
 * nothing here is simulated.
 */
export function SessionProvider({ children }) {
  const [identity, setIdentity] = useState(() => loadIdentity());
  const [meFallback, setMeFallback] = useState(null);
  const [credentialKind, setCredentialKind] = useState(null);
  const [devices, setDevices] = useState([]);
  const [loadState, setLoadState] = useState(() => (loadIdentity() ? 'loading' : 'ready'));
  const [loadError, setLoadError] = useState(null);
  const [hub, setHub] = useState({ status: 'checking', info: null, checkedAt: null });
  const [socketStatus, setSocketStatus] = useState('idle');
  const [hubConfig, setHubConfig] = useState(null);
  const [notice, setNotice] = useState(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState(() => loadSelectedDeviceId());
  const socketRef = useRef(null);

  const token = identity?.token ?? null;

  const signOutLocal = useCallback((message) => {
    saveIdentity(null);
    setIdentity(null);
    setMeFallback(null);
    setCredentialKind(null);
    setDevices([]);
    setSocketStatus('idle');
    setLoadState('ready');
    if (message) setNotice(message);
  }, []);

  const checkHub = useCallback(
    () =>
      apiRequest('/health', { timeoutMs: 4000 }).then(
        ({ data }) => {
          setHub({ status: 'reachable', info: data, checkedAt: Date.now() });
          return true;
        },
        () => {
          setHub((previous) => ({ ...previous, status: 'unreachable', checkedAt: Date.now() }));
          return false;
        },
      ),
    [],
  );

  // Hub health: checked on load, then every 5 s while the live socket isn't connected.
  useEffect(() => {
    checkHub();
    const timer = setInterval(() => {
      if (!socketRef.current?.connected) checkHub();
    }, 5000);
    return () => clearInterval(timer);
  }, [checkHub]);

  const refresh = useCallback(() => {
    if (!token) return Promise.resolve();
    return Promise.all([apiRequest('/devices/me', { token }), apiRequest('/devices', { token })]).then(
      ([meResponse, listResponse]) => {
        setMeFallback(meResponse.data.device);
        setCredentialKind(meResponse.data.credentialKind);
        setDevices(listResponse.data.devices);
        setLoadError(null);
        setLoadState('ready');
      },
      (error) => {
        if (error.status === 401) {
          signOutLocal(UNPAIRED_NOTICE);
          return;
        }
        setLoadError(error.message);
        setLoadState((state) => (state === 'ready' ? 'ready' : 'error'));
      },
    );
  }, [token, signOutLocal]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Live connection + heartbeat.
  useEffect(() => {
    if (!token) return undefined;
    const socket = io({
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    });
    socketRef.current = socket;
    let heartbeat = null;
    const beat = () => {
      if (socket.connected) socket.emit('device:heartbeat', {});
    };

    socket.on('connect', () => {
      setSocketStatus('connected');
      setHub((previous) => ({ ...previous, status: 'reachable', checkedAt: Date.now() }));
    });
    socket.on('disconnect', () => setSocketStatus('reconnecting'));
    socket.on('connect_error', (error) => {
      if (error.message === 'unauthorized') {
        socket.disconnect();
        signOutLocal(UNPAIRED_NOTICE);
      } else {
        setSocketStatus('reconnecting');
      }
    });
    socket.on('hub:config', (config) => {
      setHubConfig(config);
      clearInterval(heartbeat);
      heartbeat = setInterval(beat, config.heartbeatIntervalMs);
    });
    socket.on('devices:snapshot', ({ devices: list }) => {
      setDevices(list);
      setLoadState('ready');
    });
    socket.on('device:updated', (device) => setDevices((list) => upsert(list, device)));
    socket.on('device:removed', ({ id }) => setDevices((list) => list.filter((d) => d.id !== id)));
    socket.on('session:revoked', ({ reason } = {}) => signOutLocal(reason || UNPAIRED_NOTICE));

    // Mobile browsers pause timers in the background; catch up as soon as the tab is visible.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (socket.connected) beat();
      else socket.connect();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', onVisible);
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, signOutLocal]);

  const savePairing = useCallback(({ deviceId, deviceToken }) => {
    const next = { deviceId, token: deviceToken };
    saveIdentity(next);
    setNotice(null);
    setLoadState('loading');
    setSocketStatus('idle');
    setIdentity(next);
  }, []);

  const me = useMemo(
    () => (identity ? (devices.find((d) => d.id === identity.deviceId) ?? meFallback) : null),
    [identity, devices, meFallback],
  );

  const signOut = useCallback(async () => {
    if (!token || !me) return signOutLocal();
    // A PC browser only signs itself out; a phone unpairs itself entirely.
    if (me.type === 'windows' && credentialKind === 'browser') {
      await apiRequest('/auth/session', { method: 'DELETE', token });
      return signOutLocal('This browser has been signed out.');
    }
    await apiRequest(`/devices/${me.id}`, { method: 'DELETE', token });
    return signOutLocal('This phone has been unpaired.');
  }, [token, me, credentialKind, signOutLocal]);

  const removeDevice = useCallback(
    async (id) => {
      await apiRequest(`/devices/${id}`, { method: 'DELETE', token });
      if (id === identity?.deviceId) signOutLocal('This device has been unpaired.');
      else setDevices((list) => list.filter((d) => d.id !== id));
    },
    [token, identity, signOutLocal],
  );

  const renameDevice = useCallback(
    async (id, name) => {
      const { data } = await apiRequest(`/devices/${id}`, { method: 'PATCH', token, body: { name } });
      setDevices((list) => upsert(list, data.device));
      return data.device;
    },
    [token],
  );

  const probeDevice = useCallback(
    async (id) => {
      const { data } = await apiRequest(`/devices/${id}/probe`, { method: 'POST', token, timeoutMs: 15_000 });
      setDevices((list) => upsert(list, data.device));
      return data.reachability;
    },
    [token],
  );

  /** Browser → PC direct check: can THIS phone reach the PC Agent's LAN address right now? */
  const testDirectRoute = useCallback(
    async (id) => {
      const { data: challenge } = await apiRequest(`/devices/${id}/direct-route/challenge`, { method: 'POST', token });
      const failures = [];
      for (const base of challenge.candidates) {
        const started = performance.now();
        try {
          const response = await fetch(`${base}/forward/ping?challenge=${challenge.challenge}`, {
            signal: AbortSignal.timeout(challenge.timeoutMs),
            mode: 'cors',
            cache: 'no-store',
          });
          const body = await response.json();
          const latencyMs = Math.round(performance.now() - started);
          if (body?.service === 'forward-agent' && body.proof) {
            const { data } = await apiRequest(`/devices/${id}/direct-route/verify`, {
              method: 'POST',
              token,
              body: { challenge: challenge.challenge, proof: body.proof, url: base, latencyMs },
            });
            return { ...data, failures };
          }
          failures.push(`${base}: answered without a valid proof`);
        } catch (error) {
          failures.push(`${base}: ${error?.name === 'TimeoutError' ? 'timed out' : 'blocked or unreachable'}`);
        }
      }
      return { verified: false, failures, checkedAt: new Date().toISOString() };
    },
    [token],
  );

  const selectDevice = useCallback((id) => {
    saveSelectedDeviceId(id);
    setSelectedDeviceId(id);
  }, []);

  const value = useMemo(
    () => ({
      identity,
      isPaired: Boolean(identity),
      me,
      credentialKind,
      devices,
      loadState,
      loadError,
      hub,
      hubConfig,
      socketStatus: identity && socketStatus === 'idle' ? 'connecting' : socketStatus,
      notice,
      selectedDeviceId: devices.some((d) => d.id === selectedDeviceId) ? selectedDeviceId : null,
      dismissNotice: () => setNotice(null),
      refresh,
      checkHub,
      savePairing,
      signOut,
      removeDevice,
      renameDevice,
      probeDevice,
      testDirectRoute,
      selectDevice,
    }),
    [
      identity,
      me,
      credentialKind,
      devices,
      loadState,
      loadError,
      hub,
      hubConfig,
      socketStatus,
      notice,
      selectedDeviceId,
      refresh,
      checkHub,
      savePairing,
      signOut,
      removeDevice,
      renameDevice,
      probeDevice,
      testDirectRoute,
      selectDevice,
    ],
  );

  return <SessionContext value={value}>{children}</SessionContext>;
}
