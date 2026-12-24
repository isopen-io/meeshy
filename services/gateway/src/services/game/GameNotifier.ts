/**
 * LES NOTIFICATIONS DU JEU (#9490) — invitation de duo reçue, duo accepté, résultat de
 * la semaine de ligue, étape de saison atteinte, début de plage de la mission personnelle du
 * jour (#9539). La LOI (les cinq types, le plafond, la phrase d'un résultat de ligue) vient de
 * `@meeshy/shared/utils/game/notifications` ; les textes, du catalogue de notifications (huit
 * langues) ; ce service décide SI et À QUI.
 *
 * Règles, toutes gardées par `__tests__/GameNotifier.test.ts` :
 *  - **au plus DEUX notifications de jeu par jour et par destinataire**, le jour de SON fuseau
 *    (décision porteur 2026-11-10, #17368) : deux créneaux, chacun pris par `SET NX EX`
 *    (`CacheStore.setnx` — Redis, ou sa `Map` en mémoire). Un verrou qui ne répond pas FERME :
 *    on ne notifie pas quand on ne sait pas compter. **L'action d'un autre (les duos) et un
 *    exploit (coupe ou montée de ligue) en SORTENT** (`countsAgainstGameDailyCap`) : ils ne se
 *    comptent pas et ne prennent aucun créneau. La mission du jour compte ;
 *  - **un événement ne s'annonce qu'une fois** (une clé par duo, par semaine de ligue, par
 *    étape) : rejouer un règlement interrompu ne notifie pas deux fois ;
 *  - **« Jeu masqué » ne notifie rien** : tout est compté, rien n'est montré. Une préférence
 *    `notification.gameEnabled` à `false` non plus — et elle se lit AVANT le plafond du jour,
 *    pour qu'un compte qui a coupé « Jeu » ne consomme pas un créneau qu'il ne verra jamais ;
 *  - **l'annonce de la mission du jour dit la Flamme** dès deux jours (#20575, `missionWindowKey`) : la
 *    hauteur SERVIE (`servedFlameDays`), jamais la colonne brute — une Flamme éteinte ne se dit pas ;
 *  - **le cadrage est dans la langue du destinataire** (`recipientLanguage` : la descente du
 *    Prisme, jamais `systemLanguage` seul) ;
 *  - **la charge ne dit que ce que le destinataire sait déjà de LUI** : un duo nomme l'AMI
 *    (ils se connaissent), la ligue et la saison ne nomment personne — jamais un pseudonyme,
 *    un compte, un rang, une heure d'activité, ni « X t'a dépassé » (conformité A-6, B-5).
 *
 * Jamais d'erreur vers l'appelant : une notification est une CONSÉQUENCE d'un geste de jeu,
 * elle ne le retient ni ne le défait. Le résultat dit ce qui s'est passé, pour les tests et
 * le journal.
 */

import { createHash } from 'node:crypto';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { NotificationType } from '@meeshy/shared/types/notification';
import { NOTIFICATION_PREFERENCE_DEFAULTS } from '@meeshy/shared/types/preferences';
import {
  GAME_NOTIFICATION_DAILY_CAP,
  countsAgainstGameDailyCap,
  gameLeagueResultKey,
  isGameLeagueExploit,
  flameEveningReminderDue,
  missionWindowKey,
  photoMomentNotificationKey,
} from '@meeshy/shared/utils/game/notifications';
import { flameStatus } from '@meeshy/shared/utils/game/flame';
import { personalMissionActivity } from '@meeshy/shared/utils/game/personal-mission';
import { personalMissionPhrase } from '@meeshy/shared/utils/game/personal-mission-copy';
import { flamePauseOf, isFlamePausedOn } from '@meeshy/shared/utils/game/flame-pause';
import type { LeagueKey } from '@meeshy/shared/utils/game/league';
import { notificationString, type NotificationStringKey } from '@meeshy/shared/utils/notification-strings';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { getCacheStore } from '../CacheStore';
import { isInDndNow } from '../notifications/dndClock';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import type { NotificationService } from '../notifications/NotificationService';
import { FLAME_USER_SELECT, flameFactsOf, servedFlameDays, type FlameFacts } from './FlameService';
import { GameProfileService } from './GameProfileService';
import { dayKeyOf, effectiveZone, minuteOfDayInTimezone } from './gameClock';

const log = enhancedLogger.child({ module: 'GameNotifier' });

/** Combien de temps un événement annoncé se retient : le rejeu d'un règlement se fait en heures, jamais en semaines. */
const ONCE_TTL_SECONDS = 14 * 24 * 3600;
/** Le jour de plafond expire seul, deux jours plus tard — jamais de ligne à nettoyer. */
const DAY_TTL_SECONDS = 2 * 24 * 3600;

export type GameNotificationEvent =
  | { readonly kind: 'duo-invited'; readonly recipientId: string; readonly actorId: string; readonly duoId: string; readonly weekKey: string }
  | { readonly kind: 'duo-accepted'; readonly recipientId: string; readonly actorId: string; readonly duoId: string; readonly weekKey: string }
  | {
      readonly kind: 'league-result';
      readonly recipientId: string;
      readonly weekKey: string;
      readonly league: LeagueKey;
      readonly nextLeague: LeagueKey;
      readonly zone: 'promotion' | 'safe' | 'relegation';
      readonly cup: 'gold' | 'silver' | 'bronze' | null;
    }
  | { readonly kind: 'season-step'; readonly recipientId: string; readonly season: number; readonly step: number; readonly completed: boolean }
  | {
      /** La plage de la mission personnelle du jour vient de s'ouvrir (#9539). */
      readonly kind: 'mission-window';
      readonly recipientId: string;
      readonly missionId: string;
      readonly dayKey: string;
      readonly templateKey: string;
      readonly startsAt: Date;
      readonly endsAt: Date;
    }
  | {
      /**
       * Des étapes franchies app fermée peuvent rejoindre le carnet (#10175) : le résumé groupé des étapes ni
       * présentées ni notifiées (`photoAlertDigest`), le jour LOCAL du destinataire.
       */
      readonly kind: 'photo-moment';
      readonly recipientId: string;
      readonly stepIds: readonly string[];
      readonly dayKey: string;
    }
  | {
      /**
       * Le rappel du soir (#17368, #20612) : une Flamme de trois jours ou plus n'a reçu aucun geste aujourd'hui.
       * `dayKey` est le jour LOCAL du destinataire : une seule annonce par jour. Relu à l'envoi par la loi partagée.
       */
      readonly kind: 'flame-evening';
      readonly recipientId: string;
      readonly dayKey: string;
    };

export type GameNotifyResult =
  | 'sent'
  | 'skipped:no-notifier'
  | 'skipped:unknown-recipient'
  | 'skipped:unknown-actor'
  | 'skipped:game-hidden'
  | 'skipped:flame-paused'
  | 'skipped:not-due'
  | 'skipped:opted-out'
  | 'skipped:duplicate'
  | 'skipped:daily-cap'
  | 'skipped:declined'
  | 'failed';

export type GameNotificationThrottle = {
  setnx(key: string, value: string, ttlSeconds?: number): Promise<boolean>;
  /** Rend le créneau du jour quand la notification n'a pas été créée (refus, panne). */
  del?(key: string): Promise<void>;
};

type Notifier = Pick<NotificationService, 'createNotification'>;

export type GameNotifierDeps = {
  /** Résolu à CHAQUE envoi : le service vivant s'enregistre après la construction des routes. */
  readonly notifications?: () => Notifier | undefined;
  readonly throttle?: GameNotificationThrottle;
  readonly profile?: Pick<GameProfileService, 'settings'>;
};

type Plan = {
  readonly type: NotificationType;
  readonly priority: 'low' | 'normal';
  readonly onceKey: string;
  readonly collapseId: string;
  /** Compte-t-elle contre le plafond de deux notifications de jeu par jour ? (Les duos et les exploits : non.) */
  readonly capped: boolean;
  /**
   * Un créneau du jour déjà pris la DIFFÈRE au lieu de la taire (le push photo, § 5.16.4) : sa clé « une seule
   * fois » se rend, et la prochaine fenêtre permise la reprend. Les autres notifications plafonnées se taisent.
   */
  readonly deferrable?: boolean;
  /** Un RAPPEL (la plage du Rêve, le soir de la Flamme) : il se tait un jour où la Flamme est en veille (#17372). Résultats et gestes d'autrui partent. */
  readonly reminder?: boolean;
  /**
   * Relu à l'ENVOI, sur le compte tel qu'il est à cet instant : le rappel du soir se tait si le geste du jour a
   * été fait entre le passage du job et l'envoi, ou si 21 h a sonné. Lu AVANT la clé « une seule fois » : un
   * rappel qui n'était pas dû ne brûle pas son jour.
   */
  readonly due?: (facts: FlameFacts, minuteOfDay: number) => boolean;
  /**
   * `flameDays` : la hauteur de la Flamme telle que le bloc `game` la sert (0 éteinte), le jour du fuseau du
   * destinataire. Seule l'annonce de la mission du jour la dit (#20575).
   */
  readonly content: (lang: string, timezone: string | null, flameDays: number) => string;
  readonly metadata: Record<string, unknown>;
  readonly actorId?: string;
};

const ROUTE = 'progression' as const;

const outcomeOf = (zone: 'promotion' | 'safe' | 'relegation') => (zone === 'promotion' ? 'promoted' : zone === 'relegation' ? 'relegated' : 'stayed');

const text = (lang: string, key: NotificationStringKey, count?: number): string =>
  notificationString(lang, key, count === undefined ? {} : { count });

/** L'heure d'une borne de plage, dans la langue ET le fuseau du destinataire (« 18:00 », « 6:00 PM »). */
function clockLabel(instant: Date, lang: string, timezone: string | null): string {
  const options: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', timeZone: effectiveZone(timezone) };
  try {
    return new Intl.DateTimeFormat(lang, options).format(instant);
  } catch {
    return new Intl.DateTimeFormat('en', options).format(instant);
  }
}

/** L'empreinte d'un résumé : le même ensemble d'étapes, quel que soit l'ordre, est le même événement. */
const digestFingerprint = (stepIds: readonly string[]): string =>
  createHash('sha256').update([...new Set(stepIds)].sort().join('|')).digest('hex').slice(0, 16);

function planOf(event: GameNotificationEvent): Plan {
  switch (event.kind) {
    case 'duo-invited':
      return {
        type: 'game_duo_invited',
        priority: 'normal',
        onceKey: `duo-invited:${event.duoId}`,
        collapseId: `game-duo-${event.duoId}`,
        capped: countsAgainstGameDailyCap('game_duo_invited'),
        content: (lang) => text(lang, 'game.duoInvitedBody'),
        metadata: { action: 'view_details', route: ROUTE, gameSection: 'duo', duoId: event.duoId, weekKey: event.weekKey },
        actorId: event.actorId,
      };
    case 'duo-accepted':
      return {
        type: 'game_duo_accepted',
        priority: 'normal',
        onceKey: `duo-accepted:${event.duoId}`,
        collapseId: `game-duo-${event.duoId}`,
        capped: countsAgainstGameDailyCap('game_duo_accepted'),
        content: (lang) => text(lang, 'game.duoAcceptedBody'),
        metadata: { action: 'view_details', route: ROUTE, gameSection: 'duo', duoId: event.duoId, weekKey: event.weekKey },
        actorId: event.actorId,
      };
    case 'league-result':
      return {
        type: 'game_league_result',
        priority: 'low',
        onceKey: `league:${event.weekKey}`,
        collapseId: 'game-league-result',
        capped: countsAgainstGameDailyCap('game_league_result', { exploit: isGameLeagueExploit(event) }),
        content: (lang) => text(lang, gameLeagueResultKey({ zone: event.zone, cup: event.cup })),
        metadata: {
          action: 'view_details',
          route: ROUTE,
          gameSection: 'league',
          weekKey: event.weekKey,
          league: event.league,
          outcome: outcomeOf(event.zone),
          cup: event.cup,
        },
      };
    case 'season-step':
      return {
        type: 'game_season_step',
        priority: 'low',
        onceKey: `season:${event.season}:${event.step}`,
        collapseId: 'game-season-step',
        capped: countsAgainstGameDailyCap('game_season_step'),
        content: (lang) => (event.completed ? text(lang, 'game.seasonDone') : text(lang, 'game.seasonStep', event.step)),
        metadata: { action: 'view_details', route: ROUTE, gameSection: 'season', season: event.season, step: event.step, completed: event.completed },
      };
    case 'mission-window':
      return {
        type: 'game_mission_window',
        priority: 'normal',
        onceKey: `mission-window:${event.missionId}`,
        collapseId: `game-mission-${event.dayKey}`,
        capped: countsAgainstGameDailyCap('game_mission_window'),
        reminder: true,
        content: (lang, timezone, flameDays) =>
          notificationString(lang, missionWindowKey(flameDays), {
            mission: personalMissionPhrase(lang, personalMissionActivity(event.templateKey)),
            start: clockLabel(event.startsAt, lang, timezone),
            end: clockLabel(event.endsAt, lang, timezone),
            count: flameDays,
          }),
        // La charge ne dit que la plage TIRÉE : jamais d'où elle vient (heures habituelles, usages).
        metadata: {
          action: 'view_details',
          route: ROUTE,
          gameSection: 'missions',
          missionId: event.missionId,
          dayKey: event.dayKey,
          templateKey: event.templateKey,
          startsAt: event.startsAt.toISOString(),
          endsAt: event.endsAt.toISOString(),
        },
      };
    case 'flame-evening':
      return {
        type: 'game_flame_evening',
        priority: 'normal',
        onceKey: `flame-evening:${event.dayKey}`,
        // UN identifiant : le rappel d'un soir remplace celui de la veille resté sur l'écran.
        collapseId: 'game-flame-evening',
        capped: countsAgainstGameDailyCap('game_flame_evening'),
        reminder: true,
        due: (facts, minuteOfDay) => flameEveningReminderDue({ status: flameStatusOf(facts), days: servedFlameDays(facts), minuteOfDay }),
        content: (lang, _timezone, flameDays) => text(lang, 'game.flameEvening', flameDays),
        metadata: { action: 'view_details', route: ROUTE, gameSection: 'flame', dayKey: event.dayKey },
      };
    case 'photo-moment': {
      const count = new Set(event.stepIds).size;
      return {
        type: 'game_photo_moment',
        priority: 'low',
        onceKey: `photo:${event.dayKey}:${digestFingerprint(event.stepIds)}`,
        // UN identifiant : le résumé du jour remplace le précédent sur l'écran (apns-collapse-id, tag, FCM).
        collapseId: 'game-photo-moment',
        capped: countsAgainstGameDailyCap('game_photo_moment'),
        deferrable: true,
        // Le texte ne dit ni l'étape ni le rang (écran verrouillé, D13) ; l'ancre est pour le seul carnet.
        content: (lang) => text(lang, photoMomentNotificationKey(count), count),
        metadata: { action: 'view_details', route: ROUTE, gameSection: 'carnet', count, focusStepId: event.stepIds[0] ?? null },
      };
    }
  }
}

const flameStatusOf = (facts: FlameFacts) =>
  flameStatus({ lastActiveDay: facts.lastActiveDay, today: facts.today, streak: facts.streak, freezes: facts.freezes });

const nonEmpty = (value: string | null | undefined): string | null => (value && value.trim() !== '' ? value.trim() : null);

export class GameNotifier {
  private readonly profile: Pick<GameProfileService, 'settings'>;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly deps: GameNotifierDeps = {},
  ) {
    this.profile = deps.profile ?? new GameProfileService(prisma);
  }

  async notify(event: GameNotificationEvent, now: Date = new Date()): Promise<GameNotifyResult> {
    try {
      return await this.run(event, now);
    } catch (error) {
      log.warn('game notification failed — the game action is unaffected', {
        kind: event.kind,
        error: error instanceof Error ? error.message : String(error),
      });
      return 'failed';
    }
  }

  private async run(event: GameNotificationEvent, now: Date): Promise<GameNotifyResult> {
    const notifications = (this.deps.notifications ?? getSharedNotificationService)();
    if (!notifications) return 'skipped:no-notifier';

    const recipient = await this.prisma.user.findUnique({
      where: { id: event.recipientId },
      select: { isActive: true, deletedAt: true, ...FLAME_USER_SELECT, ...RECIPIENT_LANG_SELECT },
    });
    if (!recipient || recipient.isActive === false || recipient.deletedAt != null) return 'skipped:unknown-recipient';

    const plan = planOf(event);
    const actor = plan.actorId === undefined ? undefined : await this.actorOf(plan.actorId);
    if (plan.actorId !== undefined && actor === null) return 'skipped:unknown-actor';

    if ((await this.profile.settings(event.recipientId)).gameHidden) return 'skipped:game-hidden';
    if (plan.reminder && isFlamePausedOn(flamePauseOf(recipient), dayKeyOf(now, recipient.timezone))) return 'skipped:flame-paused';
    if (await this.optedOut(event.recipientId)) return 'skipped:opted-out';
    const facts = flameFactsOf(recipient, now);
    if (plan.due && !plan.due(facts, minuteOfDayInTimezone(now, recipient.timezone))) return 'skipped:not-due';

    const throttle = this.deps.throttle ?? getCacheStore();
    const onceKey = `notif:game:once:${event.recipientId}:${plan.onceKey}`;
    if (!(await throttle.setnx(onceKey, now.toISOString(), ONCE_TTL_SECONDS))) return 'skipped:duplicate';
    // Les créneaux du jour se PRENNENT un par un, ils ne se comptent pas : une clé par créneau, et le premier
    // libre est le sien. Les duos et les exploits en sortent (#17368) : ni comptés, ni pris.
    const dayKey = plan.capped ? await this.takeDaySlot(throttle, `notif:game:day:${event.recipientId}:${dayKeyOf(now, recipient.timezone)}`, plan.type) : null;
    if (plan.capped && dayKey === null) {
      if (plan.deferrable) await throttle.del?.(onceKey).catch(() => undefined);
      return 'skipped:daily-cap';
    }

    // Le créneau ne se prend que pour une notification ANNONCÉE : un refus, une panne ou un push coupé par
    // « Ne pas déranger » (#26130) le rend, sinon un résultat de ligue tombé la nuit taisait la notification du matin.
    const release = async () => {
      if (dayKey !== null) await throttle.del?.(dayKey).catch(() => undefined);
    };
    const lang = recipientLanguage(recipient, 'fr');
    const created = await notifications
      .createNotification({
        userId: event.recipientId,
        type: plan.type,
        priority: plan.priority,
        lang,
        content: plan.content(lang, recipient.timezone ?? null, servedFlameDays(facts)),
        ...(actor ? { actor } : {}),
        context: {},
        metadata: plan.metadata as never,
        collapseId: plan.collapseId,
      })
      .catch(async (error: unknown) => {
        await release();
        // Une PANNE n'a rien annoncé : la clé « une seule fois » se rend aussi, sinon le réessai de l'appelant
        // (la mission du jour, #9539) se lirait « déjà annoncé » et l'annonce ne partirait jamais.
        await throttle.del?.(onceKey).catch(() => undefined);
        throw error;
      });
    if (created === null) {
      await release();
      // Un résumé photo refusé n'a rien annoncé : sa clé se rend, sinon le passage suivant le lirait « déjà parti ».
      if (plan.deferrable) await throttle.del?.(onceKey).catch(() => undefined);
      return 'skipped:declined';
    }
    if (dayKey !== null && (await this.pushHeldByDnd(event.recipientId, now))) await release();
    return 'sent';
  }

  /**
   * Le premier créneau libre du jour, ou `null` quand les `GAME_NOTIFICATION_DAILY_CAP` sont pris. Le premier
   * garde la clé d'avant #17368 : un créneau pris par la version précédente, le jour du déploiement, compte.
   */
  private async takeDaySlot(throttle: GameNotificationThrottle, dayPrefix: string, type: NotificationType): Promise<string | null> {
    for (let slot = 1; slot <= GAME_NOTIFICATION_DAILY_CAP; slot += 1) {
      const key = slot === 1 ? dayPrefix : `${dayPrefix}:${slot}`;
      if (await throttle.setnx(key, type, DAY_TTL_SECONDS)) return key;
    }
    return null;
  }

  /** L'ami qui invite ou accepte : un compte vivant, nommé comme son profil public le nomme. */
  private async actorOf(actorId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: actorId },
      select: { id: true, username: true, displayName: true, firstName: true, lastName: true, avatar: true, isActive: true, deletedAt: true },
    });
    if (!user || user.isActive === false || user.deletedAt != null) return null;
    const full = [user.firstName, user.lastName].filter((part) => nonEmpty(part) !== null).join(' ');
    return { id: user.id, username: user.username, displayName: nonEmpty(user.displayName) ?? (full || user.username), avatar: user.avatar ?? null };
  }

  /** La ligne est dans la liste, mais son push est coupé par la fenêtre : elle n'a interrompu personne. */
  private async pushHeldByDnd(userId: string, now: Date): Promise<boolean> {
    try {
      const row = await this.prisma.userPreferences.findFirst({ where: { userId }, select: { notification: true } });
      const prefs = { ...NOTIFICATION_PREFERENCE_DEFAULTS, ...((row?.notification ?? {}) as Record<string, unknown>) };
      return await isInDndNow(this.prisma, userId, prefs, now);
    } catch {
      return false;
    }
  }

  /** `notification.gameEnabled === false` — l'absence vaut « reçu » (un document antérieur au réglage). */
  private async optedOut(userId: string): Promise<boolean> {
    const row = await this.prisma.userPreferences.findFirst({ where: { userId }, select: { notification: true } });
    return (row?.notification as Record<string, unknown> | null | undefined)?.gameEnabled === false;
  }
}
