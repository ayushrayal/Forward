import { Bonjour } from 'bonjour-service';

/**
 * Advertises the hub as _forward-hub._tcp.local so PC Agents on the same LAN can find it
 * without typing an IP. mDNS is best-effort: Android hotspots and some routers block
 * multicast between clients, which is why agents also accept FORWARD_HUB_URL and
 * remember the last hub address that worked.
 */
export function startMdnsAdvertiser({ config, hubIdentity, port, logger }) {
  if (!config.mdns.enabled) {
    logger.info('mDNS advertising disabled (MDNS_ENABLED=false)');
    return { stop: async () => {} };
  }
  let bonjour;
  try {
    bonjour = new Bonjour({}, (error) => logger.warn('mDNS error (discovery may be unavailable)', { error }));
    const service = bonjour.publish({
      name: `Forward Hub (${config.hubName})`.slice(0, 63),
      type: config.mdns.serviceType,
      protocol: 'tcp',
      port,
      txt: { hubid: hubIdentity.hubId, v: config.version, api: '1' },
    });
    service.on?.('error', (error) => logger.warn('mDNS publish error', { error }));
    logger.info(`Advertising _${config.mdns.serviceType}._tcp on port ${port} via mDNS`);
  } catch (error) {
    logger.warn('Could not start mDNS advertising; agents will need FORWARD_HUB_URL', { error });
    return { stop: async () => {} };
  }
  return {
    stop: () =>
      new Promise((resolve) => {
        try {
          bonjour.unpublishAll(() => bonjour.destroy(() => resolve()));
          setTimeout(resolve, 1000).unref?.();
        } catch {
          resolve();
        }
      }),
  };
}
