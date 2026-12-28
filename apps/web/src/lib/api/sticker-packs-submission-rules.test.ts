import { describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from './conversations';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { loadSubmissionRules } from './sticker-packs';

/**
 * **CE QUE LE DÉPÔT D'UN PACK ADMET** (#22860) — l'éditeur lit, avant d'offrir de joindre un film ou de déclarer
 * une combinaison, si leur dépôt est ouvert. Une réponse absente, refusée ou illisible vaut « fermé » : un contrôle
 * qui mènerait à un refus n'est jamais offert sur une supposition.
 */

const depsAnswering = (answer: (request: HttpRequest) => ApiResult<unknown>): { deps: ConversationsDeps; paths: string[] } => {
  const paths: string[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest) => {
      paths.push(`${request.method} ${request.path}`);
      return answer(request) as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway', transport } as unknown as ConversationsDeps, paths };
};

describe('loadSubmissionRules', () => {
  test('lit ce que la passerelle ouvre, à l’adresse du catalogue', async () => {
    const { deps, paths } = depsAnswering(() => ({ ok: true, data: { films: true, combinations: false } }));
    expect(await loadSubmissionRules(deps)).toEqual({ films: true, combinations: false });
    expect(paths).toEqual(['GET /api/v1/sticker-packs/submissions/rules']);
  });

  test('une ancienne passerelle, qui ne connaît pas l’adresse, ferme tout', async () => {
    const { deps } = depsAnswering(() => ({ ok: false, status: 404, error: 'Not found' }));
    expect(await loadSubmissionRules(deps)).toEqual({ films: false, combinations: false });
  });

  test('une passerelle absente ne dit pas « fermé » : la lecture échoue avec son statut et son délai (#26657)', async () => {
    const { deps } = depsAnswering(() => ({ ok: false, status: 503, error: 'Service momentanément indisponible', code: 'SERVICE_SHUTTING_DOWN', retryAfter: 5 }));
    const outcome = await loadSubmissionRules(deps).catch((error: unknown) => error);
    expect(outcome).toMatchObject({ status: 503, code: 'SERVICE_SHUTTING_DOWN', retryAfter: 5 });
  });

  test('une réponse illisible ferme tout, même si un champ dit « ouvert »', async () => {
    const { deps } = depsAnswering(() => ({ ok: true, data: { films: true } }));
    expect(await loadSubmissionRules(deps)).toEqual({ films: false, combinations: false });
    const { deps: odd } = depsAnswering(() => ({ ok: true, data: { films: 'oui', combinations: 1 } }));
    expect(await loadSubmissionRules(odd)).toEqual({ films: false, combinations: false });
  });

  test('sur les données d’essai, les deux dépôts sont ouverts : l’outil se montre en entier', async () => {
    const { deps, paths } = depsAnswering(() => ({ ok: false, status: 500, error: 'never' }));
    expect(await loadSubmissionRules({ ...deps, source: 'fixtures' })).toEqual({ films: true, combinations: true });
    expect(paths).toEqual([]);
  });
});
