/**
 * #20987 — **`SocketTypingSchema.conversationId` était un `z.string()` NU.**
 *
 * C'était le SEUL champ de ce type dans `socket-event-schemas.ts` : son voisin
 * immédiat `SocketViewingSchema` porte `.min(1).max(128)`, et
 * `SocketLocationLiveStopSchema` `.min(1).max(255)`. Donc `''` passait, et une
 * chaîne de la taille d'une trame engine.io — **1 Mo par défaut** — aussi.
 *
 * C'est le seul des correctifs du lot qui ferme la TRAME : la garde posée dans
 * `handleTypingStop` empêche la requête base, elle n'empêche pas Zod de
 * traverser un mégaoctet à chaque paquet, ni `typing:start` de le faire.
 *
 * ─── Pourquoi 128, et pas une borne inventée ─────────────────────────────────
 *
 * Parce que le champ porte la MÊME chose que celui de son voisin — un
 * `conversationId` qui est soit un ObjectId de 24 caractères, soit un
 * identifiant lisible — et que 128 est la borne que ce voisin a déjà choisie.
 * Une troisième borne pour la même donnée serait une troisième affirmation à
 * tenir.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';

import { SocketTypingSchema, SocketViewingSchema } from '../socket-event-schemas';

const OBJECT_ID = '507f1f77bcf86cd799439011';

describe('#20987 — la frontière Zod de la frappe borne son identifiant', () => {
  it('accepte un ObjectId', () => {
    expect(SocketTypingSchema.safeParse({ conversationId: OBJECT_ID }).success).toBe(true);
  });

  it('accepte un identifiant lisible', () => {
    expect(SocketTypingSchema.safeParse({ conversationId: 'meeshy' }).success).toBe(true);
  });

  it('REFUSE la chaîne vide — elle ne nomme aucune conversation', () => {
    expect(SocketTypingSchema.safeParse({ conversationId: '' }).success).toBe(false);
  });

  /**
   * LE témoin du correctif : sans borne, cette chaîne traversait Zod puis
   * partait vers la base. Une trame engine.io fait 1 Mo par défaut.
   */
  it('REFUSE une chaîne hors borne — la trame ne traverse plus la frontière', () => {
    expect(SocketTypingSchema.safeParse({ conversationId: 'x'.repeat(129) }).success).toBe(false);
    expect(SocketTypingSchema.safeParse({ conversationId: 'x'.repeat(100_000) }).success).toBe(false);
  });

  it('à la borne EXACTE, elle passe — 128 est inclusif, comme chez le voisin', () => {
    expect(SocketTypingSchema.safeParse({ conversationId: 'x'.repeat(128) }).success).toBe(true);
  });

  /**
   * La borne n'est pas inventée : c'est celle que le voisin tient déjà pour la
   * même donnée. Ce témoin tombe si l'une des deux dérive de l'autre — une
   * troisième borne pour un `conversationId` serait une troisième affirmation.
   */
  it('porte la MÊME borne que son voisin, pour la même donnée', () => {
    const horsBorne = { conversationId: 'x'.repeat(129) };
    const aLaBorne = { conversationId: 'x'.repeat(128) };

    expect(SocketTypingSchema.safeParse(horsBorne).success).toBe(
      SocketViewingSchema.safeParse(horsBorne).success,
    );
    expect(SocketTypingSchema.safeParse(aLaBorne).success).toBe(
      SocketViewingSchema.safeParse(aLaBorne).success,
    );
  });
});
