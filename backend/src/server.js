import { createConfig, loadEnvFile } from './config/env.js';
import { createHub } from './hub.js';
import { createLogger } from './shared/utils/logger.js';

loadEnvFile();
const config = createConfig();
const logger = createLogger({ level: config.logLevel, name: 'hub' });

const hub = await createHub({ config, logger });

try {
  const port = await hub.start();
  const urls = hub.getFrontendUrls();
  logger.info(`Forward hub listening on http://${config.host}:${port} (API at /api, Socket.IO at /socket.io)`);
  logger.info(`Hub ID ${hub.hubIdentity.hubId} · name "${config.hubName}"`);
  if (urls.length) {
    logger.info(`Dashboard URLs for phones on this network: ${urls.join('  ')}`);
  } else {
    logger.warn('No LAN IPv4 address found. Connect this PC to Wi-Fi or the phone hotspot.');
  }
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
