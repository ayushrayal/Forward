import { io } from 'socket.io-client';

/**
 * Persistent Socket.IO connection to the hub with heartbeats and network-change reports.
 * Calls back on status changes so the agent can surface them in the terminal and UI.
 */
export function connectToHub({ url, token, getNetwork, networkCheckIntervalMs, logger, onStatus, onRevoked, onHubNetwork = () => {} }) {
  const socket = io(url, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
    timeout: 8000,
  });

  let heartbeatTimer = null;
  let networkTimer = null;
  let lastNetworkKey = '';
  let heartbeatIntervalMs = 15_000;
  let disconnectedSince = null;

  const networkKey = (network) => `${network.lanPort}|${network.addresses.map((a) => a.address).join(',')}`;

  const sendHeartbeat = () => {
    const network = getNetwork();
    lastNetworkKey = networkKey(network);
    socket.timeout(5000).emit('device:heartbeat', { network }, (error, reply) => {
      if (error) logger.debug('Heartbeat not acknowledged in time');
      else if (!reply?.ok) logger.warn('Hub rejected heartbeat', { reply });
    });
  };

  const startTimers = () => {
    stopTimers();
    heartbeatTimer = setInterval(sendHeartbeat, heartbeatIntervalMs);
    networkTimer = setInterval(() => {
      const network = getNetwork();
      const key = networkKey(network);
      if (key !== lastNetworkKey) {
        lastNetworkKey = key;
        logger.info(`LAN address changed → ${network.addresses.map((a) => a.address).join(', ') || 'none'}`);
        socket.emit('agent:network', { network });
      }
    }, networkCheckIntervalMs);
  };

  const stopTimers = () => {
    clearInterval(heartbeatTimer);
    clearInterval(networkTimer);
    heartbeatTimer = null;
    networkTimer = null;
  };

  socket.on('hub:config', (config) => {
    heartbeatIntervalMs = config.heartbeatIntervalMs;
    startTimers();
  });

  socket.on('connect', () => {
    disconnectedSince = null;
    onStatus({ status: 'connected', url });
    sendHeartbeat();
  });

  socket.on('disconnect', (reason) => {
    stopTimers();
    disconnectedSince ??= Date.now();
    onStatus({ status: 'disconnected', url, reason });
  });

  socket.on('connect_error', (error) => {
    if (error.message === 'unauthorized') {
      socket.disconnect();
      onRevoked('The hub no longer recognises this PC (it was removed or re-paired elsewhere).');
      return;
    }
    disconnectedSince ??= Date.now();
    onStatus({ status: 'reconnecting', url, reason: error.message, disconnectedSince });
  });

  // The hub PC's own address changed (e.g. it moved to the phone hotspot).
  socket.on('hub:network', (info) => {
    if (info && Array.isArray(info.frontendUrls)) onHubNetwork(info);
  });

  socket.on('session:revoked', ({ reason } = {}) => {
    socket.disconnect();
    onRevoked(reason || 'This PC was unpaired.');
  });

  return {
    socket,
    /** Sends the current LAN addresses now (called when this PC's network changes). */
    reportNetwork() {
      const network = getNetwork();
      lastNetworkKey = networkKey(network);
      if (socket.connected) socket.emit('agent:network', { network });
    },
    get disconnectedSince() {
      return disconnectedSince;
    },
    close() {
      stopTimers();
      socket.removeAllListeners();
      socket.disconnect();
    },
  };
}
