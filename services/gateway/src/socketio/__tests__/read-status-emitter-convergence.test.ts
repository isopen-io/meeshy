/**
 * Qui ÉMET `read-status:updated`, et pourquoi (#21006).
 *
 * ## Pourquoi ce cliquet existe
 *
 * Cet événement a vécu en **quatre** exemplaires composés à la main, et les
 * quatre ont divergé — le doc-comment de `broadcastReadStatus` le raconte : une
 * porte émettait un `Participant.id` là où trois émettaient `null`, une autre
 * livrait l'arriéré de l'acteur à toute la conversation, et la dernière n'a
 * jamais consulté la préférence d'accusés de lecture.
 *
 * Le compte des émetteurs restants a ensuite été écrit **en prose**, dans trois
 * doc-comments successifs, et il a été faux les trois fois :
 *
 * | ce qui était écrit | ce qui était vrai |
 * |---|---|
 * | « le drain est le CINQUIÈME émetteur hors de l'unité » (#20978) | il y en avait trois dedans et deux dehors — réfuté par l'audit du lot lui-même |
 * | « deux émetteurs restent dehors », avec une exonération pour l'un (#20978) | l'exonération était fausse : son agrégat nommait un AUTRE message (#21006) |
 * | — | un seul reste dehors, par décision écrite |
 *
 * > **Un compte en prose dérive au premier émetteur ajouté, et une exonération
 * > en prose dispense justement de regarder.** Le compte vit donc ici, où il
 * > rougit ; aucun doc-comment du dépôt ne le porte plus.
 *
 * ## Ce que ce cliquet garde, et ce qu'il ne peut PAS voir
 *
 * Il est TEXTUEL. Il reconnaît un fichier qui NOMME
 * `SERVER_EVENTS.READ_STATUS_UPDATED` ailleurs que dans l'unité partagée, et
 * rien de plus. Ses angles morts, nommés plutôt que sous-entendus — un cliquet
 * dont la limite n'est pas écrite se lit comme une garde complète :
 *
 * - un émetteur qui obtiendrait le nom de l'événement **autrement** (une
 *   variable, une carte `EVENT_NAME[type]`, une chaîne littérale) lui échappe —
 *   c'est la règle du cycle 105, « chercher une forme fautive par son NOM de
 *   déclaration, c'est manquer tous les sites qui l'obtiennent autrement » ;
 * - il ne juge pas la CHARGE : un appelant de l'unité qui lui déclarerait un
 *   mauvais `messageIds` reste vert ici (c'est l'affaire des témoins de chaque
 *   appelant) ;
 * - il ne compte pas les sites d'APPEL de l'unité, seulement les émetteurs
 *   DEHORS. Le premier nombre monte quand la convergence progresse, donc le
 *   figer travaillerait contre elle.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC = join(__dirname, '..', '..');

/** L'unité partagée elle-même : elle est l'émetteur, pas un contre-exemple. */
const UNITE = 'socketio/broadcastReadStatus.ts';

/**
 * Les émetteurs qui restent DEHORS par décision, chacun avec la raison qui
 * l'autorise et le motif que son site doit porter.
 *
 * Ce n'est pas un inventaire de dette : c'est la liste des sites dont la
 * conversion a été INSTRUITE et jugée net-négative. La distinction est celle que
 * le dépôt tient ailleurs entre `DELIBERATELY_WIDE` et
 * `MEASURED_NOT_INSTRUCTED` — « décidé » et « pas encore regardé » ne sont pas
 * la même phrase, et les confondre transforme une dette en autorisation.
 */
const DIVERGENCES_DECIDEES: ReadonlyArray<{
  readonly file: string;
  readonly raison: string;
  /** Ce que le doc-comment du site doit citer, sans quoi la raison est perdue. */
  readonly motifAuSite: readonly string[];
}> = [
  {
    file: 'socketio/handlers/ConversationHandler.ts',
    raison:
      "rattrapage au JOIN : aucune écriture, aucun acteur, audience d'UNE socket. " +
      "L'unité partagée est un ÉVENTAIL — la convertir rejouerait un rattrapage " +
      'strictement personnel à toute la conversation, à chaque join de chaque membre.',
    motifAuSite: ['#21006', 'ÉVENTAIL'],
  },
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return walk(full);
    return full.endsWith('.ts') ? [full] : [];
  });
}

/** Les fichiers de PRODUCTION qui nomment l'événement, hors témoins et hors unité. */
function emetteursHorsUnite(): string[] {
  return walk(SRC)
    .filter((f) => !f.includes('__tests__'))
    .filter((f) => readFileSync(f, 'utf8').includes('SERVER_EVENTS.READ_STATUS_UPDATED'))
    .map((f) => relative(SRC, f).split('\\').join('/'))
    .filter((rel) => rel !== UNITE)
    .sort();
}

describe('convergence des émetteurs de read-status:updated', () => {
  /**
   * La sonde de vivacité : une garde négative dont le balayage rend `[]` reste
   * verte sans rien prouver. Celle-ci atteste que le balayage VOIT l'unité
   * partagée — donc qu'il lit bien l'arbre et le bon symbole.
   */
  it('le balayage voit l’unité partagée elle-même', () => {
    const unite = join(SRC, UNITE);
    expect(statSync(unite).isFile()).toBe(true);
    expect(readFileSync(unite, 'utf8')).toContain('SERVER_EVENTS.READ_STATUS_UPDATED');
    expect(walk(SRC).length).toBeGreaterThan(300);
  });

  /**
   * LE cliquet. Un émetteur de plus le fait rougir, et la réparation est de
   * CONSOMMER l'unité — pas d'ajouter une ligne à la liste. On n'y ajoute une
   * entrée qu'avec les cinq questions de #21006 répondues et la raison écrite
   * sur le site.
   */
  it('aucun émetteur hors de l’unité, sauf les divergences DÉCIDÉES', () => {
    expect(emetteursHorsUnite()).toEqual(
      DIVERGENCES_DECIDEES.map((d) => d.file).sort(),
    );
  });

  /**
   * Une divergence dont la raison a disparu du site redevient une copie
   * silencieuse : c'est la liste ci-dessus qui l'autorise, et c'est le SITE qui
   * doit l'expliquer à qui l'ouvre.
   */
  it('chaque divergence porte son motif ÉCRIT sur son site', () => {
    for (const { file, motifAuSite } of DIVERGENCES_DECIDEES) {
      const source = readFileSync(join(SRC, file), 'utf8');
      for (const motif of motifAuSite) expect(source).toContain(motif);
    }
  });

  /**
   * La remise automatique a CONSOMMÉ l'unité au même lot : ce témoin interdit le
   * retour de son éventail manuscrit, que trois doc-comments avaient exonéré à
   * tort.
   *
   * ⚠️ Les deux interdits nomment un APPEL (`this.readStatusService.…`), pas le
   * mot. La première rédaction cherchait `getLatestMessageSummary` nu et
   * rougissait sur **le commentaire qui explique pourquoi l'appel est parti** —
   * un balayage textuel ne distingue pas un appel de sa nécrologie, et le
   * resserrer est le seul remède : relâcher le témoin aurait laissé le retour de
   * l'appel passer avec lui.
   */
  it('la remise automatique passe par l’unité et ne compose plus son éventail', () => {
    const source = readFileSync(join(SRC, 'socketio/autoDeliveryReceipt.ts'), 'utf8');
    expect(source).toContain('broadcastReadStatus(');
    expect(source).not.toContain('SERVER_EVENTS.READ_STATUS_UPDATED');
    expect(source).not.toContain('readStatusService.getLatestMessageSummary');
    // Et le handler ne l'a pas gardée en double : la couture DÉLÈGUE.
    const handler = readFileSync(
      join(SRC, 'socketio/handlers/MessageHandler.ts'),
      'utf8',
    );
    expect(handler).not.toContain('SERVER_EVENTS.READ_STATUS_UPDATED');
  });
});
