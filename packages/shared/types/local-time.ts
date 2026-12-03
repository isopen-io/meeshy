/**
 * L'HEURE LOCALE D'UN AMI — « Il est 3 h 10 chez Awa » (#18739, TEL-03 du catalogue
 * `docs/specs/cercles/etat-du-telephone.md`). Même forme que la batterie (#14147), sans accord
 * supplémentaire : un fuseau n'expose ni position ni activité.
 *
 * 1. L'appareil rapporte son fuseau IANA, `PUT /me/device/time-zone { timeZone }`, au démarrage et à
 *    chaque changement (voyage, réglage) — jamais une position, jamais un décalage brut ;
 * 2. chaque Ami, Proche ou Sang autorisé (`device.localTime`) lit le fuseau par
 *    `GET /relations/local-times` et le reçoit en direct dans `user:<lecteur>` par
 *    `local-time:updated` ; l'annonce (SyncPill) n'accompagne un changement que quand il est
 *    « en conversation » avec l'émetteur ; `local-time:cleared` retire l'état ;
 * 3. le client n'affiche l'heure de l'autre que quand son décalage diffère du sien À L'INSTANT
 *    (`timeZonesDiffer`) : en-tête, fiche, profil. Aucun push, jamais un message de conversation ;
 * 4. la coupure globale de l'émetteur (`PUT /me/device/time-zone/settings`) efface tout chez tous.
 *
 * Les schémas DESCENDANTS tolèrent une annonce inconnue.
 * @see schema.prisma User.deviceTimeZone, User.localTimeSharingDisabledAt
 */
import { z } from 'zod';
import { canonicalTimeZone } from '../utils/local-time.js';

export const LOCAL_TIME_ANNOUNCEMENT_KINDS = ['changed'] as const;
export type LocalTimeAnnouncementKind = (typeof LOCAL_TIME_ANNOUNCEMENT_KINDS)[number];

const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const instant = z.iso.datetime({ offset: true });
const timeZone = z.string().max(64).refine((value) => canonicalTimeZone(value) !== null, { message: 'Fuseau inconnu' });

/** Le rapport de l'appareil : un fuseau IANA reconnu, et rien d'autre. */
export const localTimeReportSchema = z.object({ timeZone }).strict();
export type LocalTimeReport = z.infer<typeof localTimeReportSchema>;

export const localTimeAnnouncementSchema = z.object({ kind: z.enum(LOCAL_TIME_ANNOUNCEMENT_KINDS), at: instant });
export type LocalTimeAnnouncement = { readonly kind: LocalTimeAnnouncementKind; readonly at: string };

export const localTimeStateSchema = z.object({ userId: objectId, timeZone: z.string().min(1).max(64) });
export type LocalTimeState = { readonly userId: string; readonly timeZone: string };

const tolerantAnnouncement = localTimeAnnouncementSchema.optional().catch(undefined);

/** `local-time:updated` — à un lecteur autorisé, dans `user:<lecteur>`. */
export const localTimeUpdatedEventDataSchema = z.object({ userId: objectId, state: localTimeStateSchema, announcement: tolerantAnnouncement });
export type LocalTimeUpdatedEventData = { readonly userId: string; readonly state: LocalTimeState; readonly announcement?: LocalTimeAnnouncement };

/** `local-time:cleared` — le fuseau ne vous est plus servi : l'heure disparaît. */
export const localTimeClearedEventDataSchema = z.object({ userId: objectId });
export type LocalTimeClearedEventData = { readonly userId: string };

export const localTimeSnapshotSchema = z.object({ items: z.array(localTimeStateSchema) });
export type LocalTimeSnapshot = { readonly items: readonly LocalTimeState[] };

/** L'accusé d'un rapport : le fuseau tel qu'il est rangé (sa forme canonique). */
export type LocalTimeAck = { readonly timeZone: string };

/** Réglage GLOBAL de l'émetteur : partager mon heure locale (coupé = personne ne la voit). */
export const localTimeEmitterSettingsUpdateSchema = z.object({ sharingEnabled: z.boolean() }).strict();
export type LocalTimeEmitterSettings = { readonly sharingEnabled: boolean };
