import { describe, it, expect } from 'vitest';
import {
  TRACE_KINDS,
  TRACE_PREFERENCE_KEY,
  admissibleDeferredTraceAt,
  disclosureOfInteraction,
  ghostModePrivacyPatch,
  isDisclosedThrough,
  isTraceGhost,
  resolveTraceVisibility,
  sharesTrace,
  traceGhostState,
  type StoredTracePreferences,
  type TraceKind,
} from '../utils/trace-visibility';
import { PrivacyPreferenceSchema, PRIVACY_PREFERENCE_DEFAULTS } from '../types/preferences/privacy';

// Mode fantôme — directive porteur 2026-12-20, qui tranche #19386 :
// « Chacune de ces configurations est réciproque. »

const allOff: StoredTracePreferences = {
  showDeliveryReceipts: false,
  showReadReceipts: false,
  showStoryViews: false,
  showConversationPresence: false,
  showTypingIndicator: false,
  showMediaConsumption: false,
};

describe('les six traces et leurs clés', () => {
  it('nomme exactement six traces, chacune portée par une clé privacy', () => {
    expect([...TRACE_KINDS].sort()).toEqual(
      ['activity', 'conversationPresence', 'delivery', 'mediaConsumption', 'read', 'storyView'].sort(),
    );
    expect(TRACE_PREFERENCE_KEY).toEqual({
      delivery: 'showDeliveryReceipts',
      read: 'showReadReceipts',
      storyView: 'showStoryViews',
      conversationPresence: 'showConversationPresence',
      activity: 'showTypingIndicator',
      mediaConsumption: 'showMediaConsumption',
    });
  });

  it('chaque clé est déclarée par le schéma privacy, sinon le client ne pourrait pas l écrire', () => {
    const shape = PrivacyPreferenceSchema.shape as Record<string, unknown>;
    Object.values(TRACE_PREFERENCE_KEY).forEach((key) => expect(shape[key]).toBeDefined());
  });

  it('les clés nouvelles n ont AUCUN défaut stocké : un défaut écrirait true et romprait l héritage', () => {
    const parsed = PrivacyPreferenceSchema.parse({ showReadReceipts: false });
    expect(parsed).not.toHaveProperty('showDeliveryReceipts');
    expect(parsed).not.toHaveProperty('showStoryViews');
    expect(parsed).not.toHaveProperty('showConversationPresence');
    expect(parsed).not.toHaveProperty('showMediaConsumption');
    expect(PRIVACY_PREFERENCE_DEFAULTS).not.toHaveProperty('showDeliveryReceipts');
  });
});

describe('sharesTrace — une clé absente reproduit le comportement d avant le mode fantôme', () => {
  it('un document vide ou absent partage tout', () => {
    TRACE_KINDS.forEach((kind) => {
      expect(sharesTrace(null, kind)).toBe(true);
      expect(sharesTrace(undefined, kind)).toBe(true);
      expect(sharesTrace({}, kind)).toBe(true);
    });
  });

  it('la remise absente hérite de showReadReceipts — aujourd hui couper la lecture tait aussi la remise', () => {
    expect(sharesTrace({ showReadReceipts: false }, 'delivery')).toBe(false);
    expect(sharesTrace({ showReadReceipts: true }, 'delivery')).toBe(true);
  });

  it('la remise posée explicitement gagne sur l héritage', () => {
    expect(sharesTrace({ showReadReceipts: false, showDeliveryReceipts: true }, 'delivery')).toBe(true);
    expect(sharesTrace({ showReadReceipts: true, showDeliveryReceipts: false }, 'delivery')).toBe(false);
  });

  it('la lecture exige la remise : lire révèle qu on a reçu', () => {
    expect(sharesTrace({ showReadReceipts: true, showDeliveryReceipts: false }, 'read')).toBe(false);
    expect(sharesTrace({ showReadReceipts: false, showDeliveryReceipts: true }, 'read')).toBe(false);
    expect(sharesTrace({ showReadReceipts: true, showDeliveryReceipts: true }, 'read')).toBe(true);
  });

  it('la présence dans la conversation absente hérite de showOnlineStatus (#8892)', () => {
    expect(sharesTrace({ showOnlineStatus: false }, 'conversationPresence')).toBe(false);
    expect(sharesTrace({ showOnlineStatus: false, showConversationPresence: true }, 'conversationPresence')).toBe(true);
  });

  it('la consommation d un média absente hérite de la lecture EFFECTIVE (#3907)', () => {
    expect(sharesTrace({ showReadReceipts: false }, 'mediaConsumption')).toBe(false);
    expect(sharesTrace({ showDeliveryReceipts: false }, 'mediaConsumption')).toBe(false);
    expect(sharesTrace({ showReadReceipts: false, showMediaConsumption: true }, 'mediaConsumption')).toBe(true);
  });

  it('les vues de story et l activité ne se règlent que par leur clé', () => {
    expect(sharesTrace({ showReadReceipts: false }, 'storyView')).toBe(true);
    expect(sharesTrace({ showStoryViews: false }, 'storyView')).toBe(false);
    expect(sharesTrace({ showTypingIndicator: false }, 'activity')).toBe(false);
  });

  it('seul un booléen false refuse : une valeur polluée ne vaut pas consentement retiré', () => {
    const polluted = { showStoryViews: 'non' } as unknown as StoredTracePreferences;
    expect(sharesTrace(polluted, 'storyView')).toBe(true);
  });
});

describe('resolveTraceVisibility — réciproque, et une interaction ne divulgue que la trace du sujet', () => {
  const base = { isSelf: false, bloodBond: false, subjectShares: true, viewerShares: true, disclosed: false };

  it('visible quand les deux partagent', () => {
    expect(resolveTraceVisibility(base)).toBe(true);
  });

  it('le sujet qui ne partage pas est tu', () => {
    expect(resolveTraceVisibility({ ...base, subjectShares: false })).toBe(false);
  });

  it('qui se cache ne voit pas — la moitié que le dépôt n appliquait nulle part (#19386)', () => {
    expect(resolveTraceVisibility({ ...base, viewerShares: false })).toBe(false);
  });

  it('se cacher n est pas s aveugler soi-même', () => {
    expect(resolveTraceVisibility({ ...base, isSelf: true, subjectShares: false, viewerShares: false })).toBe(true);
  });

  it('une interaction divulgue la trace d un sujet fantôme', () => {
    expect(resolveTraceVisibility({ ...base, subjectShares: false, disclosed: true })).toBe(true);
  });

  it('une divulgation n ouvre pas les yeux d un lecteur fantôme', () => {
    expect(resolveTraceVisibility({ ...base, subjectShares: false, viewerShares: false, disclosed: true })).toBe(false);
  });
});

describe('resolveTraceVisibility — entre Sangs, le mode fantôme ne retient rien (#25217)', () => {
  const ghosts = { isSelf: false, bloodBond: true, subjectShares: false, viewerShares: false, disclosed: false };

  it('un Sang lit la trace d un sujet fantôme', () => {
    expect(resolveTraceVisibility({ ...ghosts, viewerShares: true })).toBe(true);
  });

  it('un lecteur fantôme reçoit la trace de son Sang', () => {
    expect(resolveTraceVisibility({ ...ghosts, subjectShares: true })).toBe(true);
  });

  it('deux fantômes du même Sang se voient', () => {
    expect(resolveTraceVisibility(ghosts)).toBe(true);
  });

  it('sans lien de Sang, les mêmes réglages retiennent', () => {
    expect(resolveTraceVisibility({ ...ghosts, bloodBond: false })).toBe(false);
  });
});

describe('le mode fantôme : un interrupteur qui pose les six traces', () => {
  it('le patch d entrée coupe les six clés, celui de sortie les rallume', () => {
    expect(ghostModePrivacyPatch(true)).toEqual(allOff);
    const off = ghostModePrivacyPatch(false);
    Object.values(off).forEach((value) => expect(value).toBe(true));
    expect(Object.keys(off).sort()).toEqual(Object.keys(allOff).sort());
  });

  it('le patch passe la validation stricte du schéma', () => {
    expect(PrivacyPreferenceSchema.strict().safeParse(ghostModePrivacyPatch(true)).success).toBe(true);
  });

  it('isTraceGhost se lit sur l effet, pas sur les clés : la lecture coupée et la remise héritée suffisent', () => {
    expect(isTraceGhost(allOff)).toBe(true);
    expect(isTraceGhost({ ...allOff, showStoryViews: true })).toBe(false);
    expect(isTraceGhost({})).toBe(false);
  });

  it('traceGhostState dit on, off ou partiel pour l interrupteur', () => {
    expect(traceGhostState(allOff)).toBe('on');
    expect(traceGhostState({})).toBe('off');
    expect(traceGhostState({ showStoryViews: false })).toBe('partial');
  });
});

describe('la sortie par interaction', () => {
  const at = new Date('2026-12-20T10:00:00.000Z');

  it('réagir à un message, y répondre, envoyer ou voter divulgue remise et lecture jusqu au message touché', () => {
    (['reaction', 'reply', 'send', 'vote'] as const).forEach((gesture) => {
      expect(
        disclosureOfInteraction({ target: 'message', gesture, conversationId: 'c1', messageCreatedAt: at }),
      ).toEqual({ scope: 'conversation', conversationId: 'c1', through: at, traces: ['delivery', 'read'] });
    });
  });

  it('réagir à un média joué divulgue remise et consommation ; non joué, la remise seule', () => {
    expect(disclosureOfInteraction({ target: 'media', attachmentId: 'a1', played: true })).toEqual({
      scope: 'attachment',
      attachmentId: 'a1',
      traces: ['delivery', 'mediaConsumption'],
    });
    expect(disclosureOfInteraction({ target: 'media', attachmentId: 'a1', played: false })).toEqual({
      scope: 'attachment',
      attachmentId: 'a1',
      traces: ['delivery'],
    });
  });

  it('réagir à une story divulgue la vue de cette story', () => {
    expect(disclosureOfInteraction({ target: 'story', postId: 'p1' })).toEqual({
      scope: 'post',
      postId: 'p1',
      traces: ['storyView'],
    });
  });

  it('le filigrane couvre le message touché et ceux qui le précèdent, rien après', () => {
    expect(isDisclosedThrough(new Date('2026-12-20T09:59:59.000Z'), at)).toBe(true);
    expect(isDisclosedThrough(at, at)).toBe(true);
    expect(isDisclosedThrough(new Date('2026-12-20T10:00:00.001Z'), at)).toBe(false);
    expect(isDisclosedThrough(at, null)).toBe(false);
  });
});

describe('admissibleDeferredTraceAt — une trace transmise en différé garde son heure, sans antidatage', () => {
  const floor = new Date('2026-12-20T10:00:00.000Z');
  const now = new Date('2026-12-20T12:00:00.000Z');

  it('garde l heure réelle quand elle est admissible', () => {
    const claimed = new Date('2026-12-20T11:00:00.000Z');
    expect(admissibleDeferredTraceAt({ claimedAt: claimed, floor, now })).toEqual(claimed);
  });

  it('ne laisse pas forger une lecture antérieure à la réception', () => {
    expect(admissibleDeferredTraceAt({ claimedAt: new Date('2026-12-19T00:00:00.000Z'), floor, now })).toEqual(floor);
  });

  it('ne laisse pas dater une trace dans le futur', () => {
    expect(admissibleDeferredTraceAt({ claimedAt: new Date('2027-01-01T00:00:00.000Z'), floor, now })).toEqual(now);
  });

  it('refuse une date illisible', () => {
    expect(admissibleDeferredTraceAt({ claimedAt: new Date('invalide'), floor, now })).toBeNull();
  });

  it('refuse un plancher postérieur à maintenant : la trace ne peut pas encore exister', () => {
    expect(admissibleDeferredTraceAt({ claimedAt: now, floor: new Date('2026-12-21T00:00:00.000Z'), now })).toBeNull();
  });
});

describe('typage', () => {
  it('TraceKind couvre exactement TRACE_KINDS', () => {
    const kinds: readonly TraceKind[] = TRACE_KINDS;
    expect(kinds.length).toBe(6);
  });
});
