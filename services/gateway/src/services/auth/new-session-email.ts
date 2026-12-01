/**
 * **Chaque nouvelle session ouverte prévient le titulaire par e-mail** (#21220,
 * décision porteur du 2026-12-01, #21192).
 *
 * L'e-mail « Nouvelle connexion » ne partait que pour un appareil INCONNU et
 * qu'aucun socket du compte n'était vivant : un voleur qui se connectait depuis
 * un navigateur déjà vu, pendant que le titulaire avait l'app ouverte, ne
 * déclenchait rien. Il part désormais à chaque session créée, quel que soit le
 * moyen (mot de passe, second facteur, lien magique, preuve d'adresse), sauf
 * l'inscription, dont la session est celle que la personne vient d'ouvrir.
 *
 * Ce module est le site UNIQUE d'envoi : les portes de connexion l'appellent
 * après la naissance de la session, sans l'attendre. La notification in-app et
 * le push restent l'affaire de `notify-new-device.ts` (appareil inconnu).
 *
 * Une rafale se regroupe sous un seuil de 5 minutes PAR COMPTE ET PAR
 * CONTEXTE (adresse, système, navigateur, appareil), sur une clé propre à cet
 * e-mail : les reconnexions d'un même appareil n'en font qu'un, mais la
 * connexion d'un AUTRE contexte dans la même fenêtre — celle d'un voleur qui
 * suit le titulaire de deux minutes — part quand même (audit #21220, C1). Il
 * ne consomme jamais le seuil des alertes de sécurité
 * (`notif:email:throttle:security:<id>`), donc ne fait taire aucune autre alerte.
 * Un envoi que le fournisseur refuse rend la fenêtre (C3).
 *
 * Ne lève jamais : une connexion valide n'échoue pas parce qu'un e-mail n'est
 * pas parti.
 */
import { createHash } from 'crypto';
import type { SessionLoginMethod } from '@meeshy/shared/utils/client-session';
import { signRevokeAllLinkToken } from './revoke-all-link-token';
import { revokeAllSessionsPageUrl } from '../../utils/email-secret-link';
import { RECIPIENT_LANG_SELECT, recipientLanguage, type RecipientLanguagePrefs } from '../../utils/recipient-language';
import { safeTimeZone } from '../../utils/time-zone-format';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'NewSessionEmail' });

export const NEW_SESSION_EMAIL_WINDOW_SECONDS = 300;

/** La durée au-delà de laquelle la première preuve d'adresse n'achève plus une inscription. */
export const REGISTRATION_PROOF_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Une preuve d'adresse qui ouvre une session est une CONNEXION, sauf quand elle
 * achève une inscription : première preuve d'un compte créé il y a moins de
 * 24 heures. Un compte ancien qui prouve son adresse pour la première fois
 * (porte `proven-password`) se connecte, et le titulaire en est prévenu (C2).
 */
export function addressProofIsLogin(params: {
  readonly alreadyVerified: boolean;
  readonly accountCreatedAt: Date | string | null | undefined;
  readonly now: Date;
}): boolean {
  if (params.alreadyVerified) return true;
  if (!params.accountCreatedAt) return true;
  const created = new Date(params.accountCreatedAt).getTime();
  if (Number.isNaN(created)) return true;
  return params.now.getTime() - created >= REGISTRATION_PROOF_WINDOW_MS;
}

const contextFingerprint = (context: NewSessionContext): string =>
  createHash('sha256')
    .update(JSON.stringify([
      context.ipAddress ?? '',
      context.deviceInfo?.os ?? '',
      context.deviceInfo?.browser ?? '',
      context.deviceInfo?.vendor ?? '',
      context.deviceInfo?.model ?? '',
    ]))
    .digest('hex')
    .slice(0, 16);

export const newSessionEmailThrottleKey = (context: NewSessionContext): string =>
  `auth:new-session-email:${context.userId}:${contextFingerprint(context)}`;

/**
 * Le modèle et le fabricant viennent d'un en-tête que l'appelant écrit
 * (`X-Meeshy-Device`) : dans un e-mail de sécurité officiel, « iPhone — allez
 * sur evil.co » serait un hameçon. Seuls lettres, chiffres, espaces et
 * `,()_+-` passent — ni point, ni barre, ni deux-points (C4).
 */
const declaredLabel = (value: string | null | undefined): string | null =>
  value ? value.replace(/[^\p{L}\p{N} ,()_+-]/gu, '').trim() || null : null;

type Recipient = RecipientLanguagePrefs & {
  readonly email?: string | null;
  readonly username?: string | null;
};

type LoginAlertPayload = {
  to: string;
  name: string;
  language?: string;
  deviceName: string | null;
  deviceOS: string | null;
  appOrBrowser: string | null;
  location: string | null;
  ip: string | null;
  loginTime: Date;
  timezone: string | null;
  latitude: null;
  longitude: null;
  previousDeviceName: null;
  previousLocation: null;
  previousLoginTime: null;
  revokeAllUrl: string;
};

export type NewSessionEmailDeps = {
  readonly users: { findUnique(args: { where: { id: string }; select: Record<string, true> }): Promise<Recipient | null> } | undefined;
  readonly email: { sendLoginAlertEmail(data: LoginAlertPayload): Promise<unknown> } | undefined;
  readonly throttle: {
    setnx(key: string, value: string, ttlSeconds?: number): Promise<boolean>;
    del(key: string): Promise<void>;
  };
  readonly jwtSecret: string;
  readonly now?: () => Date;
};

export type NewSessionContext = {
  readonly userId: string;
  readonly loginMethod: SessionLoginMethod;
  readonly deviceInfo: {
    readonly type?: string | null;
    readonly vendor?: string | null;
    readonly model?: string | null;
    readonly os?: string | null;
    readonly osVersion?: string | null;
    readonly browser?: string | null;
    readonly browserVersion?: string | null;
  } | null;
  readonly ipAddress: string | null;
  readonly geoData: {
    readonly country?: string | null;
    readonly countryName?: string | null;
    readonly city?: string | null;
    readonly location?: string | null;
    readonly timezone?: string | null;
  } | null;
};

export type NewSessionEmailVerdict = 'envoye' | 'regroupe' | 'inscription' | 'sans-adresse' | 'indisponible' | 'echec';

const withVersion = (name: string | null | undefined, version: string | null | undefined): string | null =>
  name ? (version ? `${name} ${version}` : name) : null;

function describeSession(context: NewSessionContext, loginTime: Date) {
  const device = context.deviceInfo;
  const geo = context.geoData;
  return {
    deviceName: [declaredLabel(device?.vendor), declaredLabel(device?.model)].filter(Boolean).join(' ') || null,
    deviceOS: withVersion(device?.os, device?.osVersion),
    appOrBrowser: withVersion(device?.browser, device?.browserVersion),
    location: geo?.location || [geo?.city, geo?.countryName].filter(Boolean).join(', ') || null,
    ip: context.ipAddress || null,
    loginTime,
    timezone: safeTimeZone(geo?.timezone),
    latitude: null,
    longitude: null,
    previousDeviceName: null,
    previousLocation: null,
    previousLoginTime: null,
  } as const;
}

const refused = (result: unknown): boolean =>
  typeof result === 'object' && result !== null && (result as { success?: unknown }).success === false;

async function deliver(deps: NewSessionEmailDeps, context: NewSessionContext): Promise<NewSessionEmailVerdict> {
  if (context.loginMethod === 'registration') return 'inscription';
  if (!deps.email || !deps.users) return 'indisponible';

  const user = await deps.users.findUnique({
    where: { id: context.userId },
    select: { email: true, username: true, ...RECIPIENT_LANG_SELECT },
  });
  if (!user?.email) return 'sans-adresse';

  const key = newSessionEmailThrottleKey(context);
  const first = await deps.throttle.setnx(key, '1', NEW_SESSION_EMAIL_WINDOW_SECONDS);
  if (!first) return 'regroupe';

  const revokeToken = signRevokeAllLinkToken({ userId: context.userId, jwtSecret: deps.jwtSecret });
  const result = await deps.email.sendLoginAlertEmail({
    to: user.email,
    name: user.username || 'User',
    language: recipientLanguage(user, 'fr'),
    ...describeSession(context, (deps.now ?? (() => new Date()))()),
    revokeAllUrl: revokeAllSessionsPageUrl(revokeToken),
  }).catch(async (error: unknown) => {
    await deps.throttle.del(key);
    throw error;
  });
  if (refused(result)) {
    await deps.throttle.del(key);
    logger.warn('New session email refused by provider', { userId: context.userId });
    return 'echec';
  }
  return 'envoye';
}

export async function sendNewSessionEmail(
  deps: NewSessionEmailDeps,
  context: NewSessionContext
): Promise<NewSessionEmailVerdict> {
  try {
    return await deliver(deps, context);
  } catch (error) {
    logger.error('New session email failed', { error, userId: context.userId });
    return 'echec';
  }
}
