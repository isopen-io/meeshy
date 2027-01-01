/**
 * #16718 — le témoin ffmpeg ne doit plus dépendre du runner.
 *
 * Un `ffmpeg` de CI ou d’un poste n’est pas un autre : c’est le MÊME binaire
 * dont le build diffère. La version seule ne dit pas si `zscale` (donc le
 * mappage HDR) est compilé, ni si `libx265`/`libx264`/`aac` sont là : la
 * décision vient de `ffmpeg -filters` et `ffmpeg -encoders`, jamais du
 * numéro de version. Hors CI, une capacité manquante saute la suite EN LE
 * DISANT ; sous CI, elle ROUGIT en nommant l’étape qui installe ffmpeg —
 * jamais un saut silencieux, jamais une désactivation.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  ciDemandsFfmpeg,
  ffmpegCapabilitiesVerdict,
  missingFfmpegCapabilities,
  parseFfmpegEncoders,
  parseFfmpegFilters,
  FFMPEG_BASE_REQUIREMENT,
  FFMPEG_HDR_REQUIREMENT,
  type FfmpegCapabilities,
  type FfmpegCapabilitiesVerdict,
} from './ffmpeg-capabilities';

const verdict = (missing: readonly string[], env: Readonly<Record<string, string | undefined>>): FfmpegCapabilitiesVerdict =>
  ffmpegCapabilitiesVerdict({ missing, env });

const capabilities = (overrides: Partial<FfmpegCapabilities> = {}): FfmpegCapabilities => ({
  ffmpegVersion: 'ffmpeg version 9.1',
  ffprobeVersion: 'ffprobe version 9.1',
  filters: new Set(['setparams', 'scale', 'format', 'tonemap', 'zscale']),
  encoders: new Set(['libx264', 'libx265', 'aac']),
  ...overrides,
});

describe('ciDemandsFfmpeg — « la CI tourne » se lit sur une valeur qui l’affirme', () => {
  it('reconnaît les valeurs affirmatives', () => {
    for (const raw of ['true', '1', 'TRUE', 'yes', ' true ']) {
      expect(ciDemandsFfmpeg({ CI: raw })).toBe(true);
    }
  });

  it('ne compte pas « false », « 0 », le vide ou l’absence comme une promesse', () => {
    for (const raw of ['', '  ', 'false', 'FALSE', '0', ' 0 ']) {
      expect(ciDemandsFfmpeg({ CI: raw })).toBe(false);
    }
    expect(ciDemandsFfmpeg({})).toBe(false);
  });
});

describe('missingFfmpegCapabilities — la décision vient de -filters / -encoders, pas de la version', () => {
  it('rien à signaler quand toutes les capacités demandées sont présentes', () => {
    expect(missingFfmpegCapabilities(capabilities(), FFMPEG_HDR_REQUIREMENT)).toEqual([]);
    expect(missingFfmpegCapabilities(capabilities(), FFMPEG_BASE_REQUIREMENT)).toEqual([]);
  });

  it('une version récente sans `zscale` reste manquante : c’est le build qui compte', () => {
    const withoutZscale = capabilities({ filters: new Set(['setparams', 'scale', 'format', 'tonemap']) });
    expect(missingFfmpegCapabilities(withoutZscale, FFMPEG_HDR_REQUIREMENT)).toEqual(['zscale']);
  });

  it('une version ancienne avec tous les filtres et encodeurs demandés ne manque de rien', () => {
    const oldButCapable = capabilities({ ffmpegVersion: 'ffmpeg version 4.4', ffprobeVersion: 'ffprobe version 4.4' });
    expect(missingFfmpegCapabilities(oldButCapable, FFMPEG_HDR_REQUIREMENT)).toEqual([]);
  });

  it('nomme les encodeurs et `ffprobe` absents, dans l’ordre de la demande', () => {
    const partial = capabilities({
      ffprobeVersion: null,
      encoders: new Set(['libx264']),
      filters: new Set(['scale']),
    });
    expect(
      missingFfmpegCapabilities(partial, { filters: ['scale', 'zscale'], encoders: ['libx264', 'libx265'], ffprobe: true }),
    ).toEqual(['zscale', 'libx265', 'ffprobe']);
  });

  it('ne réclame `ffprobe` que si la demande l’exige', () => {
    const noFfprobe = capabilities({ ffprobeVersion: null });
    expect(missingFfmpegCapabilities(noFfprobe, { filters: ['scale'], encoders: ['libx264'] })).toEqual([]);
    expect(missingFfmpegCapabilities(noFfprobe, { filters: ['scale'], encoders: ['libx264'], ffprobe: false })).toEqual([]);
  });
});

describe('les demandes figées — base et HDR, un seul site', () => {
  it('la base exige les filtres d’étiquetage, les trois encodeurs et `ffprobe`', () => {
    expect(FFMPEG_BASE_REQUIREMENT.ffprobe).toBe(true);
    expect(FFMPEG_BASE_REQUIREMENT.filters).toEqual(expect.arrayContaining(['setparams', 'scale', 'format']));
    expect(FFMPEG_BASE_REQUIREMENT.filters).toHaveLength(3);
    expect(FFMPEG_BASE_REQUIREMENT.encoders).toEqual(expect.arrayContaining(['libx264', 'libx265', 'aac']));
    expect(FFMPEG_BASE_REQUIREMENT.encoders).toHaveLength(3);
  });

  it('l’HDR ajoute `zscale` et `tonemap` à la base, sans en perdre une pièce', () => {
    expect(FFMPEG_HDR_REQUIREMENT.ffprobe).toBe(true);
    expect(FFMPEG_HDR_REQUIREMENT.filters).toEqual(expect.arrayContaining(['zscale', 'tonemap', 'setparams', 'scale', 'format']));
    expect(FFMPEG_HDR_REQUIREMENT.filters).toHaveLength(5);
    expect(FFMPEG_HDR_REQUIREMENT.encoders).toEqual(expect.arrayContaining(['libx264', 'libx265', 'aac']));
    expect(FFMPEG_HDR_REQUIREMENT.encoders).toHaveLength(3);
  });
});

describe('ffmpegCapabilitiesVerdict — absent hors CI : saut nommé ; absent sous CI : rouge nommé', () => {
  it('tourne dès que rien ne manque, que la CI le demande ou non', () => {
    expect(verdict([], {}).kind).toBe('run');
    expect(verdict([], { CI: 'true' }).kind).toBe('run');
  });

  it('saute hors CI, en nommant chaque capacité manquante', () => {
    const v = verdict(['zscale', 'tonemap'], {});
    expect(v.kind).toBe('skip');
    const reason = v.kind === 'skip' ? v.reason : '';
    expect(reason).toContain('zscale');
    expect(reason).toContain('tonemap');
    expect(reason).toMatch(/hors CI/i);
  });

  it('ÉCHOUE sous CI, en nommant la capacité et l’étape qui installe ffmpeg', () => {
    const v = verdict(['zscale'], { CI: 'true' });
    expect(v.kind).toBe('fail');
    const reason = v.kind === 'fail' ? v.reason : '';
    expect(reason).toContain('zscale');
    expect(reason).toContain('.github/workflows/ci.yml');
    expect(reason).toContain('Install ffmpeg');
  });

  it('nomme `ffprobe` comme les filtres et les encodeurs', () => {
    const v = verdict(['ffprobe'], { CI: 'true' });
    expect(v.kind).toBe('fail');
    expect(v.kind === 'fail' ? v.reason : '').toContain('ffprobe');
    expect(verdict(['ffprobe'], {}).kind).toBe('skip');
  });

  it('traite `CI=false` et `CI=0` comme hors CI : saut nommé, pas rouge', () => {
    for (const raw of ['false', '0']) {
      const v = verdict(['zscale'], { CI: raw });
      expect(v.kind).toBe('skip');
      expect(v.kind === 'skip' ? v.reason : '').toContain('zscale');
    }
  });

  it('n’offre aucune échappatoire : aucune autre variable ne rend le saut acceptable sous CI', () => {
    const escapes = ['FFMPEG_OPTIONAL', 'SKIP_FFMPEG', 'MEESHY_FFMPEG_OPTIONAL', 'FFMPEG_REQUIRED'];
    for (const key of escapes) {
      expect(verdict(['zscale'], { CI: 'true', [key]: 'true' }).kind).toBe('fail');
      expect(verdict(['zscale'], { CI: 'true', [key]: 'false' }).kind).toBe('fail');
    }
  });
});

describe('parseFfmpegFilters — le nom est le second jeton, jamais un sous-mot', () => {
  const sample = [
    'Filters:',
    '  T.. = Timeline support',
    '  ------',
    ' .. format            V->V       Convert the input video to one of the specified pixel formats.',
    ' .. scale             V->V       Scale the input video size and/or convert the image format.',
    ' .. scale2ref         VV->VV     Scale the input video size relative to another.',
    ' .S tonemap           V->V       Conversion to/from different dynamic ranges.',
    ' .. setparams         V->V       Force field, or color property for the output video frame.',
    ' .S zscale            V->V       Scale and convert pixel format using libzimg.',
  ].join('\n');

  it('retrouve les filtres demandés', () => {
    const filters = parseFfmpegFilters(sample);
    expect(filters.has('zscale')).toBe(true);
    expect(filters.has('tonemap')).toBe(true);
    expect(filters.has('setparams')).toBe(true);
    expect(filters.has('scale')).toBe(true);
    expect(filters.has('format')).toBe(true);
  });

  it('ne confond ni l’en-tête, ni `scale2ref` avec `scale`', () => {
    expect(parseFfmpegFilters(sample).has('Timeline')).toBe(false);
    const onlyScale2Ref = parseFfmpegFilters('Filters:\n  ------\n .. scale2ref         VV->VV     Scale relative to another.');
    expect(onlyScale2Ref.has('scale')).toBe(false);
    expect(onlyScale2Ref.has('scale2ref')).toBe(true);
  });

  it('une sortie vide ne déclare aucun filtre', () => {
    expect(parseFfmpegFilters('').size).toBe(0);
  });
});

describe('parseFfmpegEncoders — le nom est le second jeton, jamais un préfixe', () => {
  const sample = [
    'Encoders:',
    ' V..... = Video',
    ' ------',
    ' V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (codec h264)',
    ' V....D libx265              libx265 H.265 / HEVC (codec hevc)',
    ' A....D aac                  AAC (Advanced Audio Coding)',
    ' A..... aac_at               aac (AudioToolbox) (codec aac)',
  ].join('\n');

  it('retrouve les encodeurs demandés', () => {
    const encoders = parseFfmpegEncoders(sample);
    expect(encoders.has('libx264')).toBe(true);
    expect(encoders.has('libx265')).toBe(true);
    expect(encoders.has('aac')).toBe(true);
    expect(encoders.has('aac_at')).toBe(true);
  });

  it('ne confond pas `aac_at` avec `aac`', () => {
    const onlyAt = parseFfmpegEncoders('Encoders:\n ------\n A..... aac_at               aac (AudioToolbox) (codec aac)');
    expect(onlyAt.has('aac')).toBe(false);
    expect(onlyAt.has('aac_at')).toBe(true);
  });

  it('une sortie vide ne déclare aucun encodeur', () => {
    expect(parseFfmpegEncoders('').size).toBe(0);
  });
});
