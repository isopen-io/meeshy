import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { chainTo, staticClosure, WEB_SRC } from '@/test-support/static-import-graph';

/**
 * LE PRÉDICAT OPUS-MT NE VOYAGE PLUS AVEC LE CHUNK DU FIL (#24667) : le fil
 * tenait à 0,36 Ko de son plafond, et le bruit des empreintes suffisait à le
 * faire rougir. `device-translation-request.ts` ne doit donc plus atteindre
 * `opus-mt-routes` par un import statique — seule la voie `import()` compte,
 * comme pour les ports de consentement et de moteur du même fichier.
 */

const requestSource = (): string => readFileSync(join(WEB_SRC, 'lib/view/device-translation-request.ts'), 'utf8');

describe('le prédicat Opus-MT est chargé à la demande (#24667)', () => {
  test('la fermeture statique de device-translation-request.ts n’atteint pas opus-mt-routes', () => {
    const closure = staticClosure(join(WEB_SRC, 'lib/view/device-translation-request.ts'));
    expect(chainTo(closure, join(WEB_SRC, 'lib/device-translation/opus-mt-routes.ts'))).toEqual([]);
  });

  test('la fermeture statique du fil (routes/thread.tsx) n’atteint pas opus-mt-routes', () => {
    /* Démarré à l'entrée, pas au module : un import statique réintroduit
       n'importe où dans le graphe du fil rougirait ici, même si le module
       de la demande gardait sa voie paresseuse. */
    const closure = staticClosure(join(WEB_SRC, 'routes/thread.tsx'));
    expect(chainTo(closure, join(WEB_SRC, 'lib/device-translation/opus-mt-routes.ts'))).toEqual([]);
  });

  test('la demande de traduction n’atteint pas opus-mt-routes statiquement non plus', () => {
    const closure = staticClosure(join(WEB_SRC, 'lib/view/message-translation-request.ts'));
    expect(chainTo(closure, join(WEB_SRC, 'lib/device-translation/opus-mt-routes.ts'))).toEqual([]);
  });

  test('aucune ligne d’import statique ne nomme opus-mt-routes', () => {
    expect(requestSource()).not.toMatch(/^\s*import\s+(?!type\b)[^;]*from\s+['"][^'"]*opus-mt-routes['"]/m);
  });

  test('le prédicat arrive par import(), jamais par un import statique', () => {
    expect(requestSource()).toMatch(/import\(['"](?:@\/lib\/device-translation|\.\.\/device-translation)\/opus-mt-routes['"]\)/);
  });

  test('le fil précharge le prédicat au repos, avec la demande de traduction', () => {
    const threadTranslation = readFileSync(join(WEB_SRC, 'lib/view/use-thread-translation.ts'), 'utf8');
    expect(threadTranslation).toContain('browserIdle');
    expect(threadTranslation).toContain('loadDeviceTranslationSupport');
  });
});
