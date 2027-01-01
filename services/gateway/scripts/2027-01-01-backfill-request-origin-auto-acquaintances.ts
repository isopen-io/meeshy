/**
 * Rattrapage des Connaissances automatiques nées sur une demande refusée du
 * 2027-01-01 (#14606) — les passages écrits avant #14464 sur une ligne
 * `origin: 'request'` n'ont pas de `cause` ; les deux seuls passages prouvés
 * par les notifications `relation_acquaintance` de la paire reçoivent
 * `cause: 'auto-acquaintance'`. Les lignes sans preuve restent intactes.
 *
 * FAÇADE MINCE : la logique vit dans
 * `src/services/relations/requestOriginAutoAcquaintanceBackfill.ts`.
 *
 * `DRY_RUN=1` : compte sans rien écrire. Idempotent : rejoué, il ne change
 * plus rien. AVANT toute compaction (#14405). En production SEULEMENT après
 * feu vert du porteur et sauvegarde vérifiée (#9223).
 *
 * Usage :
 *   cd services/gateway
 *   DRY_RUN=1 bunx tsx scripts/2027-01-01-backfill-request-origin-auto-acquaintances.ts   # à blanc
 *   bunx tsx scripts/2027-01-01-backfill-request-origin-auto-acquaintances.ts             # écrit
 */
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { backfillRequestOriginAutoAcquaintances } from '../src/services/relations/requestOriginAutoAcquaintanceBackfill';

const DRY_RUN = process.env.DRY_RUN === '1';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  console.log("Rattrapage des Connaissances automatiques sur demande (#14606)");
  console.log(`  mode : ${DRY_RUN ? 'À BLANC (DRY_RUN=1)' : 'ÉCRITURE'}`);
  try {
    const report = await backfillRequestOriginAutoAcquaintances(prisma, { dryRun: DRY_RUN });
    console.log('');
    console.log(`  candidates       : ${report.candidates}`);
    console.log(`  prouvées         : ${report.proved}`);
    console.log(`  non prouvées     : ${report.unproven}`);
    console.log(`  estampées        : ${report.stamped}`);
    if (DRY_RUN) console.log("\nÀ blanc : rien n'a été écrit. Relancer sans DRY_RUN pour appliquer.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Échec du rattrapage :', error);
  process.exit(1);
});
