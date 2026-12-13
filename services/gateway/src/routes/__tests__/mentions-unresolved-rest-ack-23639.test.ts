import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * **LE MARQUEUR DE L'ÉDITION REST SURVIT PARCE QU'AUCUN SCHÉMA NE LE SUPPRIME
 * — ET C'EST UN PIÈGE ARMÉ (#23639).**
 *
 * `PUT /messages/:messageId` ne déclare AUCUN `response:`, donc
 * `fast-json-stringify` ne construit pas de sérialiseur et toute clé posée par
 * le gestionnaire traverse. Le marqueur `mentionsUnresolved` y arrive donc chez
 * l'auteur par la propriété la plus fragile qui soit : **une absence de
 * déclaration.**
 *
 * Le dépôt a déjà payé ce schéma trois fois — « réparer une ENVELOPPE arme les
 * déclarations qu'elle contenait », « une non-fuite ACCIDENTELLE se garde par
 * un témoin » (`services/gateway/CLAUDE.md`). Ici la polarité est inverse et la
 * perte est silencieuse : le jour où quelqu'un dote cette route d'un schéma de
 * réponse — pour une raison parfaitement légitime, par exemple documenter la
 * charge — **la clé non déclarée est supprimée, l'auteur cesse d'être averti, et
 * aucun témoin de valeur ne tombe**, puisque l'absence du marqueur est
 * exactement ce que dit une résolution RÉUSSIE.
 *
 * Ce témoin est donc le fil de déclenchement de ce lot-là : il l'oblige à voir
 * ce qu'il ferme. Il garde une PORTE, pas un bug — et il ne prétend rien
 * prouver du comportement servi, que seuls les témoins de contrat de
 * `mentionsResolutionField` et de l'ack socket établissent.
 */

/**
 * Les commentaires sont DÉPOUILLÉS avant tout jugement : sans cela, le
 * doc-comment du site d'appel — qui NOMME le champ et la règle de schéma —
 * répondrait à la place du code, et une occurrence commentée suffirait à
 * certifier une déclaration absente (§ « dépouiller les commentaires »,
 * `services/gateway/CLAUDE.md`).
 */
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

const SOURCE = stripComments(readFileSync(join(__dirname, '..', 'messages-writes.ts'), 'utf8'));

describe('#23639 — l’accusé REST d’édition porte le marqueur, et rien ne le supprime', () => {
  it('pose le marqueur depuis le site UNIQUE, jamais un littéral écrit à la main', () => {
    expect(SOURCE).toContain('...mentionsResolutionField(editedMentions)');
    const literals = SOURCE.match(/mentionsUnresolved\s*:/g) ?? [];
    expect(literals).toEqual([]);
  });

  it('ne le pose que sur l’ACCUSÉ — la diffusion `message:edited` ne le porte pas', () => {
    const occurrences = SOURCE.match(/mentionsResolutionField\(/g) ?? [];
    expect(occurrences).toHaveLength(1);

    const marker = SOURCE.indexOf('...mentionsResolutionField(editedMentions)');
    const ack = SOURCE.lastIndexOf('sendSuccess(reply', marker);
    expect(ack).toBeGreaterThan(-1);
    expect(SOURCE.slice(ack, marker)).not.toContain('emit');
  });

  it('rougit si la route gagne un schéma de réponse qui ne DÉCLARE pas le marqueur', () => {
    const declaresResponseSchema = /\bresponse\s*:\s*\{/.test(SOURCE);
    if (!declaresResponseSchema) {
      expect(declaresResponseSchema).toBe(false);
      return;
    }
    expect(SOURCE).toMatch(/mentionsUnresolved/);
  });
});
