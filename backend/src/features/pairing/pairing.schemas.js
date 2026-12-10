import { z } from 'zod';
import { deviceNameSchema, networkSchema } from '../devices/device.schemas.js';

const secretSchema = z.string().regex(/^[A-Za-z0-9_-]{20,200}$/, 'Invalid secret');

export const createSessionSchema = z.object({
  deviceName: deviceNameSchema,
  // Random ID the PC Agent generated at install time; lets re-pairing keep the same device ID.
  installId: z.string().regex(/^[A-Za-z0-9_-]{22,64}$/, 'Invalid install ID'),
  agentVersion: z.string().trim().max(20).optional(),
  network: networkSchema.optional(),
});

export const sessionParamsSchema = z.object({
  sessionId: z.string().regex(/^pair_[A-Za-z0-9_-]{22}$/, 'Invalid session ID'),
});

export const claimParamsSchema = z.object({
  claimId: z.string().regex(/^claim_[A-Za-z0-9_-]{22}$/, 'Invalid claim ID'),
});

export const secretHeaderSchema = secretSchema;

export const confirmSchema = z.object({ approve: z.boolean() });

export const claimSchema = z.object({
  code: z.string().trim().min(4).max(20),
  deviceName: deviceNameSchema.optional().default('Android phone'),
});
