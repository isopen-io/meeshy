/**
 * Le retour arrière des dépôts du Kernel (#25158), en ligne de commande. Sous
 * `src/` pour être COMPILÉ dans l'image : le conteneur ne porte que `dist/`.
 *
 *   docker exec meeshy-gateway-staging node dist/src/services/kernel/kernelDepositRollbackCli.js
 *
 * À jouer interrupteur fermé, avant de remettre une image d'avant les dépôts.
 * Rejouable. Code de sortie : 0 = le retour est possible ; 1 = refusé, ou il
 * reste des éléments déposés. Le compte rendu se consigne dans l'issue.
 */
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { processMediaObjectStores } from '../storage/objects/mediaObjectStoreFactory';
import { rollbackKernelDeposits } from './kernel-deposit-rollback';
import { kernelDepositsEnabled } from './kernel-deposit-store';
import { removeKernelFiles } from './kernel-refused-files';

async function main(): Promise<number> {
  const prisma = new PrismaClient();
  try {
    const { store } = processMediaObjectStores();
    const { erased, remaining } = await rollbackKernelDeposits(prisma, {
      enabled: kernelDepositsEnabled(),
      removeFiles: (keys) => removeKernelFiles(store, keys, prisma),
    });
    console.log(JSON.stringify({ erased, remaining }));
    if (remaining > 0) console.error(`✗ ${remaining} élément(s) déposé(s) : une passerelle d'avant les cacherait. Corriger en avançant.`);
    return remaining > 0 ? 1 : 0;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error('✗ Retour arrière refusé :', error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
