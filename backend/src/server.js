import { createConfig, loadEnvFile } from './config/env.js';
import { createHub } from './hub.js';
import { createLogger } from './shared/utils/logger.js';

loadEnvFile();
const config = createConfig();
const logger = createLogger({ level: config.logLevel, name: 'hub' });

const hub = await createHub({ config, logger });

try {
  const port = await hub.start();
  logger.info(`Forward hub listening on ${config.host}:${port} (all interfaces when 0.0.0.0) — API /api, Socket.IO /socket.io`);
  logger.info(`Hub ID ${hub.hubIdentity.hubId} · name "${config.hubName}"`);
} catch (error) {
  if (error.code === 'EADDRINUSE') {
    logger.error(`Port ${config.port} is already in use. Set PORT in backend/.env or stop the other process.`);
  } else {
    logger.error('Failed to start the hub', { error });
  }
  process.exit(1);
}

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Received ${signal}, shutting down`);
  const force = setTimeout(() => process.exit(1), 5000);
  force.unref();
  await hub.stop().catch((error) => logger.error('Error during shutdown', { error }));
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (error) => logger.error('Unhandled promise rejection', { error }));
