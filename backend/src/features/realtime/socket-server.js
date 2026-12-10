import { Server } from 'socket.io';
import { formatZodIssues } from '../../shared/middleware/validate.js';
import { heartbeatSchema, networkSchema } from '../devices/device.schemas.js';

export const SOCKET_EVENTS = Object.freeze({
  // server → client
  HUB_CONFIG: 'hub:config',
  DEVICES_SNAPSHOT: 'devices:snapshot',
  DEVICE_UPDATED: 'device:updated',
  DEVICE_REMOVED: 'device:removed',
  SESSION_REVOKED: 'session:revoked',
  // client → server
  HEARTBEAT: 'device:heartbeat',
  AGENT_NETWORK: 'agent:network',
});

const PAIRED_ROOM = 'paired';

/**
 * Socket.IO layer. Every socket must present a paired-device token in the handshake
 * (`auth: { token }`); unauthenticated sockets are refused before connecting.
 */
export function createSocketServer({ httpServer, config, deviceService, isOriginAllowed, hubIdentity, logger }) {
  const io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => callback(null, isOriginAllowed(origin)),
      methods: ['GET', 'POST'],
    },
    allowRequest: (req, callback) => callback(null, isOriginAllowed(req.headers.origin)),
    pingInterval: 10_000,
    pingTimeout: 8_000,
    maxHttpBufferSize: 64 * 1024, // Phase 1 sends small JSON only; no file payloads.
  });

  io.use((socket, next) => {
    const auth = deviceService.authenticate(socket.handshake.auth?.token);
    if (!auth) {
      const error = new Error('unauthorized');
      error.data = { code: 'UNAUTHORIZED', message: 'Device credential is invalid or has been revoked' };
      return next(error);
    }
    socket.data.deviceId = auth.device.id;
    socket.data.credentialId = auth.credential.id;
    socket.data.credentialKind = auth.credential.kind;
    return next();
  });

  const currentAuth = (socket) => {
    const device = deviceService.getRaw(socket.data.deviceId);
    const credential = device?.credentials.find((c) => c.id === socket.data.credentialId);
    return device && credential ? { device, credential } : null;
  };

  io.on('connection', (socket) => {
    const auth = currentAuth(socket);
    if (!auth) return socket.disconnect(true);
    const { device, credential } = auth;
    const countsForPresence = deviceService.countsForPresence(device, credential);

    socket.join(PAIRED_ROOM);
    socket.join(`device:${device.id}`);
    logger.info('Socket connected', { deviceId: device.id, kind: credential.kind });

    socket.emit(SOCKET_EVENTS.HUB_CONFIG, {
      hubId: hubIdentity.hubId,
      hubName: config.hubName,
      deviceId: device.id,
      heartbeatIntervalMs: config.presence.heartbeatIntervalMs,
      heartbeatTimeoutMs: config.presence.heartbeatTimeoutMs,
      serverTime: new Date().toISOString(),
    });
    if (countsForPresence) {
      deviceService.presence.attach(device.id, socket.id);
      deviceService.recordHeartbeat(device, credential).catch(() => {});
    }
    socket.emit(SOCKET_EVENTS.DEVICES_SNAPSHOT, { devices: deviceService.list() });

    socket.on(SOCKET_EVENTS.HEARTBEAT, async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const current = currentAuth(socket);
      if (!current) return reply({ ok: false, error: 'revoked' });
      const parsed = heartbeatSchema.safeParse(payload ?? {});
      if (!parsed.success) return reply({ ok: false, errors: formatZodIssues(parsed.error.issues) });
      try {
        await deviceService.recordHeartbeat(current.device, current.credential, parsed.data);
        return reply({ ok: true, serverTime: new Date().toISOString() });
      } catch (error) {
        logger.warn('Heartbeat handling failed', { error });
        return reply({ ok: false, error: 'internal' });
      }
    });

    socket.on(SOCKET_EVENTS.AGENT_NETWORK, async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const current = currentAuth(socket);
      if (!current || current.credential.kind !== 'agent') return reply({ ok: false, error: 'forbidden' });
      const parsed = networkSchema.safeParse(payload?.network);
      if (!parsed.success) return reply({ ok: false, errors: formatZodIssues(parsed.error.issues) });
      const changed = await deviceService.updateNetwork(current.device.id, parsed.data);
      return reply({ ok: true, changed });
    });

    socket.on('disconnect', (reason) => {
      if (countsForPresence) deviceService.presence.detach(device.id, socket.id);
      logger.info('Socket disconnected', { deviceId: device.id, reason });
    });
  });

  const onUpdated = (publicDevice) => io.to(PAIRED_ROOM).emit(SOCKET_EVENTS.DEVICE_UPDATED, publicDevice);
  const onRemoved = ({ id }) => io.to(PAIRED_ROOM).emit(SOCKET_EVENTS.DEVICE_REMOVED, { id });
  const onRevoked = ({ deviceId, credentialIds }) => {
    const revoked = new Set(credentialIds);
    for (const socket of io.of('/').sockets.values()) {
      if (socket.data.deviceId === deviceId && revoked.has(socket.data.credentialId)) {
        socket.emit(SOCKET_EVENTS.SESSION_REVOKED, { reason: 'This device was unpaired or its credential was replaced.' });
        socket.disconnect(true);
      }
    }
  };
  deviceService.on('device:updated', onUpdated);
  deviceService.on('device:removed', onRemoved);
  deviceService.on('credentials:revoked', onRevoked);

  return {
    io,
    close: () =>
      new Promise((resolve) => {
        deviceService.off('device:updated', onUpdated);
        deviceService.off('device:removed', onRemoved);
        deviceService.off('credentials:revoked', onRevoked);
        io.close(() => resolve());
      }),
  };
}
