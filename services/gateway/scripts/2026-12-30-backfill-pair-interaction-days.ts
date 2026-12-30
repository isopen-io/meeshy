/**
 * Rattrapage historique du 2026-12-30 (#14033) — les paires déjà actives au
 * lancement sont comptées depuis l'historique, par SET et non par incrément,
 * sur les douze dernières semaines.
 *
 * FAÇADE MINCE : la logique vit dans
 * `src/services/relations/pairInteractionBackfill.ts`.
 *
 * `DRY_RUN=1` : même calcul et même rapport, zéro écriture. Idempotent :
 * rejoué, les jours déjà conformes ne sont plus réécrits. Les lignes hors
 * fenêtre et les jours sans source ne sont jamais touchés.
 *
 * ⚠ À jouer d'abord sur le staging ; en production SEULEMENT après feu vert
 * du porteur et sauvegarde vérifiée (#9223) — écriture de données de
 * production. Prévoir deux passes : un incrément du direct posé entre
 * balayage et `upsert` SET est écrasé, la seconde passe le restaure.
 * Le partage SIMPLE (`share.ts`), sans ligne source, n'est pas recomputé :
 * ses deux compteurs `Share` prennent le MAXIMUM entre le recomputé et le
 * vivant, donc un SET ne le fait pas retomber à 0 sur un jour mélangé.
 * Seuls les partages simples antérieurs au rattrapage (pas de ligne
 * vivante à préserver) restent non rattrapés.
 *
 * Usage :
 *   cd services/gateway
 *   DRY_RUN=1 bunx tsx scripts/2026-12-30-backfill-pair-interaction-days.ts   # à blanc
 *   bunx tsx scripts/2026-12-30-backfill-pair-interaction-days.ts             # écrit
 */
import { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  backfillPairInteractionDays,
  type PairInteractionBackfillDb,
} from '../src/services/relations/pairInteractionBackfill';

const DRY_RUN = process.env.DRY_RUN === '1';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  console.log('Rattrapage historique de PairInteractionDay (#14033)');
  console.log(`  mode : ${DRY_RUN ? 'À BLANC (DRY_RUN=1)' : 'ÉCRITURE'}`);
  try {
    const report = await backfillPairInteractionDays(
      prisma as unknown as PairInteractionBackfillDb,
      { dryRun: DRY_RUN, now: new Date() },
    );
    console.log('');
    for (const [source, scanned] of Object.entries(report.scannedParSource)) {
      console.log(`  examinés (${source})         : ${scanned}`);
    }
    console.log(`  jours écrits              : ${report.joursÉcrits}`);
    console.log(`  jours déjà conformes      : ${report.joursDéjàConformes}`);
    console.log(`  ignorés                   : ${report.ignorés}`);
    if (DRY_RUN) console.log("\nÀ blanc : rien n'a été écrit. Relancer sans DRY_RUN pour appliquer.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Échec du rattrapage :', error);
  process.exit(1);
});
