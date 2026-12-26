/**
 * **GRAVER ET ANNONCER — le site UNIQUE d'attribution d'un succès composé (#5847).**
 *
 * Avant ce module, `CerclesAchievements.graveTiers` et
 * `GlobalAchievements.graveTiers` étaient la MÊME fonction écrite deux fois :
 * même boucle, même `P2002`, même silence. Y ajouter l'annonce deux fois
 * aurait garanti la divergence — c'est exactement la forme des jumelles que le
 * dépôt paie ailleurs (deux résolveurs de Prisme, deux hôtes de célébration).
 * Elles délèguent donc ici, et la règle d'annonce n'existe qu'une fois.
 *
 * ## Les trois règles de l'annonce, et pourquoi chacune
 *
 * 1. **Un palier gravé par un GESTE s'annonce.** C'est la raison d'être du
 *    lot : la récompense doit arriver quand l'utilisateur agit, pas quand il
 *    consulte. Sans cette ligne, cent quatorze succès composés tombaient en
 *    silence — mesuré le 2026-09-09, `createNotification` n'apparaissait nulle
 *    part dans ce dossier.
 *
 * 2. **Un palier gravé par le BALAYAGE ne s'annonce pas.** `sweep` est un
 *    rattrapage : il découvre ce qui était déjà vrai. Notifier ferait tomber
 *    des dizaines de bannières à la première ouverture de l'écran
 *    « Progression », pour des gestes vieux de plusieurs jours. Une
 *    célébration qui arrive en rafale et en retard ne célèbre rien.
 *
 * 3. **Un geste qui franchit plusieurs paliers n'en annonce QU'UN — le plus
 *    haut.** Le cas se produit au premier geste d'un compte qui a déjà de
 *    l'historique : passer de « rien de gravé » à 1 000 messages grave 1, 10,
 *    100 et 1 000 d'un coup. « 1 000 messages envoyés » SUBSUME « 1 message
 *    envoyé » ; quatre bannières pour un geste diluent la seule qui compte.
 *
 * ## Ce que ce module ne fait pas
 *
 * Il ne crédite AUCUN point (#5758) — un succès nomme un fait, il n'alimente
 * pas la monnaie. Sa GLOIRE (#9390), elle, est gravée à l'obtention et FIGÉE à
 * sa rareté du moment (`GloryService.creditAchievement`) : la Gloire n'est pas
 * un point, c'est un registre en ajout seul qui ne se dépense jamais. Et il n'échoue jamais vers l'appelant : la ligne
 * `EngagementMilestone` est ce qui fait foi, la bannière n'en est que l'écho.
 * Une bannière qui n'a pas pu partir laisse un succès ACQUIS et attend dans
 * `announceBacklog` : `announceDueAchievements` la redit (#26558), et son
 * identifiant, dérivé du compte et du succès, fait refuser une seconde ligne
 * par la base. L'inverse — un geste métier qui échoue parce qu'une
 * notification n'est pas partie — serait un très mauvais échange.
 */

import { createHash } from 'node:crypto';
import { GloryService } from '../game/GloryService';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  achievementKey,
  tiersOf,
  type AchievementFamily,
} from '@meeshy/shared/types/achievement-catalog';
import { ACHIEVEMENT_FAMILIES, familyId } from '@meeshy/shared/types/achievement-families';
import { NOTIFICATION_PREFERENCE_DEFAULTS } from '@meeshy/shared/types/preferences';
import { tierReachedNotification } from '@meeshy/shared/utils/tier-reached-notification';
import { NotificationService } from '../notifications/NotificationService';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import { isNotificationTypeEnabledByPreference } from '../notifications/type-preference';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { ENGAGEMENT_ROUTE } from '../engagement/EngagementService';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { announceBacklog, type DueAnnouncement } from './announceBacklog';

const log = enhancedLogger.child({ module: 'AchievementAnnounce' });

/**
 * D'où vient l'attribution — la SEULE chose qui décide si elle s'annonce.
 *
 * Le nom porte la distinction produit plutôt que technique (`'immediate'` /
 * `'batch'` ne diraient pas POURQUOI l'un se tait) : un `geste` est une action
 * que l'utilisateur vient de faire, un `balayage` est une lecture de ce qui
 * était déjà vrai.
 */
export type AchievementOrigin = 'geste' | 'balayage';

/** Prisma signale une violation d'index unique par le code `P2002`. */
function isP2002(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

/**
 * Grave tous les paliers de `family` que `valeur` franchit, et annonce le plus
 * haut des paliers NEUFS quand l'attribution vient d'un geste.
 *
 * On ne compare pas à la valeur précédente : la contrainte unique
 * d'`EngagementMilestone` suffit, et s'en passer rend la fonction rejouable —
 * un backfill ou un événement perdu se rattrapent sans logique de reprise.
 * C'est aussi ce qui rend la règle 3 nécessaire plutôt qu'anecdotique.
 */
export async function graveEtAnnonce(params: {
  readonly prisma: PrismaClient;
  readonly userId: string;
  readonly family: AchievementFamily;
  readonly valeur: number;
  readonly origin: AchievementOrigin;
  /**
   * Les clés DÉJÀ gravées, quand l'appelant les a lues (le balayage, #7909).
   * Absent, elles se lisent ici, en une fois. La contrainte unique reste seule
   * juge en cas de course.
   */
  readonly dejaGraves?: ReadonlySet<string>;
}): Promise<void> {
  const { prisma, userId, family, valeur, origin } = params;

  const franchis = tiersOf(family).filter((palier) => valeur >= palier);
  if (franchis.length === 0) return;
  const dejaGraves = params.dejaGraves ?? (await clesGravees(prisma, userId, franchis.map((palier) => achievementKey(family, palier))));

  let plusHautNeuf: number | null = null;
  try {
    for (const palier of franchis) {
      const milestoneKey = achievementKey(family, palier);
      if (dejaGraves.has(milestoneKey)) continue;
      // La Gloire d'abord : si elle échoue, rien n'est gravé et le prochain passage rejoue les deux.
      if (!(await creditAchievementGlory(prisma, userId, milestoneKey))) continue;
      try {
        await prisma.engagementMilestone.create({ data: { userId, milestoneType: 'achievement', milestoneKey } });
        plusHautNeuf = palier;
      } catch (err) {
        // P2002 : déjà gravé — l'anti-rejeu a joué, et ce palier n'est PAS neuf,
        // donc il ne concourt pas à l'annonce.
        if (isP2002(err)) continue;
        throw err;
      }
    }
  } finally {
    // Même si le palier suivant n'a pas pu s'écrire : celui-ci est gravé, aucun passage ne le retrouvera neuf.
    if (origin === 'geste' && plusHautNeuf !== null) await annonceOuRetient({ prisma, userId, family, tier: plusHautNeuf });
  }
}

/** Un succès gravé avant que la Gloire existe (#9390) n'est pas payé après coup : il ne repasse pas par le crédit. */
async function clesGravees(prisma: PrismaClient, userId: string, milestoneKeys: string[]): Promise<ReadonlySet<string>> {
  const rows = await prisma.engagementMilestone.findMany({
    where: { userId, milestoneType: 'achievement', milestoneKey: { in: milestoneKeys } },
    select: { milestoneKey: true },
  });
  return new Set(rows.map((row) => row.milestoneKey));
}

type Annonce = {
  readonly prisma: PrismaClient;
  readonly userId: string;
  readonly family: AchievementFamily;
  readonly tier: number;
};

const NOTIFICATION_TYPE = 'achievement_unlocked';

/** Un succès, une notification : la base refuse la seconde. */
const notificationId = (userId: string, key: string): string =>
  createHash('sha256').update(`achievement-unlocked:${userId}:${key}`).digest('hex').slice(0, 24);

async function annonceOuRetient(annonce: Annonce): Promise<void> {
  if (await annonceTranchee(annonce)) return;
  await announceBacklog().record({ userId: annonce.userId, family: familyId(annonce.family), tier: annonce.tier, since: Date.now() });
}

/**
 * La bannière d'un succès, dans la langue du LECTEUR. `false` : une panne l'a retenue, elle reste à dire.
 *
 * Le libellé passe par `tierReachedNotification` (et `achievementLabel`), qui rend `null` pour une famille
 * sans gabarit : dans ce cas on n'annonce RIEN plutôt que d'afficher la clé.
 * C'est la leçon du `first_content` servi tel quel sur un écran verrouillé
 * (#5731) — une clé stable n'est pas un mot.
 *
 * `route` dit au client où le tap MÈNE (l'écran « Progression », qui restitue
 * le palier) et `achievementKey` dit QUOI célébrer : c'est cette seconde clé
 * que la vue de révélation lit pour montrer le bon succès plutôt que d'ouvrir
 * une grille où il faut le retrouver soi-même.
 */
async function annonceTranchee({ prisma, userId, family, tier }: Annonce): Promise<boolean> {
  const key = achievementKey(family, tier);
  const id = notificationId(userId, key);
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: RECIPIENT_LANG_SELECT });
    if (user === null) return true;
    const lang = recipientLanguage(user, 'fr');
    // #10298 — le PALIER en titre, l'EXPLOIT chiffré et le palier en corps.
    const banner = tierReachedNotification(lang, { kind: 'achievement', family, tier });
    if (banner === null) return true;

    const notificationService = getSharedNotificationService() ?? new NotificationService(prisma);
    const created = await notificationService.createNotification({
      id,
      userId,
      type: NOTIFICATION_TYPE,
      priority: 'normal',
      title: banner.title,
      content: banner.body,
      context: {},
      metadata: {
        action: 'view_details',
        route: ENGAGEMENT_ROUTE,
        achievementKey: key,
        tierRank: banner.rank,
        value: banner.value,
      },
    });
    return created !== null || (await rienADire(prisma, userId, id));
  } catch (err) {
    log.warn("annonce de succès échouée — le palier reste ACQUIS, l'annonce sera redite", {
      userId,
      achievementKey: key,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/** `createNotification` rend `null` d'un refus comme d'une panne : déjà annoncé, ou coupé par le compte, il n'y a rien à redire. */
async function rienADire(prisma: PrismaClient, userId: string, id: string): Promise<boolean> {
  const written = await prisma.notification.findUnique({ where: { id }, select: { id: true } });
  if (written !== null) return true;
  const row = await prisma.userPreferences.findUnique({ where: { userId }, select: { notification: true } });
  const preferences = { ...NOTIFICATION_PREFERENCE_DEFAULTS, ...((row?.notification ?? {}) as Record<string, unknown>) };
  return !isNotificationTypeEnabledByPreference(preferences, NOTIFICATION_TYPE);
}

/** Une célébration plus vieille ne célèbre plus rien. */
const DUE_FOR_MS = 7 * 24 * 60 * 60 * 1000;

/** Redit les annonces qu'une panne a retenues. D'une même famille, seul le plus haut palier s'annonce (règle 3). */
export async function announceDueAchievements(prisma: PrismaClient, now: number = Date.now()): Promise<void> {
  const backlog = announceBacklog();
  const pending = await backlog.pending();
  const highest = new Map<string, number>();
  for (const due of pending) highest.set(ownerOf(due), Math.max(due.tier, highest.get(ownerOf(due)) ?? 0));
  for (const due of pending) {
    const family = ACHIEVEMENT_FAMILIES.find((candidate) => familyId(candidate) === due.family);
    const stale = family === undefined || due.tier < (highest.get(ownerOf(due)) ?? 0) || now - due.since > DUE_FOR_MS;
    if (stale || (await annonceTranchee({ prisma, userId: due.userId, family, tier: due.tier }))) await backlog.settle(due);
  }
}

const ownerOf = ({ userId, family }: DueAnnouncement): string => `${userId}:${family}`;

/**
 * La Gloire du succès (#9390) — `false` si elle n'a pas pu s'écrire. La clé du
 * registre (une ligne par succès) empêche le double paiement au passage suivant.
 */
async function creditAchievementGlory(prisma: PrismaClient, userId: string, milestoneKey: string): Promise<boolean> {
  try {
    await new GloryService(prisma).creditAchievement(userId, milestoneKey);
    return true;
  } catch (err) {
    log.warn('gloire du succès non créditée — succès rejoué au prochain passage', {
      userId,
      milestoneKey,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
