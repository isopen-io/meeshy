/**
 * #20970 — `mention:created` n'a qu'UN émetteur, et c'est celui qui porte la loi.
 *
 * ## Pourquoi un balayage de source, et pas trois témoins de comportement
 *
 * L'audit adversarial de #20897 a mesuré que cet événement avait **TROIS**
 * émetteurs de production quand la décision du lot en annonçait deux : le
 * chemin d'ÉDITION (`emitMentionCreated`, gardé) et deux copies quasi mot pour
 * mot sur le chemin d'ENVOI, qui n'interrogeaient aucune porte de lien. C'est la
 * leçon 261 — la seconde affirmation d'une énumération (« ce sont LES
 * émetteurs ») n'avait pas été vérifiée.
 *
 * Un témoin par émetteur CONNU aurait fermé les deux sites et laissé la classe
 * ouverte : rien n'empêche un quatrième transport d'écrire son propre
 * `io.to(ROOMS.user(x)).emit(MENTION_CREATED, …)`. Ce que ce balayage garde est
 * la PROPRIÉTÉ — un seul site émet — donc il rougit pour un émetteur qui
 * n'existe pas encore, ce qu'aucune liste de sites ne peut faire.
 *
 * C'est le même patron que le cliquet des lectures de participants non bornées
 * (#20020), et pour la même raison écrite là-bas : « une porte se ferme, une
 * porte se contourne, et une porte peut aussi n'avoir jamais été construite
 * parce qu'on a réécrit la requête ».
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(__dirname, '..', '..');

/** Le SEUL module autorisé à émettre l'événement, relatif à `src/`. */
const LE_SITE_UNIQUE = 'socketio/emitMentionCreated.ts';

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return entry === '__tests__' ? [] : sourceFiles(full);
    return entry.endsWith('.ts') && !entry.endsWith('.test.ts') ? [full] : [];
  });

/**
 * Le discriminant est l'ÉMISSION, pas la mention du nom : un module peut citer
 * `MENTION_CREATED` dans un commentaire, un type ou une table de contrat sans
 * rien émettre. On cherche donc `.emit(` suivi du nom de l'événement, sur la
 * même instruction (le dépôt écrit l'émission sur une ou deux lignes).
 */
const emittersOfMentionCreated = (): readonly string[] =>
  sourceFiles(SRC).flatMap((file) => {
    const text = readFileSync(file, 'utf8').replace(/\s+/g, ' ');
    const emits = /\.emit\(\s*(?:SERVER_EVENTS\.MENTION_CREATED|'mention:created'|"mention:created")/.test(text);
    return emits ? [file.slice(SRC.length + 1)] : [];
  });

describe('mention:created — un seul émetteur', () => {
  it('voit bien les sources de la passerelle — sinon un balayage vide passerait au vert', () => {
    expect(sourceFiles(SRC).length).toBeGreaterThan(500);
  });

  it('le site unique émet bien l’événement — sinon le discriminant ne mesure rien', () => {
    expect(emittersOfMentionCreated()).toContain(LE_SITE_UNIQUE);
  });

  /**
   * Le témoin PORTANT. Les deux émetteurs du chemin d'ENVOI
   * (`handlers/MessageHandler.ts`, `MeeshySocketIOManager.ts`) doivent avoir
   * convergé vers le site unique : sans cela, un inscrit entré par un lien ÉCHU
   * reçoit le texte d'un message NEUF qui le nomme, pendant que
   * `GET …/messages` lui répond `403 SHARE_LINK_EXPIRED`.
   */
  it('AUCUN autre module de production n’émet `mention:created`', () => {
    expect(emittersOfMentionCreated()).toEqual([LE_SITE_UNIQUE]);
  });
});
