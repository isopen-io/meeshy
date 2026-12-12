/**
 * Aucun filtre `NOT` de la passerelle n'écarte en silence les documents où le
 * champ est ABSENT (#8309).
 *
 * Sur MongoDB, Prisma écarte de toute négation — `NOT`, `not`, `notIn`, sur un
 * scalaire comme sur une liste — le document où la clé n'existe pas (mesuré
 * contre `mongo:8` avec le vrai client, 2026-10-02 ; `helpers/mongo-where.ts`
 * en porte les sémantiques). Et Prisma n'écrit pas un champ optionnel qu'on ne
 * lui donne pas. Le journal des appels a été vide pour cette raison (#8294), la
 * page 2 de la liste des conversations perdait chaque conversation sans
 * activité, l'instantané de présence chaque invité anonyme.
 *
 * Deux règles, lues dans le source (commentaires retirés) et dans le schéma :
 *
 * 1. Une LISTE lue sous `NOT` (`has`, `hasSome`, `hasEvery`, `equals`,
 *    `isEmpty`) porte `@default([])`, **ou** figure dans `LISTES_JUSTIFIEES`
 *    avec sa raison. `isSet` n'existe pas sur une liste scalaire — le défaut,
 *    et la migration qui le pose sur l'existant, sont le seul remède typé.
 *    ⚠️ `@default([])` ne prouve que les lignes NEUVES : il ne pose rien sur
 *    celles qui précèdent le champ (796 des 1 214 `CallSession` sans
 *    `invitedUserIds`, #22268). Cette absolution est donc une prémisse mesurée
 *    fausse, et sa réforme est **#23627**.
 * 2. Un scalaire OPTIONNEL lu sous `NOT` dit l'absence à part, dans le même
 *    fichier : `{ champ: { isSet: false } }`. Sinon le site figure ci-dessous,
 *    avec sa raison.
 *
 * Le nom du champ suffit : un même nom déclaré optionnel dans un modèle et
 * requis dans un autre est traité comme optionnel — la garde préfère une entrée
 * justifiée à une absence ratée.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join, relative } from 'path';
import { walk } from './helpers/file-size-sweep';

const SRC_DIR = join(__dirname, '..');
const SCHEMA = join(__dirname, '../../../../packages/shared/prisma/schema.prisma');

const SITES_JUSTIFIES: Readonly<Record<string, string>> = {
  'routes/conversations/messages-search.ts#content': 'Message.content est requis ; seul Post.content est optionnel.',
  'routes/conversations/messages-list-views.ts#content': 'Message.content est requis ; seul Post.content est optionnel.',
  'services/packs/PackPublishers.ts#userId':
    "PartnerProfile.userId est requis (@unique, relation owner) : aucun profil d'éditeur n'en est privé, la négation n'écarte rien (#16274).",
  'services/packs/PublisherNames.ts#userId':
    "PartnerProfile.userId est requis (@unique, relation owner) : aucun profil d'éditeur n'en est privé, la négation n'écarte rien (#16274).",
  'services/relations/sharedMedia.ts#mimeType':
    "MessageAttachment.mimeType est requis : l'onglet Fichiers d'« En commun » (#19200) n'écarte aucune pièce sans type.",
  'routes/attachments/search.ts#mimeType':
    "MessageAttachment.mimeType est requis : la puce Documents (#22448) n'écarte aucune pièce sans type — même collision de nom que Sound.mimeType (optionnel) que services/relations/sharedMedia.ts#mimeType justifie déjà ci-dessus.",
  'services/posts/postReach.ts#sessionId':
    'PostEngagement.sessionId est requis (@unique) ; seul E2EERevokedIdentity.sessionId (#13013) est optionnel.',
  'services/posts/viewerEngagement.ts#parentId':
    "Écarter l'absence est VOULU : on compte les RÉPONSES, qui portent un parentId présent ET non nul — `isSet: true` le dit dans le même filtre.",
};

/**
 * LES NÉGATIONS DE LISTE DONT L'EXCLUSION DE L'ABSENCE EST **VOULUE** (#23626).
 *
 * La règle 1 ci-dessus absout une négation de liste dès que le champ porte
 * `@default([])`. Cette absolution est une PRÉMISSE, et la production l'a
 * mesurée fausse : `@default([])` pose la liste vide sur les lignes NEUVES, et
 * rien sur celles qui PRÉCÈDENT le champ — 796 des 1 214 `CallSession` n'ont
 * pas `invitedUserIds` malgré son défaut (#22268). La réforme de cette règle
 * est **#23627** ; cet inventaire est la moitié qu'un site peut tenir
 * aujourd'hui : dire sa raison plutôt que l'emprunter au schéma.
 *
 * Un site n'y entre que si l'exclusion de l'absence est le verdict JUSTE, et
 * la raison doit le dire en nommant ce que l'absence signifie.
 */
const LISTES_JUSTIFIEES: Readonly<Record<string, string>> = {
  'services/game/SignupActiveDays.ts#signupActiveDays':
    "La purge vide les jours d'activité des comptes de plus de quatorze semaines : une liste ABSENTE est « rien de gardé » (le schéma l'écrit — « compte inscrit avant la mesure »), donc rien à vider, et l'écarter est le verdict juste. La forme positive `isEmpty: false` est INTERDITE ici — elle devient un `$size` que MongoDB refuse sur la population même que ce filtre vise, et le nettoyage journalier levait chaque nuit (#23626, jumelle de #22268).",
};

type Declaration = { readonly kind: 'list' | 'optional' | 'required'; readonly attributes: string };

const declarations = (() => {
  const byField = new Map<string, Declaration[]>();
  const schema = readFileSync(SCHEMA, 'utf8');
  for (const match of schema.matchAll(/^\s+(\w+)\s+\w+(\[\]|\?)?([^\n]*)$/gm)) {
    const kind = match[2] === '[]' ? 'list' : match[2] === '?' ? 'optional' : 'required';
    byField.set(match[1], [...(byField.get(match[1]) ?? []), { kind, attributes: match[3] }]);
  }
  return byField;
})();

const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const productionSources = () =>
  walk(SRC_DIR)
    .filter((file) => file.endsWith('.ts') && !file.includes('__tests__') && !file.endsWith('.test.ts'))
    .map((file) => ({ file: relative(SRC_DIR, file), source: withoutComments(readFileSync(file, 'utf8')) }));

// La forme TABLEAU (`NOT: [{ champ: … }]`) est une négation comme l'autre :
// l'audit adversarial n°2 du lot sessions l'a trouvée hors de la garde (#9642).
const LIST_NEGATION = /NOT:\s*\[?\s*\{\s*(\w+)\s*:\s*\{\s*(?:has|hasSome|hasEvery|equals|isEmpty)\b/g;
const SCALAR_NEGATION = /NOT:\s*\[?\s*\{\s*(\w+)\b/g;

describe('aucune négation n’écarte en silence un document sans le champ (#8309)', () => {
  it('le balayage voit bien des négations — sinon une mesure vide passerait au vert', () => {
    const count = productionSources().reduce((sum, { source }) => sum + [...source.matchAll(SCALAR_NEGATION)].length, 0);
    expect(count).toBeGreaterThan(10);
  });

  it('chaque liste lue sous NOT naît vide (@default([]))', () => {
    const offenders = productionSources().flatMap(({ file, source }) =>
      [...source.matchAll(LIST_NEGATION)]
        .map((match) => match[1])
        .filter((field) =>
          (declarations.get(field) ?? []).some((d) => d.kind === 'list' && !d.attributes.includes('@default([])'))
        )
        .map((field) => `${file}#${field}`)
        .filter((site) => !(site in LISTES_JUSTIFIEES))
    );
    expect(offenders).toEqual([]);
  });

  it('chaque scalaire optionnel lu sous NOT dit l’absence à part, ou figure parmi les sites justifiés', () => {
    const offenders = productionSources().flatMap(({ file, source }) =>
      [...source.matchAll(SCALAR_NEGATION)]
        .map((match) => match[1])
        .filter((field) => (declarations.get(field) ?? []).some((d) => d.kind === 'optional'))
        .filter((field) => !new RegExp(`${field}:\\s*\\{\\s*isSet:\\s*false`).test(source))
        .map((field) => `${file}#${field}`)
        .filter((site) => !(site in SITES_JUSTIFIES))
    );
    expect([...new Set(offenders)]).toEqual([]);
  });

  it('chaque liste justifiée existe encore — une entrée sans site est une dette soldée à retirer', () => {
    const live = new Set(
      productionSources().flatMap(({ file, source }) =>
        [...source.matchAll(LIST_NEGATION)].map((match) => `${file}#${match[1]}`)
      )
    );
    expect(Object.keys(LISTES_JUSTIFIEES).filter((site) => !live.has(site))).toEqual([]);
  });

  it('chaque site justifié existe encore — une entrée sans site est une dette soldée à retirer', () => {
    const live = new Set(
      productionSources().flatMap(({ file, source }) =>
        [...source.matchAll(SCALAR_NEGATION)].map((match) => `${file}#${match[1]}`)
      )
    );
    expect(Object.keys(SITES_JUSTIFIES).filter((site) => !live.has(site))).toEqual([]);
  });
});
