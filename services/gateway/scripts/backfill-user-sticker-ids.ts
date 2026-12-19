/**
 * Rattrapage des IDENTIFIANTS OPAQUES de la bibliothèque de stickers (#23143, #23150).
 *
 * Un message citera un sticker de bibliothèque par son `publicId` — 32 hexadécimaux tirés au hasard, sans
 * rien qui dérive du compte ni de la source. Les lignes `UserSticker` d'avant #23143 n'en ont pas : ce
 * rattrapage en donne un à chacune, par une écriture CONDITIONNELLE par ligne. Un identifiant posé
 * entre-temps (une résolution, un ajout) est gardé, jamais réécrit — il a pu partir chez un client.
 *
 * Il ne touche à rien d'autre : ni `sourceKey` (que seul le client sait calculer, et qui se pose à la
 * première résolution d'une source), ni `sha256`, ni le fichier.
 *
 * FAÇADE MINCE : la logique vit dans `src/services/stickers/StickerLibrary.ts`
 * (`backfillUserStickerPublicIds`), témoignée par `StickerLibrary.backfill.test.ts`.
 *
 * Ordre : la migration d'index
 * `packages/shared/prisma/migrations/2026-12-11-user-sticker-library-identity.mongodb.js` (l'unicité de
 * `publicId` y est posée, partielle), PUIS le code, PUIS ce rattrapage. Il se rejoue sans rien changer ;
 * une ligne restée sans identifiant (heurt d'un tirage, compté `échecs`) est reprise au passage suivant.
 *
 * `DRY_RUN=1` : compte ce qu'il ferait sans rien écrire. En autonomie sur le staging ; en production
 * SEULEMENT après le feu vert du porteur et une sauvegarde vérifiée.
 *
 * Retour arrière : le code d'avant #23143 ne lit pas `publicId`, il tourne tel quel sur des lignes
 * rattrapées ; rien n'est donc à défaire pour revenir à lui. Un identifiant servi ne s'efface pas : un
 * message ou un client peut déjà le citer.
 *
 * Usage :
 *   cd services/gateway
 *   DRY_RUN=1 bunx tsx scripts/backfill-user-sticker-ids.ts   # à blanc
 *   bunx tsx scripts/backfill-user-sticker-ids.ts             # écrit
 */
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { backfillUserStickerPublicIds } from '../src/services/stickers/StickerLibrary';

const DRY_RUN = process.env.DRY_RUN === '1';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  console.log('Rattrapage des identifiants opaques de « Mes stickers » (#23143)');
  console.log(`  mode : ${DRY_RUN ? 'À BLANC (DRY_RUN=1)' : 'ÉCRITURE'}`);
  try {
    const report = await backfillUserStickerPublicIds(prisma, { dryRun: DRY_RUN });
    console.log(`  déjà identifiés au départ        : ${report.alreadySet}`);
    console.log(`  sans identifiant relevés         : ${report.scanned}`);
    console.log(`  identifiants ${DRY_RUN ? 'à poser' : 'posés'}           : ${DRY_RUN ? report.scanned : report.assigned}`);
    console.log(`  posés entre-temps, gardés        : ${report.raced}`);
    console.log(`  échecs (heurt, à rejouer)        : ${report.failed}`);
    if (DRY_RUN) console.log("\nÀ blanc : rien n'a été écrit. Relancer sans DRY_RUN pour appliquer.");
    if (report.failed > 0) process.exitCode = 2;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Échec du rattrapage :', error);
  process.exit(1);
});
