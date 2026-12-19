/**
 * CLIQUET — LES COMPTEURS DE LECTURE NE SE SÉLECTIONNENT QUE LÀ OÙ UNE SORTIE
 * LES PROJETTE (#24846, suivi de #24775).
 *
 * La loi est UNE fonction (`viewStats.ts`) ; elle ne protège que les charges qui
 * passent par elle. Deux fuites ont survécu à #24775 parce qu'elles
 * sélectionnaient la famille ailleurs : la fiche d'administration d'une
 * publication (#24846) et la somme des lectures d'un son (#24840). Ce cliquet
 * énumère les fichiers qui SÉLECTIONNENT un champ de la famille gardée (ou la
 * liste embarquée `storyViews`) et exige que chacun soit déclaré ici, avec la
 * sortie qui le projette. Un site nouveau rougit, et la question à se poser
 * est celle de la déclaration : « quelle sortie fait passer cette valeur par
 * la loi avant qu'elle parte ? ».
 *
 * La famille n'est pas recopiée : elle vient de `VIEW_STAT_COUNTERS` et
 * `VIEW_STAT_BREAKDOWNS`, les mêmes listes que la loi garde.
 *
 * LIMITE, écrite : seul le motif `champ: true` d'un `select` est vu. Une
 * projection par OMISSION (`postScalarSelect`, qui prend tout sauf
 * `storyViews`) ne nomme aucun compteur ; elle part par `withMentions`.
 */
import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { VIEW_STAT_BREAKDOWNS, VIEW_STAT_COUNTERS } from '../viewStats';

const SRC = join(__dirname, '..', '..', '..');

const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : sources(path);
  return /\.ts$/.test(name) && !/\.(test|spec)\.ts$/.test(name) ? [path] : [];
});

const GUARDED = [...VIEW_STAT_COUNTERS, ...VIEW_STAT_BREAKDOWNS, 'storyViews'];
const SELECTS_GUARDED = new RegExp(`\\b(${GUARDED.join('|')})\\s*:\\s*true\\b`);

/** Chaque site, et la sortie qui projette ce qu'il charge. */
const DECLARED_SITES: Readonly<Record<string, string>> = {
  'services/posts/postIncludes.ts': 'les sélections du fil, des stories et des réels : toute charge servie passe par `withMentions`, toute diffusion par `emitPostToAudience`',
  'routes/posts/sounds.ts': '`chargerPostsParSon` (page d’un son) projette chaque publication par `withViewStatsFor`',
  'services/posts/soundStats.ts': '`loadSoundStats` n’additionne que les vues que `mayReadViewStats` ouvre au lecteur (#24840)',
  'services/posts/viewerEngagement.ts': 'la route de la liste des spectateurs, ouverte par `viewerListAccess` (auteur d’une story, ou ADMIN/BIGBOSS sous trace d’audit)',
  'routes/admin/posts.ts': '`servedToAdminReader` (fiche, liste, tendances) : la loi sans exception de rôle, et jamais la liste des spectateurs (#24846)',
  'services/MessageReadStatusService.ts': 'homonyme : `AttachmentStatusEntry.viewCount` compte les vues d’UNE pièce jointe par UN participant, pas les vues d’une publication',
};

const selectingFiles = (): string[] =>
  sources(SRC)
    .filter((path) => SELECTS_GUARDED.test(readFileSync(path, 'utf8')))
    .map((path) => path.slice(SRC.length + 1))
    .sort();

describe('cliquet — les compteurs de lecture d’une publication ne se sélectionnent que chez un site déclaré (#24846)', () => {
  it('aucun fichier non déclaré ne sélectionne la famille gardée', () => {
    expect(selectingFiles().filter((path) => !(path in DECLARED_SITES))).toEqual([]);
  });

  it('chaque site déclaré sélectionne encore la famille — une entrée périmée se retire', () => {
    expect(Object.keys(DECLARED_SITES).sort()).toEqual(selectingFiles().filter((path) => path in DECLARED_SITES));
  });

  it('la famille vue par le cliquet est celle que la loi garde — non vide', () => {
    expect(VIEW_STAT_COUNTERS).toContain('viewCount');
    expect(GUARDED.length).toBeGreaterThan(VIEW_STAT_COUNTERS.length);
  });
});
