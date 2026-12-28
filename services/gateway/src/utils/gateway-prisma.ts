import { PrismaClient } from '@meeshy/shared/prisma/client';
import { withIndexedAccount } from './account-lookup';
import { skipEmptyLists } from './prisma-empty-lists';
import { GATEWAY_PRISMA_OPTIONS, logPrismaErrors } from './prisma-error-log';
import { withLiteralText } from './prisma-literal-text';
import { accountsReadByParts } from './prisma-member-accounts';

/** Une image en `data:` posée avant les fichiers pèserait dans chaque réponse : elle se lit comme absente. */
const withoutInlineImage = (url: string | null | undefined): string | null => (url?.startsWith('data:') ? null : url ?? null);

/** Une opération, tous modèles confondus : l'union de Prisma est trop grande pour TypeScript, et il y tait la transaction. */
type Operation = {
  readonly model: string;
  readonly args: unknown;
  readonly query: (args: unknown) => Promise<unknown>;
  readonly __internalParams?: { readonly transaction?: { readonly kind?: string } };
};

/** Une transaction interactive relit ce qu'elle vient d'écrire : sa recherche de compte ne sort pas d'elle. */
const readsAccountByIndex = ({ model, __internalParams }: Operation): boolean =>
  model === 'User' && __internalParams?.transaction?.kind !== 'itx';

async function answer(base: PrismaClient, operation: Operation): Promise<unknown> {
  const args = readsAccountByIndex(operation) ? await withIndexedAccount(base, operation.args) : operation.args;
  return operation.query(withLiteralText(args as Record<string, unknown>));
}

/** Le client de base de données de la passerelle : ses journaux, ses recherches littérales, ses comptes lus par index, ses listes vides, ses grandes conversations, ses images. */
export function createGatewayPrisma(): PrismaClient {
  const base = logPrismaErrors(new PrismaClient(GATEWAY_PRISMA_OPTIONS));
  return accountsReadByParts(skipEmptyLists(base.$extends({
    query: {
      $allModels: {
        $allOperations: (operation) => answer(base, operation as unknown as Operation),
      },
    },
    result: {
      user: {
        avatar: { needs: { avatar: true }, compute: (user) => withoutInlineImage(user.avatar) },
        banner: { needs: { banner: true }, compute: (user) => withoutInlineImage(user.banner) },
      },
      conversation: {
        avatar: { needs: { avatar: true }, compute: (conversation) => withoutInlineImage(conversation.avatar) },
      },
    },
  }) as unknown as PrismaClient));
}
