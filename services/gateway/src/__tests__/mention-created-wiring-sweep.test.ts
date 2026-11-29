/**
 * Le cliquet du CÂBLAGE de `mention:created` (#20897).
 *
 * Il existe parce que l'audit adversarial du lot a mesuré que rendre UN site
 * d'appel à la loi du plancher seul laissait **368 suites et 5 035 témoins
 * verts**. Voir le doc-comment de `mention-created-wiring-sweep.ts`.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';

import {
  MENTION_CREATED_CALL_SITES,
  MENTION_FAN_OUT_SITES,
  mentionFanOutCallSites,
  RAW_MENTION_EMITTERS,
  mentionCreatedCallSites,
  sweepMentionCreatedWiring,
  sweepRawMentionEmitters,
} from './mention-created-wiring-sweep';

describe('tout appel de `mention:created` passe le verdict COMPOSÉ', () => {
  /**
   * Le compilateur ne peut pas le tenir : un verdict fabriqué depuis le
   * plancher seul satisfait `NamedReaderVerdict` aussi bien que le composé.
   * **Le type dit la FORME, jamais la PROVENANCE** — d'où ce balayage.
   */
  it('aucun site ne compose son verdict autrement — inventaire VIDE', () => {
    expect(sweepMentionCreatedWiring()).toEqual([]);
  });

  /**
   * Un balayage négatif dont la sonde ne trouve RIEN reste vert : il faut
   * prouver qu'il balaie bien quelque chose, sans quoi il atteste le vide.
   * C'est la discipline de `presence-visibility-viewer-aware-guard`.
   */
  it('et il balaie réellement les appelants DIRECTS', () => {
    expect(mentionCreatedCallSites()).toEqual(MENTION_CREATED_CALL_SITES);
  });

  /**
   * La seconde entrée : l'éventail partagé, qui compose les deux lois lui-même
   * et ne laisse donc plus de couture à oublier au site d'appel. Les deux
   * inventaires ENSEMBLE couvrent les quatre transports d'édition.
   */
  it('et l’autre entrée — l’éventail partagé — est gelée aussi', () => {
    expect(mentionFanOutCallSites()).toEqual(MENTION_FAN_OUT_SITES);
  });
});

describe('les émetteurs de `MENTION_CREATED` hors de l’unité partagée', () => {
  /**
   * Inventaire GELÉ, pas vide — et c'est une DETTE MESURÉE (#20967), jamais une
   * autorisation. Les deux sites sont le chemin d'ENVOI, qui n'a reçu ni le
   * plancher, ni le lien, ni l'appartenance.
   *
   * Quand ce témoin tombe : une entrée EN TROP est un émetteur NEUF, à câbler
   * sur `emitMentionCreated` ; une entrée EN MOINS est un site câblé, et
   * retirer sa ligne fait partie du correctif.
   */
  it('sont exactement les deux du chemin d’ENVOI, gelés avec leur issue', () => {
    expect(sweepRawMentionEmitters()).toEqual(RAW_MENTION_EMITTERS);
  });
});
