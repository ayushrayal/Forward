import { z } from 'zod';

// Printable names only: no control characters, trimmed, 1–60 chars.
export const deviceNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(60, 'Name must be 60 characters or fewer')
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), 'Name contains invalid characters');

export const deviceIdParamsSchema = z.object({
  id: z.string().regex(/^dev_[A-Za-z0-9_-]{22}$/, 'Invalid device ID'),
});

const ipv4 = z.string().regex(/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/, 'Invalid IPv4 address');

export const networkSchema = z.object({
  lanPort: z.number().int().min(1).max(65535),
  addresses: z
    .array(
      z.object({
        address: ipv4,
        interface: z.string().trim().max(80).optional().default(''),
      }),
    )
    .max(16),
});

export const renameDeviceSchema = z.object({ name: deviceNameSchema });

export const heartbeatSchema = z.object({ network: networkSchema.optional() }).default({});

export const directRouteVerifySchema = z.object({
  challenge: z.string().regex(/^[a-f0-9]{32}$/),
  proof: z.string().regex(/^[a-f0-9]{64}$/),
  url: z.string().max(200),
  latencyMs: z.number().int().min(0).max(120_000),
});
