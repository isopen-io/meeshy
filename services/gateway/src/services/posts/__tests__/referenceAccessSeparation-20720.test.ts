/**
 * **#20720 — UNE RÉFÉRENCE N'OUVRE PAS LE CONTENU D'UN AUTEUR DONT UN BLOCAGE
 * SÉPARE LE LECTEUR.**
 *
 * `buildViewerVisibilityFilter` ferme désormais le chemin d'AUDIENCE des accès
 * unitaires. Deux d'entre eux ont une voie de SECOURS qui le contourne par
 * construction — `PostService.getPostById` et `recordView` relisent SANS filtre
 * et laissent la seule référence décider — et un troisième la partage
 * (`readableEngagementTarget`). Fermer le filtre sans fermer cette voie
 * n'aurait fermé personne : le lecteur séparé qui tient l'identifiant le tient
 * d'une notification de référence.
 *
 * ─── LA DÉCISION, PRISE EXPLICITEMENT (point 3 de #20720) ─────────────────
 *
 * **Le blocage ferme la voie de la référence.** Être nommé est un acte de
 * l'auteur ; le blocage est un acte POSTÉRIEUR du même auteur, qui révoque le
 * premier. C'est la doctrine que #20205 et #20216 appliquent déjà au
 * commentaire : « la liste le tait, un identifiant gardé d'avant le blocage ne
 * rouvre pas une action dessus ». Une référence gardée d'avant le blocage est le
 * même objet — un droit antérieur que le blocage éteint.
 *
 * Dans l'AUTRE sens aussi : le lecteur qui a bloqué l'auteur ne veut pas de son
 * contenu, et la séparation du dépôt est bidirectionnelle partout ailleurs.
 *
 * La règle vit dans `resolveReferenceAccess` — le SITE UNIQUE du verdict de
 * référence, que les trois accès traversent — et non chez ses appelants : écrite
 * trois fois, elle divergerait trois fois.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { resolveReferenceAccess } from '../referenceAccess';

const NOW = new Date('2026-12-04T12:00:00.000Z');
const HEURE = 3600_000;
const LECTEUR = 'lecteur-20720';
const AUTEUR = 'auteur-20720';

type Blocage = 'aucun' | 'l-auteur-a-bloque' | 'le-lecteur-a-bloque' | 'panne';

/** Répond sur la clause `where.OR` d'`isBlockedBetween` : par SUJET et par SENS. */
function fauxPrisma(blocage: Blocage, reference: unknown = { expiredViewAt: null }) {
  const paire: Readonly<Record<string, readonly [string, string]>> = {
    'l-auteur-a-bloque': [AUTEUR, LECTEUR],
    'le-lecteur-a-bloque': [LECTEUR, AUTEUR],
  };
  return {
    postMention: { findUnique: jest.fn<any>(async () => reference) },
    user: {
      findFirst: jest.fn<any>(async ({ where }: any) => {
        if (blocage === 'panne') throw new Error('mongo indisponible');
        const attendu = paire[blocage];
        const clauses = (where?.OR ?? []) as ReadonlyArray<any>;
        const touche = clauses.some(
          (c) => attendu !== undefined && c?.id === attendu[0] && c?.blockedUserIds?.has === attendu[1],
        );
        return touche ? { id: 'x' } : null;
      }),
    },
  } as any;
}

/** Un contenu VIVANT : hors séparation, la référence rend `granted` sans condition. */
const VIVANT = { id: 'p-20720', authorId: AUTEUR, type: 'STORY', expiresAt: new Date(NOW.getTime() + HEURE) };
const EXPIRE = { id: 'p-20720', authorId: AUTEUR, type: 'STORY', expiresAt: new Date(NOW.getTime() - HEURE) };

describe('#20720 — la référence ne survit pas au blocage', () => {
  it.each<Exclude<Blocage, 'aucun' | 'panne'>>(['l-auteur-a-bloque', 'le-lecteur-a-bloque'])(
    'rend "none" sur un contenu VIVANT quand %s',
    async (blocage) => {
      expect(await resolveReferenceAccess({ prisma: fauxPrisma(blocage), post: VIVANT, viewerId: LECTEUR, now: NOW }))
        .toBe('none');
    },
  );

  it('rend "none" sur un contenu EXPIRÉ dont la fenêtre serait encore ouverte', async () => {
    const prisma = fauxPrisma('l-auteur-a-bloque', { expiredViewAt: new Date(NOW.getTime() - HEURE) });
    expect(await resolveReferenceAccess({ prisma, post: EXPIRE, viewerId: LECTEUR, now: NOW })).toBe('none');
  });

  /** Contrôle POSITIF : sans lui, un verdict qui refuse tout passerait les témoins ci-dessus. */
  it('rend "granted" sans blocage — la référence garde tout son effet', async () => {
    expect(await resolveReferenceAccess({ prisma: fauxPrisma('aucun'), post: VIVANT, viewerId: LECTEUR, now: NOW }))
      .toBe('granted');
  });

  /**
   * FERMÉ. `isBlockedWithAny` rend `true` sur l'échec, et le verdict est donc
   * `none` — le `catch` d'origine de cette fonction rend déjà `none`, ce qui
   * laisse la règle d'audience ordinaire trancher. Les deux chemins d'échec
   * convergent, et c'est voulu.
   */
  it('est FERMÉE sur l’échec de la lecture de blocage', async () => {
    expect(await resolveReferenceAccess({ prisma: fauxPrisma('panne'), post: VIVANT, viewerId: LECTEUR, now: NOW }))
      .toBe('none');
  });

  /**
   * Le lecteur n'est jamais séparé de lui-même, et ce cas ne coûte AUCUNE
   * lecture de blocage : un auteur qui s'est nommé dans son propre contenu
   * traverse le chemin le plus fréquent.
   */
  it('ne lit aucun blocage quand le lecteur est l’auteur', async () => {
    const prisma = fauxPrisma('aucun');
    const sien = { ...VIVANT, authorId: LECTEUR };
    expect(await resolveReferenceAccess({ prisma, post: sien, viewerId: LECTEUR, now: NOW })).toBe('granted');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  /** Un lecteur anonyme n'a ni référence ni blocage : rien n'est lu. */
  it('ne lit RIEN pour un lecteur anonyme', async () => {
    const prisma = fauxPrisma('aucun');
    expect(await resolveReferenceAccess({ prisma, post: VIVANT, viewerId: undefined, now: NOW })).toBe('none');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.postMention.findUnique).not.toHaveBeenCalled();
  });
});
