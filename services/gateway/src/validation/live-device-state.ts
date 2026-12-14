import { z } from 'zod';

/**
 * #23812 — L'ÉTAT DU TÉLÉPHONE publié avec une position en direct, et la SEULE
 * frontière qui en décide : la socket qui le reçoit ET la lecture d'une session
 * venue d'un autre nœud passent par ce schéma.
 *
 * Ce qui part est minimal par construction : la batterie est ARRONDIE au palier
 * de 5 % (le pourcent exact est une empreinte d'appareil inutile à l'affichage),
 * et `z.object` retire toute clé que le contrat ne nomme pas — un client bavard
 * ne fait voyager ni IMEI ni opérateur.
 */
export const LIVE_DEVICE_BATTERY_STEP = 5;

export const liveDeviceStateSchema = z.object({
  battery: z
    .number()
    .min(0)
    .max(100)
    .transform(value => Math.round(value / LIVE_DEVICE_BATTERY_STEP) * LIVE_DEVICE_BATTERY_STEP)
    .optional(),
  charging: z.boolean().optional(),
  network: z.enum(['wifi', 'cellular', 'offline']).optional(),
});

export type ServedLiveDeviceState = z.infer<typeof liveDeviceStateSchema>;

/** Rejuge un état reçu d'AILLEURS (pair de grappe) : invalide ⇒ absent. */
export function servedLiveDeviceState(raw: unknown): ServedLiveDeviceState | undefined {
  if (raw === undefined || raw === null) return undefined;
  const parsed = liveDeviceStateSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/**
 * La clé `device` n'est posée que si un état EXISTE : un partage sans état
 * garde la forme exacte d'avant #23812 sur le fil (#9223).
 */
export function withDevice<T extends object>(device: T | undefined): { readonly device?: T } {
  return device ? { device } : {};
}
