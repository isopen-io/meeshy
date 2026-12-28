import * as translationRequestsEndpoints from '@meeshy/shared/api/endpoints/translation-requests';
import type { TranslationTarget } from '@meeshy/shared/types/translation-request';

import type { ApiResult, HttpTransport } from '../api/http';

/**
 * **UNE SUITE DE MESSAGES SE DEMANDE EN UN ENVOI** (C19, #26651) — « Voir en français » sur une suite demandait chaque
 * message, et chaque vocal, par son propre `POST`. Ce qui part dans le même tour, vers la même langue, voyage ensemble ;
 * chaque demande garde SA réponse : la passerelle en rend une par cible, dans l'ordre, ou un refus.
 *
 * - Une demande seule garde l'envoi d'aujourd'hui.
 * - Une passerelle d'avant refuse le lot (`400`) : chaque demande part seule, jusqu'à la fin de l'onglet.
 * - Un élément que la réponse ne porte pas part seul : une demande ne se perd jamais en silence.
 */
const MOST_TARGETS = 20;

type Asked = { readonly target: TranslationTarget; readonly language: string; readonly identity: string | null; readonly resolve: (answer: ApiResult<unknown>) => void };

const recordOf = (raw: unknown): Readonly<Record<string, unknown>> | null =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Readonly<Record<string, unknown>>) : null;

/** La réponse d'UNE cible du lot, ou `null` si la passerelle n'a rien dit d'elle. */
const answerOf = (raw: unknown, { target }: Asked): ApiResult<unknown> | null => {
  const item = recordOf(raw);
  const answered = recordOf(item?.target);
  if (item === null || answered?.id !== target.id || answered.kind !== target.kind) return null;
  if (recordOf(item.request) !== null) return { ok: true, data: item.request };
  const refusal = recordOf(item.refusal);
  if (refusal === null || typeof refusal.status !== 'number') return null;
  return { ok: false, status: refusal.status, error: 'Traduction refusée', ...(typeof refusal.code === 'string' ? { code: refusal.code } : {}) };
};

const lotsOf = (asked: readonly Asked[]): readonly (readonly Asked[])[] =>
  [...new Set(asked.map(({ language }) => language))].flatMap((language) => {
    const same = asked.filter((one) => one.language === language);
    return Array.from({ length: Math.ceil(same.length / MOST_TARGETS) }, (_, index) => same.slice(index * MOST_TARGETS, (index + 1) * MOST_TARGETS));
  });

export function createTranslationPost({ transport, identity }: { readonly transport: HttpTransport; readonly identity: () => string | null }) {
  let refusesLots = false;
  let waiting: readonly Asked[] = [];

  const postOne = async ({ target, language, resolve }: Asked): Promise<void> =>
    resolve(await transport.request<unknown>({ method: 'POST', path: translationRequestsEndpoints.root, body: { target, targetLanguage: language } }));

  const postLot = async (lot: readonly Asked[]): Promise<void> => {
    const [first] = lot;
    if (first === undefined) return;
    if (lot.length === 1 || refusesLots) return void (await Promise.all(lot.map(postOne)));
    const body = { targets: lot.map(({ target }) => target), targetLanguage: first.language };
    const answer = await transport.request<unknown>({ method: 'POST', path: translationRequestsEndpoints.root, body });
    if (!answer.ok && answer.status === 400) {
      refusesLots = true;
      return void (await Promise.all(lot.map(postOne)));
    }
    if (!answer.ok) return lot.forEach(({ resolve }) => resolve(answer));
    const items: readonly unknown[] = Array.isArray(answer.data) ? answer.data : [];
    const answers = lot.map((asked, index) => ({ asked, own: answerOf(items[index], asked) }));
    answers.forEach(({ asked, own }) => own !== null && asked.resolve(own));
    await Promise.all(answers.filter(({ own }) => own === null).map(({ asked }) => postOne(asked)));
  };

  const failed = (lot: readonly Asked[]) => () => lot.forEach(({ resolve }) => resolve({ ok: false, status: 0, error: 'Envoi impossible' }));

  const leave = (): void => {
    const current = identity();
    const leaving = waiting;
    waiting = [];
    failed(leaving.filter((asked) => asked.identity !== current))();
    lotsOf(leaving.filter((asked) => asked.identity === current)).forEach((lot) => void postLot(lot).catch(failed(lot)));
  };

  return (target: TranslationTarget, language: string): Promise<ApiResult<unknown>> =>
    new Promise((resolve) => {
      if (waiting.length === 0) setTimeout(leave, 0);
      waiting = [...waiting, { target, language, identity: identity(), resolve }];
    });
}
