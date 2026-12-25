/**
 * **`snapshotAuthorId` SE LIT AU PREMIER NIVEAU, IL NE S'Y SERT JAMAIS** (#22451).
 *
 * `postScalarSelect` lit la colonne pour décider `copiesEphemeralSource`
 * (`copyMarker.ts`) : toute ligne chargée par `postInclude`,
 * `statusPostSelect` ou `storyPostInclude` la porte donc, et seule la
 * composition (`withMentions` → `withCopyMarkers`) la retire avant le fil. Une
 * ligne qui partirait sans cette composition nommerait l'auteur d'origine
 * d'une copie — ce que le marqueur existe pour taire.
 *
 * Ce cliquet tient l'inventaire des sites qui CHARGENT ces formes, chacun relu
 * le 2026-12-08 : la composition y est appelée sur place, ou (pour
 * `PostService`) chez les routes qui la reçoivent. Quand il tombe : ouvrir le
 * site NEUF et répondre à une question — sa ligne atteint-elle un client sans
 * `withMentions` ? Si oui, la réparation est de composer, jamais d'ajouter une
 * ligne à l'inventaire.
 *
 * **Ce que ce cliquet NE prouve PAS** : que CHAQUE chemin d'un fichier compose.
 * `test_sweep_%s_callsTheComposition` lit le texte : un fichier qui compose
 * sur un chemin et sert une ligne brute sur un autre y reste vert. La
 * relecture du 2026-12-08 a couvert les chemins de diffusion (publication,
 * repartage, édition, `emitPostToAudience`) à la main ; ce test ne garde que
 * l'inventaire et la présence de l'appel.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const COMPOSE_SUR_PLACE = [
  'routes/posts/commentSettings.ts',
  'routes/posts/hashtag.ts',
  'routes/posts/nearby.ts',
  'services/PostFeedService.ts',
  'services/attachments/media-processing/ready-listener.ts',
  'services/posts/PostAudioService.ts',
  'services/posts/communityFeed.ts',
  'services/posts/storyHighlights.ts',
  'services/search/globalPostSearch.ts',
] as const;

/** Rend ses lignes aux routes (`core`, `interactions`, `publication`…), qui composent. */
const REND_AUX_ROUTES_QUI_COMPOSENT = ['services/PostService.ts'] as const;

/** Dérive les formes de liste (`postListSelect`) et n'exécute aucune lecture de publication : ses appelants composent. */
const DERIVE_LES_FORMES = ['services/posts/topComments.ts'] as const;

const racine = path.resolve(__dirname, '../../..');
const LOADERS = /import[^;]*\b(postInclude|statusPostSelect|storyPostInclude|postScalarSelect|postListSelect|storyListSelect)\b[^;]*from/;

function chargeurs(): string[] {
  const sortie = execFileSync('grep', ['-rlE', '--include=*.ts', 'postInclude|statusPostSelect|storyPostInclude|postScalarSelect|postListSelect|storyListSelect', '.'], {
    cwd: racine,
    encoding: 'utf8',
  });
  return sortie
    .split('\n')
    .filter((f) => f.length > 0 && !f.includes('__tests__'))
    .map((f) => f.replace(/^\.\//, ''))
    .filter((f) => LOADERS.test(readFileSync(path.join(racine, f), 'utf8')))
    .sort();
}

describe('#22451 — la colonne de copie ne quitte pas la passerelle au premier niveau', () => {
  it('test_sweep_seesTheLoaders — une garde négative qui rend [] reste verte', () => {
    expect(chargeurs().length).toBeGreaterThan(0);
  });

  it('test_sweep_noNewLoaderOutsideTheAuditedInventory', () => {
    expect(chargeurs()).toEqual([...COMPOSE_SUR_PLACE, ...REND_AUX_ROUTES_QUI_COMPOSENT, ...DERIVE_LES_FORMES].sort());
  });

  it.each(COMPOSE_SUR_PLACE)('test_sweep_%s_callsTheComposition', (fichier) => {
    expect(readFileSync(path.join(racine, fichier), 'utf8')).toMatch(/\bwith(Mentions|CopyMarkers)\(/);
  });
});
