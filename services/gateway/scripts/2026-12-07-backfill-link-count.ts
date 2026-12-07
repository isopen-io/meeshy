/**
 * Amorçage de `ConversationMessageStats.linkCount` — #19574.
 *
 * Le compteur de liens est neuf : aucune ligne de production ne le porte, et
 * `GET /conversations/:id/stats` ne recalcule PLUS à la lecture une ligne qui en
 * est dépourvue (elle est servie sans `contentTypes.link`). Ce script l'amorce,
 * conversation par conversation, par un comptage PAGINÉ et une écriture
 * compare-and-set sur `linkCount` seul (`backfillLinkCount`) : idempotent,
 * rejouable, sans effet sur une ligne déjà amorcée, sans écraser un `$inc`.
 *
 * Sans écriture par défaut : `--apply` est OBLIGATOIRE. EN PRODUCTION : feu vert
 * du porteur, après une sauvegarde VÉRIFIÉE de la collection
 * `ConversationMessageStats` (décision #9223).
 *
 * RETOUR ARRIÈRE : le code d'avant ce lot ne connaît pas `linkCount` — ses envois
 * ne l'incrémentent plus et son `upsert` ne le remet pas à zéro. Après un retour
 * arrière, AVANT de redéployer le lot, retirer le champ figé :
 *   db.ConversationMessageStats.updateMany({}, { $unset: { linkCount: "" } })
 * puis rejouer ce script.
 *
 * ⚠ À exécuter DANS le conteneur du gateway (DATABASE_URL de la cible).
 *
 * Usage:
 *   cd services/gateway
 *   bunx tsx scripts/2026-12-07-backfill-link-count.ts           # à blanc
 *   bunx tsx scripts/2026-12-07-backfill-link-count.ts --apply   # écrit
 */
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { conversationMessageStatsService } from '../src/services/ConversationMessageStatsService';

const APPLY = process.argv.includes('--apply');
const BATCH = 200;
const WITHOUT_COUNTER = { OR: [{ linkCount: null }, { linkCount: { isSet: false } }] };

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  console.log('Amorçage ConversationMessageStats.linkCount');
  console.log(`  mode : ${APPLY ? 'ÉCRITURE (--apply)' : 'À BLANC (défaut)'}`);

  let pending = 0;
  let written = 0;
  let cursor: string | undefined;

  try {
    for (;;) {
      const rows = await prisma.conversationMessageStats.findMany({
        // Pagination par `id > dernier id lu`, jamais par `cursor + skip: 1` : `--apply`
        // VIDE le filtre au fur et à mesure, la ligne-curseur n'y appartient plus et
        // `skip: 1` sauterait la première ligne non traitée de chaque page.
        where: { AND: [WITHOUT_COUNTER, ...(cursor ? [{ id: { gt: cursor } }] : [])] },
        select: { id: true, conversationId: true },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (rows.length === 0) break;
      pending += rows.length;
      if (APPLY) {
        for (const row of rows) {
          const count = await conversationMessageStatsService.backfillLinkCount(prisma, row.conversationId);
          if (count !== null) {
            written += 1;
            console.log(`  ${row.conversationId}  linkCount = ${count}`);
          }
        }
      }
      if (rows.length < BATCH) break;
      cursor = rows[rows.length - 1].id;
    }

    console.log('');
    console.log(`  lignes sans compteur : ${pending}`);
    if (!APPLY) {
      console.log("À blanc : rien n'a été écrit. Relancer avec --apply.");
      return;
    }
    console.log(`  amorcées             : ${written}`);

    const remaining = await prisma.conversationMessageStats.count({ where: WITHOUT_COUNTER });
    console.log(`  encore sans compteur : ${remaining}`);
    if (remaining > 0) {
      console.error('Des lignes restent sans compteur : rejouer le script (ou un recalcul les amorcera).');
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("Échec de l'amorçage :", error);
  process.exit(1);
});
