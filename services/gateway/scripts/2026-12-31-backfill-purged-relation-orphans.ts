/**
 * Rattrapage du 2026-12-31 (#14461) — les consentements de cercle et les
 * demandes de lien des comptes purgés AVANT #14448 : `RelationFeatureSetting`
 * (`ownerId`/`otherId`) et `FriendRequest` (`senderId`/`receiverId`) qu'ils
 * gardent, une demande acceptée orpheline refaisant du compte supprimé un
 * Ami de ses anciens liens.
 *
 * FAÇADE MINCE : la logique vit dans
 * `src/services/relations/purgedAccountRelationBackfill.ts`, qui ne touche
 * que ces deux tables.
 *
 * `DRY_RUN=1` : compte comptes et lignes, sans rien toucher. Idempotent :
 * rejoué, il ne trouve plus rien.
 *
 * ⚠ À jouer d'abord sur le staging ; en production SEULEMENT après feu vert
 * du porteur et sauvegarde vérifiée.
 *
 * Usage :
 *   cd services/gateway
 *   DRY_RUN=1 bunx tsx scripts/2026-12-31-backfill-purged-relation-orphans.ts   # à blanc
 *   bunx tsx scripts/2026-12-31-backfill-purged-relation-orphans.ts             # écrit
 */
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { backfillPurgedRelationOrphans } from '../src/services/relations/purgedAccountRelationBackfill';

const DRY_RUN = process.env.DRY_RUN === '1';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  console.log('Rattrapage des orphelins de relation des comptes déjà purgés (#14461)');
  console.log(`  mode : ${DRY_RUN ? 'À BLANC (DRY_RUN=1)' : 'ÉCRITURE'}`);
  try {
    const report = await backfillPurgedRelationOrphans(prisma, {
      dryRun: DRY_RUN,
      onAccount: (userId, summary) => {
        if (summary.relationConsents > 0 || summary.friendRequests > 0) {
          console.log(`  ${userId}  ${JSON.stringify(summary)}`);
        }
      },
    });
    console.log('');
    console.log(`  comptes anonymisés examinés : ${report.accountsScanned}`);
    console.log(`  comptes avec des données    : ${report.accountsWithData}`);
    console.log(`  consentements de cercle     : ${report.relationConsents}`);
    console.log(`  demandes de lien            : ${report.friendRequests}`);
    if (DRY_RUN) console.log("\nÀ blanc : rien n'a été écrit. Relancer sans DRY_RUN pour appliquer.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Échec du rattrapage :', error);
  process.exit(1);
});
