import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { REPO } from '../../../tools/stickers-generateurs/cadre/index.mjs';

/**
 * ANDROID JOUE LES FILMS DE MEE QUE LE CADRE A MESURÉS (#24022). Le recadrage des films de Mee, de Meo et de
 * Mee & Meo se fait dans la table du web, d'où sortent les films d'iOS ; Android en garde une COPIE
 * (`apps/android/scripts/sync-mee-assets.sh`) et un catalogue généré qui place le texte des Instants
 * (`gen-mee-catalog.mjs`). Une copie restée en arrière rejoue sur Android les films qui sortaient de leur scène,
 * coupés au bord, et pose le texte d'un Instant là où le dessin n'est plus. Aucune CI ne rejouait leur contrôle.
 */
const SDK = join(REPO, 'packages/MeeshySDK/Sources/MeeshyUI/Resources/MeeStickers');
const ANDROID = join(REPO, 'apps/android/sdk-ui/src/main/assets/mee_stickers');

describe('les films de Mee sur Android', () => {
  test('chaque film d’Android est, octet pour octet, celui d’iOS', () => {
    const sdk = readdirSync(SDK).filter((name) => name.endsWith('.lottie')).sort();
    const android = readdirSync(ANDROID).filter((name) => name.endsWith('.lottie')).sort();
    expect(android).toEqual(sdk);
    const stale = sdk.filter((name) => !readFileSync(join(SDK, name)).equals(readFileSync(join(ANDROID, name))));
    expect(stale).toEqual([]);
  });

  test('le catalogue Kotlin des films et des Instants est celui que le générateur produit', () => {
    const run = spawnSync(process.execPath, [join(REPO, 'apps/android/scripts/gen-mee-catalog.mjs'), '--check'], { encoding: 'utf8' });
    expect(run.stderr.split('\n').filter((line) => line.startsWith('dérive'))).toEqual([]);
    expect(run.status).toBe(0);
  });
});
