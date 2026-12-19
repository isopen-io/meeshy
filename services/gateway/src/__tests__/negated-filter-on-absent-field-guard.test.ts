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
 *    `isEmpty`) figure dans `NEGATIONS_DE_LISTE` avec son VERDICT et sa raison.
 *    `isSet` n'existe pas sur une liste scalaire : il n'y a donc, à ce site,
 *    aucune façon typée de dire « absent », et la décision se prend site par
 *    site.
 * 2. Un scalaire OPTIONNEL lu sous `NOT` dit l'absence à part, dans le même
 *    fichier : `{ champ: { isSet: false } }`. Sinon le site figure ci-dessous,
 *    avec sa raison.
 *
 * **La règle 1 absolvait toute liste portant `@default([])`, et c'était une
 * prémisse mesurée FAUSSE** (#23627). Le défaut pose la liste vide sur les
 * lignes NEUVES, et rien sur celles qui PRÉCÈDENT la colonne : 796 des 1 214
 * `CallSession` n'avaient pas `invitedUserIds` malgré son défaut (#22268), et le
 * schéma l'écrit lui-même d'une autre liste — `GameSeason.creditedSteps` est
 * « absent d'une saison d'avant le sceau ». Un attribut de schéma ne peut pas
 * dire ce que porte l'existant ; seule une reprise de lignes le peut
 * (`scripts/migrations/mongodb/022_backfill_fields_read_under_negation.js`, le
 * site UNIQUE de ces reprises — et qui ne s'exécutait pas du tout avant #23683).
 *
 * > Une PORTÉE est une affirmation, et une JUSTIFICATION aussi. Celle-ci était
 * > de la seconde espèce : elle ne ressemble pas à un inventaire, donc personne
 * > ne la relisait. `@default([])` reste relevé — chaque jugement le DÉCLARE et
 * > le témoin le confronte au schéma — mais il n'absout plus rien.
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
/**
 * La SECONDE racine du monorepo qui instancie un client Prisma. Elle n'est pas
 * dans la portée de cette garde parce qu'elle n'a rien à juger — mesuré, et le
 * témoin de portée ci-dessous le REMESURE à chaque run, au lieu de laisser la
 * phrase vieillir dans ce commentaire (doctrine du cliquet des audiences :
 * une portée est une affirmation).
 */
const AGENT_SRC = join(__dirname, '../../../agent/src');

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
 * LE JUGEMENT D'UNE NÉGATION DE LISTE (#23627).
 *
 * Deux verdicts, et ils ne disent pas la même phrase :
 *
 * - **`voulue`** — écarter la ligne SANS la clé est le verdict JUSTE à ce site,
 *   soit parce que l'absence y signifie précisément ce que la négation retire,
 *   soit parce qu'un aval la REPREND. La raison doit dire lequel des deux, et
 *   nommer l'aval quand il y en a un : c'est lui, pas la clause, qui tient alors
 *   la règle, et le retirer rouvre la perte.
 * - **`reprise`** — l'exclusion est un DÉFAUT qu'aucune clause ne peut fermer,
 *   et qu'aucun aval ne compense. L'entrée porte son issue, et le seul remède
 *   est la reprise des lignes.
 *
 * > « Décidé » et « pas encore réparé » ne sont pas la même phrase, et les
 * > confondre transforme une dette en autorisation — dans un inventaire unique,
 * > on lira toujours « décidé » (doctrine du cliquet des audiences,
 * > `DELIBERATELY_WIDE` / `MEASURED_NOT_INSTRUCTED`).
 *
 * `sansDefaut` déclare qu'au moins une déclaration de liste portant ce nom
 * n'a PAS `@default([])` au schéma : les lignes NEUVES naissent alors sans la
 * clé elles aussi, ce qui est strictement pire. Le témoin le confronte au schéma
 * DANS LES DEUX SENS — un drapeau de trop est aussi faux qu'un drapeau manquant.
 */
type ListNegationRuling = {
  readonly verdict: 'voulue' | 'reprise';
  readonly raison: string;
  /** Requis quand le verdict est `reprise` : l'issue qui porte la reprise des lignes. */
  readonly issue?: string;
  /** À poser quand une déclaration de liste portant ce nom n'a pas `@default([])` au schéma. */
  readonly sansDefaut?: true;
};

const NEGATIONS_DE_LISTE: Readonly<Record<string, ListNegationRuling>> = {
  'services/calls/callHistoryList.ts#invitedUserIds': {
    verdict: 'voulue',
    raison:
      "Une session SANS la liste est un appel en DUO, et la branche `conversation.type != 'direct'` du même `OR` la sert déjà — `isDuoCall` lit d'ailleurs `(call.invitedUserIds ?? []).length === 0`, si bien que le code et le `where` disent enfin la même chose. C'est à ce site que l'absence a été MESURÉE : 796 des 1 214 sessions n'ont pas la clé (#22268). La forme positive `isEmpty: false` est INTERDITE ici — elle devient un `$size` que MongoDB refuse sur ces 796 lignes, et le journal des appels rendait une erreur au lieu du journal.",
  },
  'services/calls/callRecordingRepository.ts#consentedUserIds': {
    verdict: 'voulue',
    raison:
      "La négation garde l'écriture ATOMIQUE et sans doublon ; l'absence qu'elle écarte est REPRISE trois lignes plus bas — `addConsent` relit la liste par un `has` POSITIF, puis pousse sans condition. L'exclusion n'est donc juste que parce qu'elle est COMPENSÉE : retirer cette relecture perd un accord d'enregistrement, et c'est elle, pas la clause, qui tient la règle.",
  },
  'services/game/SeasonService.ts#claimedSteps': {
    verdict: 'voulue',
    raison:
      "Même forme que `consentedUserIds`, depuis #23627 : la négation garde le compare-and-swap, et le compte à zéro est DÉPARTAGÉ par `claimStepOnAbsentList`, qui lit puis écrit la liste entière en transaction. Sans cette reprise, une saison écrite avant la colonne répondait « déjà réclamée » et la récompense se perdait POUR TOUJOURS, chaque nouvelle tentative repassant par le même compte à zéro. La migration 022 pose la liste vide sur ces saisons (#23683), ce qui retire la reprise du chemin nominal sans la rendre inutile.",
  },
  'services/game/SignupActiveDays.ts#signupActiveDays': {
    verdict: 'voulue',
    sansDefaut: true,
    raison:
      "La purge vide les jours d'activité des comptes de plus de quatorze semaines : une liste ABSENTE est « rien de gardé » (le schéma l'écrit — « compte inscrit avant la mesure »), donc rien à vider, et l'écarter est le verdict juste. La forme positive `isEmpty: false` est INTERDITE ici — elle devient un `$size` que MongoDB refuse sur la population même que ce filtre vise, et le nettoyage journalier levait chaque nuit (#23626, jumelle de #22268).",
  },
  'services/posts/postVisibility.ts#visibilityUserIds': {
    verdict: 'reprise',
    issue: '#23678',
    raison:
      "Le FIL écarte une publication « tous mes amis SAUF personne » que la lecture unitaire admet : `matchesPostAudience` lit `post.visibilityUserIds.includes(viewer)` et ne tombe sur `false` que si la liste est là — la liste et la fiche ne disent pas la même chose de la même ligne. Aucune clause ne ferme ce défaut (`isSet` n'existe pas sur une liste scalaire, `equals: []` n'apparie que la liste présente et vide, `isEmpty` est refusé sur la clé absente), et un filtre de liste n'a AUCUN aval qui le compense — contrairement à ses deux voisines ci-dessus. Le seul remède est la reprise des lignes, par la migration 022 — qui couvrait DÉJÀ ce champ et ne s'exécutait pas (#23683).",
  },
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

const sourcesUnder = (root: string) =>
  walk(root, (file) => file.endsWith('.ts'))
    .filter((file) => !file.includes('__tests__') && !file.endsWith('.test.ts'))
    .map((file) => ({ file: relative(root, file), source: withoutComments(readFileSync(file, 'utf8')) }));

const productionSources = () => sourcesUnder(SRC_DIR);

// La forme TABLEAU (`NOT: [{ champ: … }]`) est une négation comme l'autre :
// l'audit adversarial n°2 du lot sessions l'a trouvée hors de la garde (#9642).
const LIST_NEGATION = /NOT:\s*\[?\s*\{\s*(\w+)\s*:\s*\{\s*(?:has|hasSome|hasEvery|equals|isEmpty)\b/g;
const SCALAR_NEGATION = /NOT:\s*\[?\s*\{\s*(\w+)\b/g;

/**
 * Les sites de négation de LISTE, c'est-à-dire ceux dont le champ porte une
 * déclaration de liste au schéma — `equals` étant aussi un opérateur scalaire,
 * c'est cette confrontation, et non l'opérateur, qui décide de la famille.
 */
const listNegationSites = (): readonly string[] =>
  productionSources().flatMap(({ file, source }) =>
    [...source.matchAll(LIST_NEGATION)]
      .filter((match) => (declarations.get(match[1]!) ?? []).some((d) => d.kind === 'list'))
      .map((match) => `${file}#${match[1]}`)
  );

describe('aucune négation n’écarte en silence un document sans le champ (#8309)', () => {
  it('le balayage voit bien des négations — sinon une mesure vide passerait au vert', () => {
    const count = productionSources().reduce((sum, { source }) => sum + [...source.matchAll(SCALAR_NEGATION)].length, 0);
    expect(count).toBeGreaterThan(10);
  });

  it('le balayage voit bien des négations de LISTE — un témoin de règle 1 posé sur une mesure vide ne peut pas tomber', () => {
    expect(new Set(listNegationSites()).size).toBeGreaterThan(3);
  });

  it('chaque liste lue sous NOT porte son VERDICT — `@default([])` n’absout plus rien (#23627)', () => {
    expect([...new Set(listNegationSites())].filter((site) => !(site in NEGATIONS_DE_LISTE))).toEqual([]);
  });

  it('un verdict `reprise` nomme son issue — « pas encore réparé » n’est pas « décidé »', () => {
    const muets = Object.entries(NEGATIONS_DE_LISTE)
      .filter(([, ruling]) => ruling.verdict === 'reprise' && !/^#\d+$/.test(ruling.issue ?? ''))
      .map(([site]) => site);
    expect(muets).toEqual([]);
  });

  it('`sansDefaut` dit ce que le schéma dit, dans les DEUX sens', () => {
    const divergents = Object.entries(NEGATIONS_DE_LISTE)
      .map(([site, ruling]) => {
        const lists = (declarations.get(site.split('#')[1]!) ?? []).filter((d) => d.kind === 'list');
        const parDefaut = lists.length > 0 && lists.every((d) => d.attributes.includes('@default([])'));
        return { site, declare: ruling.sansDefaut === true, mesure: !parDefaut };
      })
      .filter(({ declare, mesure }) => declare !== mesure)
      .map(({ site }) => site);
    expect(divergents).toEqual([]);
  });

  it('la PORTÉE est complète : l’agent ne porte aucune clause `NOT:` à juger', () => {
    const clauses = sourcesUnder(AGENT_SRC).flatMap(({ file, source }) =>
      [...source.matchAll(SCALAR_NEGATION)].map((match) => `${file}#${match[1]}`)
    );
    expect(clauses).toEqual([]);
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

  it('chaque jugement de liste existe encore — une entrée sans site est une dette soldée à retirer', () => {
    const live = new Set(listNegationSites());
    expect(Object.keys(NEGATIONS_DE_LISTE).filter((site) => !live.has(site))).toEqual([]);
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
