/**
 * Rattrapage du 2026-11-30 (#21187) — les séries cassées par la coupure de production du 22 au 30 novembre.
 *
 * FAÇADE MINCE : la loi vit dans `src/services/engagement/outageStreakCatchUp.ts`. Une série n'est rendue que si
 * TOUS les jours entre sa fin d'avant la coupure et la reprise sont neutres dans le fuseau du compte : la série d'avant
 * plus celle reprise depuis. Idempotent : une série déjà rendue ne se rend pas deux fois. Une reprise ne tombe jamais
 * DANS la coupure (personne n'a pu y jouer), et une série dont la longueur couvre déjà celle d'avant plus les jours
 * joués depuis une reprise plausible est lue comme rendue : dans le doute, rien n'est écrit (témoin « deux passes »).
 *
 *  - Flamme : lue sur le compte lui-même (`brokenStreakDays` / `brokenStreakLastDay`), sans sauvegarde.
 *  - Série par conversation et séries d'acte : la valeur d'avant n'est gardée nulle part en base ; elle se lit dans
 *    un export `mongoexport --jsonArray` de la sauvegarde 20261122T1951Z, restaurée HORS production :
 *      BACKUP_CONVERSATIONS=<conversationengagements.json>  BACKUP_ACTS=<engagementactstreaks.json>
 *    Sans ces fichiers, seule la Flamme est examinée.
 *
 * À SEC PAR DÉFAUT. `APPLY=1` écrit, sous la même admission que les autres rattrapages : autonome sur staging
 * (`OPS_ENVIRONMENT=staging`), ailleurs `BACKUP_VERIFIED=<identifiant>` exigé — et en production, SEULEMENT après
 * le feu vert du porteur.
 *
 * Usage (dans le conteneur de la passerelle, DATABASE_URL de l'environnement) :
 *   cd services/gateway
 *   bunx tsx scripts/2026-11-30-restore-streaks-across-outage.ts
 *   BACKUP_CONVERSATIONS=/tmp/ce.json BACKUP_ACTS=/tmp/acts.json bunx tsx scripts/2026-11-30-restore-streaks-across-outage.ts
 *   APPLY=1 BACKUP_VERIFIED=<id> bunx tsx scripts/2026-11-30-restore-streaks-across-outage.ts
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { catchUpOutageStreaks, parseBackupRows, type BackupRow } from '../src/services/engagement/outageStreakCatchUp';
import { viewOnceCatchUpWriteAdmission } from '../src/services/messaging/viewOnceMediaCatchUpAdmission';

const admission = viewOnceCatchUpWriteAdmission(process.env);
const APPLY = admission.kind === 'apply';

const rowsFrom = (path: string | undefined): readonly BackupRow[] => (path ? parseBackupRows(readFileSync(path, 'utf8')) : []);

async function main(): Promise<void> {
  console.log('Rattrapage des séries cassées par la coupure du 22 au 30 novembre (#21187)');
  if (admission.kind === 'refused') {
    console.error(`  REFUSÉ (environnement : ${admission.environment}) : ${admission.reason}`);
    process.exit(2);
  }
  console.log(`  mode : ${APPLY ? 'ÉCRITURE (APPLY=1)' : 'À SEC'}`);
  if (admission.kind === 'apply') {
    console.log(`  environnement : ${admission.environment}`);
    console.log(`  sauvegarde vérifiée : ${admission.backupVerified ?? 'non exigée (staging)'}`);
  }
  const backup = { conversations: rowsFrom(process.env.BACKUP_CONVERSATIONS), acts: rowsFrom(process.env.BACKUP_ACTS) };
  console.log(`  lignes de sauvegarde : ${backup.conversations.length} conversations, ${backup.acts.length} actes`);
  const prisma = new PrismaClient();
  try {
    const report = await catchUpOutageStreaks(prisma, { apply: APPLY, backup });
    for (const finding of report.findings) {
      console.log(`  ${finding.kind}  user=${finding.userId}  ${finding.key}  ${finding.from} → ${finding.to}`);
    }
    const count = (kind: string): number => report.findings.filter((finding) => finding.kind === kind).length;
    console.log('');
    console.log(`  Flammes à rendre        : ${count('flame')}`);
    console.log(`  séries de conversation  : ${count('conversation')}`);
    console.log(`  séries d'acte           : ${count('act')}`);
    console.log(`  lignes écrites          : ${report.written}`);
    if (!APPLY) console.log("\nÀ sec : rien n'a été écrit.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Échec du rattrapage :', error);
  process.exit(1);
});
