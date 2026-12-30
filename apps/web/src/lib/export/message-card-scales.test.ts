import { describe, expect, test } from 'bun:test';

import {
  CARD_SCALE_MAX,
  CARD_SCALE_MIN,
  CARD_SCALE_PARTS,
  CARD_SCALE_SNAP,
  cardScaleOf,
  isIdentityScales,
  parseCardScales,
  pinched,
  type CardScalePart,
  type CardScales,
} from './message-card-scales';

describe('les échelles des parties (#8997, miroir de MessageCardScales iOS)', () => {
  test('la borne est de moitié au double et l’aimant vaut 0,04', () => {
    expect([CARD_SCALE_MIN, CARD_SCALE_MAX, CARD_SCALE_SNAP]).toEqual([0.5, 2, 0.04]);
  });

  test('les parties pincables sont l’en-tête, la citation, la réponse, les médias et la transcription — jamais la liaison ni le fond', () => {
    expect(CARD_SCALE_PARTS).toEqual(['header', 'quote', 'reply', 'media', 'transcript']);
  });

  test('sans enregistrement, chaque partie vaut 1,0', () => {
    const scales: CardScales = {};
    expect(CARD_SCALE_PARTS.map((part) => cardScaleOf(scales, part))).toEqual([1, 1, 1, 1, 1]);
    expect(isIdentityScales(scales)).toBe(true);
  });

  test('un pincement multiplie l’échelle rendue et l’enregistre', () => {
    expect(pinched({}, 'reply', 1.5)).toEqual({ reply: 1.5 });
    expect(pinched({ reply: 1.5 }, 'reply', 1.2)).toEqual({ reply: 1.8 });
    expect(pinched({ reply: 1.5 }, 'reply', 0.5)).toEqual({ reply: 0.75 });
  });

  test('le pincement est borné de moitié au double', () => {
    expect(pinched({}, 'quote', 3)).toEqual({ quote: 2 });
    expect(pinched({}, 'quote', 0.2)).toEqual({ quote: 0.5 });
    expect(pinched({ quote: 2 }, 'quote', 2)).toEqual({ quote: 2 });
  });

  test('un facteur invalide ne change rien', () => {
    expect(pinched({ reply: 1.5 }, 'reply', 0)).toEqual({ reply: 1.5 });
    expect(pinched({ reply: 1.5 }, 'reply', -1)).toEqual({ reply: 1.5 });
    expect(pinched({ reply: 1.5 }, 'reply', Number.NaN)).toEqual({ reply: 1.5 });
  });

  test('tout près de 100 %, l’échelle s’aimante : la partie sort de l’enregistrement', () => {
    expect(pinched({}, 'media', 1.03)).toEqual({});
    expect(pinched({}, 'media', 0.97)).toEqual({});
    expect(pinched({ media: 1.5 }, 'media', 1 / 1.5)).toEqual({});
    expect(pinched({}, 'media', 1.05)).toEqual({ media: 1.05 });
    expect(pinched({}, 'media', 0.95)).toEqual({ media: 0.95 });
  });

  test('la limite de place borne l’échelle RENDUE avant de multiplier : le geste ne promet jamais une taille que la carte ne peindra', () => {
    expect(pinched({ media: 2 }, 'media', 1, 1.25)).toEqual({ media: 1.25 });
    expect(pinched({ media: 1.5 }, 'media', 2, 1.6)).toEqual({ media: 1.6 });
    expect(pinched({ media: 1.5 }, 'media', 0.5, 1.6)).toEqual({ media: 0.75 });
  });

  test('une partie inconnue est ignorée', () => {
    expect(pinched({}, 'background' as CardScalePart, 2)).toEqual({});
    expect(pinched({}, 'link' as CardScalePart, 2)).toEqual({});
    expect(pinched({ reply: 1.5 }, 'background' as CardScalePart, 2)).toEqual({ reply: 1.5 });
  });

  test('un pincement ne mute pas les échelles entrées', () => {
    const scales: CardScales = { reply: 1.5 };
    pinched(scales, 'reply', 2);
    expect(scales).toEqual({ reply: 1.5 });
  });

  describe('parseCardScales — lecture tolérante d’une forme enregistrée', () => {
    test('les parties connues et bornées passent ; les autres tombent', () => {
      expect(parseCardScales({ header: 1.5, media: 3, quote: 0.2, background: 2, reply: 'large', transcript: Number.NaN })).toEqual({ header: 1.5, media: 2, quote: 0.5 });
    });

    test('une valeur aimantée à 1,0 ne s’enregistre pas', () => {
      expect(parseCardScales({ reply: 1.02 })).toEqual({});
      expect(parseCardScales({ reply: 1 })).toEqual({});
    });

    test('une forme abîmée relit l’identité', () => {
      expect(parseCardScales(undefined)).toEqual({});
      expect(parseCardScales(null)).toEqual({});
      expect(parseCardScales('reply')).toEqual({});
      expect(parseCardScales([1.5])).toEqual({});
    });

    test('l’identité n’est pas une échelle, et une échelle non identité l’est', () => {
      expect(isIdentityScales(parseCardScales({}))).toBe(true);
      expect(isIdentityScales(parseCardScales({ header: 1.5 }))).toBe(false);
    });
  });
});
