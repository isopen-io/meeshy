/**
 * Un `user.findMany` où tout compte demandé sous `USABLE_ACCOUNT_WHERE` est vivant (#20806) —
 * pour les suites qui éprouvent la relation ou la forme d'une admission, pas l'état du compte
 * (jugé dans `circleAudiences.test.ts`). Toute autre lecture passe à `origin`.
 */
import { jest } from '@jest/globals';

type UserQuery = { readonly where?: { readonly id?: { readonly in?: readonly string[] }; readonly isActive?: boolean } };

export const usableAccountsFindMany = (origin: (args: UserQuery) => unknown = async () => []) =>
  jest.fn<any>(async (args: UserQuery) =>
    args?.where?.isActive === true ? (args.where.id?.in ?? []).map((id) => ({ id })) : origin(args));
