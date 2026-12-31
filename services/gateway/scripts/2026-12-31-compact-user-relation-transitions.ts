/**
 * Compaction des historiques `UserRelation.transitions` du 2026-12-31 (#14405)
 * — chaque ligne ne garde plus que la première montée vers chaque niveau, la
 * dernière baisse par acteur, le dernier passage et la dernière baisse depuis
 * BLOOD, par la même fonction pure que l'écrivain.
 *
 * FAÇADE MINCE : la logique vit dans
 * `src/services/relations/compactUserRelationTransitions.ts`.
 *
 * `DRY_RUN=1` : compte sans rien écrire. Idempotent : rejoué, il ne change
 * plus rien. Irréversible : les passages écartés sont perdus — staging d'abord,
 * en production SEULEMENT après feu vert du porteur et sauvegarde vérifiée (#9223).
 *
 * Usage :
 *   cd services/gateway
 *   DRY_RUN=1 bunx tsx scripts/2026-12-31-compact-user-relation-transitions.ts   # à blanc
 *   bunx tsx scripts/2026-12-31-compact-user-relation-transitions.ts             # écrit
 */
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { compactUserRelationTransitions } from '../src/services/relations/compactUserRelationTransitions';

const DRY_RUN = process.env.DRY_RUN === '1';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  console.log('Compaction des historiques de liens (#14405)');
  console.log(`  mode : ${DRY_RUN ? 'À BLANC (DRY_RUN=1)' : 'ÉCRITURE'}`);
  try {
    const report = await compactUserRelationTransitions(prisma, { dryRun: DRY_RUN });
    console.log('');
    console.log(`  lignes examinées       : ${report.scanned}`);
    console.log(`  lignes compactées      : ${report.compacted}`);
    console.log(`  déjà compactées        : ${report.alreadyCompacted}`);
    if (DRY_RUN) console.log("\nÀ blanc : rien n'a été écrit. Relancer sans DRY_RUN pour appliquer.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Échec de la compaction :', error);
  process.exit(1);
});
