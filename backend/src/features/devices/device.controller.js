import { sendSuccess } from '../../shared/http/api-response.js';

export function createDeviceController({ deviceService, reachabilityService }) {
  return {
    list(req, res) {
      const devices = deviceService.list();
      const online = devices.filter((d) => d.status === 'online').length;
      return sendSuccess(res, {
        message: 'Devices retrieved',
        data: { devices },
        meta: { total: devices.length, online, offline: devices.length - online, currentDeviceId: req.auth.device.id },
      });
    },

    me(req, res) {
      return sendSuccess(res, {
        message: 'Current device',
        data: { device: deviceService.getPublic(req.auth.device.id), credentialKind: req.auth.credential.kind },
      });
    },

    get(req, res) {
      return sendSuccess(res, { message: 'Device retrieved', data: { device: deviceService.getPublic(req.validated.params.id) } });
    },

    async rename(req, res) {
      const device = await deviceService.rename(req.validated.params.id, req.validated.body.name);
      return sendSuccess(res, { message: 'Device renamed', data: { device } });
    },

    async remove(req, res) {
      const { id } = req.validated.params;
      await deviceService.remove(id);
      return sendSuccess(res, { message: 'Device removed', data: { id, removedSelf: id === req.auth.device.id } });
    },

    async heartbeat(req, res) {
      const { device, credential } = req.auth;
      await deviceService.recordHeartbeat(device, credential, req.validated.body);
      return sendSuccess(res, {
        message: 'Heartbeat recorded',
        data: { device: deviceService.getPublic(device.id), serverTime: new Date().toISOString() },
      });
    },

    async probe(req, res) {
      const { id } = req.validated.params;
      const result = await reachabilityService.probe(id);
      return sendSuccess(res, { message: 'Reachability checked', data: { reachability: result, device: deviceService.getPublic(id) } });
    },

    directRouteChallenge(req, res) {
      const data = reachabilityService.createDirectRouteChallenge(req.validated.params.id, req.auth.device.id);
      return sendSuccess(res, { message: 'Direct-route challenge issued', data });
    },

    directRouteVerify(req, res) {
      const result = reachabilityService.verifyDirectRoute(req.validated.params.id, req.auth.device.id, req.validated.body);
      return sendSuccess(res, {
        message: result.verified ? 'This browser reached the PC directly' : 'A device answered, but it was not this PC',
        data: result,
      });
    },
  };
}
