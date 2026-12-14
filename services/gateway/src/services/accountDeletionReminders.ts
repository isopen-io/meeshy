/**
 * ⛔ **CETTE PASSE EST INERTE, ET ELLE DOIT LE RESTER JUSQU'À #19900.**
 *
 * `{ lastReminderAt: null }` ci-dessous est un filtre d'ÉGALITÉ NUE, et c'est
 * lui l'INTERRUPTEUR : sur le connecteur MongoDB, cette forme n'apparie que les
 * documents où la colonne est PRÉSENTE-et-nulle, jamais ceux où elle est
 * ABSENTE — et **aucun créateur ne la pose, délibérément** (#19802 avait écrit
 * la discipline d'écriture et l'a RETIRÉE quand l'audit du cycle 184 a montré
 * qu'elle était l'interrupteur). Aucune ligne n'apparie donc, et rien ne part.
 *
 * Ce que la passe ferait si elle appariait : son statut cible,
 * `GRACE_PERIOD_EXPIRED`, est écrit par l'étape qui PURGE et ANONYMISE le
 * compte, dans la MÊME itération. Chaque demande recevrait un courriel la nuit
 * où le compte est détruit, puis tous les sept jours SANS FIN (aucun plafond
 * sur `reminderCount`, rien ne fait sortir une ligne de ce statut), vers
 * `…@deleted.meeshy.invalid` — l'adresse que l'anonymisation écrit, non vide
 * donc que la garde `if (!user?.email)` ne retient pas, et un TLD RÉSERVÉ :
 * 100 % de rebonds durs sur le domaine d'envoi de production, avec deux liens
 * déjà expirés. **Réparer la passe — statut visé, plafond, TTL, exclusion des
 * comptes purgés — est une décision du porteur (#19900)** : elle écrit à de
 * vraies personnes depuis le domaine de production.
 *
 * Gardes de l'absence voulue : `__tests__/soft-state-equality-filter-guard.test.ts`
 * (l'égalité nue est ABSOLUE ici, sous cette raison) et
 * `__tests__/unit/pending-state-write-discipline.test.ts` § « la clé N'est PAS
 * posée ». Ne pas « corriger » le filtre en passant, ni poser la colonne.
 *
 * ---
 *
 * LE RAPPEL HEBDOMADAIRE D'UN COMPTE EN SURSIS (#3632), extrait de
 * `MaintenanceService` par #23314 — deux responsabilités y cohabitaient :
 * EXPIRER les grâces terminées, cinq étapes destructrices dont la purge que
 * `privacy.json` promet, et RELANCER les comptes déjà expirés. Elles ne
 * partagent que la table : l'une écrit et efface, l'autre lit et poste. Le
 * déménagement ne change RIEN au comportement — il déplace le code et, avec
 * lui, l'avertissement ci-dessus, qui ne vivait jusqu'ici que dans la raison
 * gelée d'un cliquet.
 *
 * **Les jetons sont REFABRIQUÉS à chaque rappel**, et c'est structurel : le
 * dépôt ne garde que leurs empreintes, qu'on ne sait pas inverser, et les
 * routes attendent le jeton EN CLAIR. Un rappel pose donc deux jetons neufs et
 * remplace les empreintes dans la même écriture — ce qui périme, voulu, les
 * liens du rappel précédent.
 *
 * **La date se lit DANS l'e-mail, donc dans la langue de l'e-mail** : la langue
 * de CADRAGE et l'étiquette de date viennent toutes deux
 * d'`utils/recipient-language.ts` (jamais `systemLanguage` à cru), et le
 * `select` porte les quatre colonnes que la descente exige.
 *
 * Un échec par destinataire est JOURNALISÉ et n'arrête pas la fournée ; sans
 * service d'e-mail, rien ne part et rien ne s'écrit.
 */
import crypto from 'crypto';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import type { EmailService } from './EmailService';
import { buildDeletionPageUrl } from '../utils/email-secret-link';
import { RECIPIENT_LANG_SELECT, recipientDateLocale, recipientLanguage } from '../utils/recipient-language';

const REMINDER_EVERY_MS = 7 * 24 * 60 * 60 * 1000;

export type AccountDeletionReminderDeps = {
  readonly prisma: Pick<PrismaClient, 'accountDeletionRequest'>;
  readonly emailService?: EmailService;
  readonly report: (message: string, error?: unknown) => void;
  readonly note: (message: string) => void;
};

export type AccountDeletionReminderSweep = {
  /** Les demandes éligibles — **toujours 0 aujourd'hui**, voir l'interrupteur ci-dessus. */
  readonly candidates: number;
  /** Les rappels réellement POSTÉS : jamais le nombre de candidates, qui ne dit pas ce qui est parti. */
  readonly sent: number;
};

/**
 * Sélectionne les demandes dues et poste leur rappel. **La requête et la
 * descente de CADRAGE vivent dans la MÊME fonction, et ce n'est pas un hasard**
 * (#23314) : `recipient-language-projection-sweep` (#4642) garde le COUPLE
 * `select` / appel, et une première version de ce module les avait séparés en
 * deux exports — le balayage ne savait alors plus remonter la chaîne, et un
 * demi-site (l'appel adopté, la projection perdue) y serait redevenu
 * indiscernable d'un site juste. Les garder ensemble rend la garde possible.
 */
export async function sendDueAccountDeletionReminders(
  deps: AccountDeletionReminderDeps,
  now: Date,
): Promise<AccountDeletionReminderSweep> {
  const requests = await deps.prisma.accountDeletionRequest.findMany({
    where: {
      status: 'GRACE_PERIOD_EXPIRED',
      // ⛔ ÉGALITÉ NUE VOULUE — l'interrupteur de la passe (#19900). Ne pas y
      // joindre un `isSet: false` : voir l'en-tête du fichier.
      OR: [{ lastReminderAt: null }, { lastReminderAt: { lt: new Date(now.getTime() - REMINDER_EVERY_MS) } }],
    },
    include: {
      user: { select: { email: true, displayName: true, firstName: true, ...RECIPIENT_LANG_SELECT } },
    },
  });

  const emailService = deps.emailService;
  if (requests.length === 0 || !emailService) return { candidates: requests.length, sent: 0 };

  let sent = 0;
  for (const req of requests) {
    try {
      const user = req.user;
      if (!user?.email) continue;

      const confirmToken = crypto.randomBytes(32).toString('base64url');
      const cancelToken = crypto.randomBytes(32).toString('base64url');
      await deps.prisma.accountDeletionRequest.update({
        where: { id: req.id },
        data: {
          confirmTokenHash: crypto.createHash('sha256').update(confirmToken).digest('hex'),
          cancelTokenHash: crypto.createHash('sha256').update(cancelToken).digest('hex'),
          lastReminderAt: now,
          reminderCount: { increment: 1 },
        },
      });

      await emailService.sendAccountDeletionReminderEmail({
        to: user.email,
        name: user.displayName || user.firstName || 'Utilisateur',
        // #10859 — la page web, jeton dans le FRAGMENT : les anciennes adresses
        // `GET` de la passerelle ne font plus que rediriger vers elle, et
        // journalisaient le jeton.
        deleteNowLink: buildDeletionPageUrl('purge', confirmToken),
        cancelLink: buildDeletionPageUrl('cancel', cancelToken),
        gracePeriodEndDate: req.gracePeriodEndsAt
          ? req.gracePeriodEndsAt.toLocaleDateString(recipientDateLocale(user, 'en'), {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })
          : 'N/A',
        language: recipientLanguage(user, 'en'),
      });

      sent += 1;
      deps.note(`📧 [DELETION] Reminder sent to user=${req.userId} (reminder #${req.reminderCount + 1})`);
    } catch (error) {
      deps.report(`❌ [DELETION] Failed to send reminder for request=${req.id}:`, error);
    }
  }
  return { candidates: requests.length, sent };
}
