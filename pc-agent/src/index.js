import { ForwardAgent } from './agent.js';
import { createAgentConfig, loadEnvFile } from './config/env.js';
import { createUiServer } from './local-server/ui-server.js';
import { createLogger } from './utils/logger.js';

loadEnvFile();
const config = createAgentConfig();
const logger = createLogger({ level: config.logLevel, name: 'agent' });
const args = new Set(process.argv.slice(2));

const agent = new ForwardAgent({ config, logger });

if (args.has('--reset')) {
  await agent.reset();
  logger.info(`Forgot this PC's pairing. Data dir: ${config.dataDir}. Run the agent again to pair.`);
  process.exit(0);
}

const ui = createUiServer({ agent, port: config.uiPort, logger });
const uiPort = await ui.start();
if (uiPort) {
  agent.uiUrl = `http://127.0.0.1:${uiPort}`;
  logger.info(`Agent page: ${agent.uiUrl}  (this PC only)`);
}

logger.info(`Forward PC Agent ${config.version} starting as "${config.deviceName}"`);
await agent.start();

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info(`Received ${signal}, stopping agent`);
  setTimeout(() => process.exit(1), 4000).unref();
  await agent.stop().catch(() => {});
  await ui.stop().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (error) => logger.error('Unhandled promise rejection', { error }));
