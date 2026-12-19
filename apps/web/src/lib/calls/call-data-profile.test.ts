import { describe, expect, test } from 'bun:test';

import { acquireCallMedia, acquireCamera, acquireChosenInput, acquireDisplay, videoConstraints } from './call-media';
import { TIER_ENCODING } from './call-quality';
import { audioBitrateFor, DATA_PROFILES, dataProfileOf, negotiatedProfile, opusShapeFor, profiledEncoding, captureShape, resolveDataProfile, type DataProfile, type PathProfile } from './call-data-profile';
import type { LadderLevel } from './call-quality-ladder';

describe('le profil de données d’un appel (#8697)', () => {
  test('sans information de connexion, le réseau est tenu pour du Wi-Fi', () => {
    expect(dataProfileOf(null)).toBe('wifi');
    expect(dataProfileOf({})).toBe('wifi');
    expect(dataProfileOf({ type: 'wifi', effectiveType: '4g' })).toBe('wifi');
  });

  test('un lien cellulaire annoncé par le navigateur ou la coque passe au profil cellulaire', () => {
    expect(dataProfileOf({ type: 'cellular', effectiveType: '4g' })).toBe('cellular');
  });

  test('seule l’économie de données demandée impose le profil économie, même en Wi-Fi', () => {
    expect(dataProfileOf({ type: 'wifi', saveData: true })).toBe('economy');
    expect(dataProfileOf({ type: 'cellular', saveData: true })).toBe('economy');
  });

  /**
   * #19775 — `effectiveType` se déduit de la latence HTTP : un lien rapide mais
   * lointain se dit « 3g ». Il ne décide plus du profil — sinon la vidéo partait
   * en 240×180 à 15 i/s sur une fibre d'hôtel.
   */
  test('un lien annoncé lent par sa latence ne dégrade plus la vidéo : c’est l’estimation de débit qui décide (#19775)', () => {
    expect(dataProfileOf({ effectiveType: '3g' })).toBe('wifi');
    expect(dataProfileOf({ effectiveType: '2g' })).toBe('wifi');
    expect(dataProfileOf({ type: 'cellular', effectiveType: 'slow-2g' })).toBe('cellular');
  });

  test('le barème d\u2019iOS : Opus 32/24/20/16 kb/s, vidéo 1,5 Mb/s, 600 kb/s, 250 kb/s, 150 kb/s dégradé (#24467)', () => {
    expect([DATA_PROFILES.wifi.audioBitrate, DATA_PROFILES.cellular.audioBitrate, DATA_PROFILES.economy.audioBitrate, DATA_PROFILES.degraded.audioBitrate]).toEqual([32_000, 24_000, 20_000, 16_000]);
    expect([DATA_PROFILES.wifi.videoBitrate, DATA_PROFILES.cellular.videoBitrate, DATA_PROFILES.economy.videoBitrate, DATA_PROFILES.degraded.videoBitrate]).toEqual([1_500_000, 600_000, 250_000, 150_000]);
    expect(DATA_PROFILES.degraded).toMatchObject({ maxFramerate: 15, scaleResolutionDownBy: 2, degradationPreference: 'maintain-resolution' });
    expect(DATA_PROFILES.cellular).toMatchObject({ maxFramerate: 24, scaleResolutionDownBy: 1.5, degradationPreference: 'maintain-framerate' });
  });

  test('la voix suit le palier du lien (128/64/24 kb/s) sous le plafond du profil, comme adjustBitrate (iOS)', () => {
    expect(audioBitrateFor('wifi', { rtt: 50, packetLoss: 0 })).toBe(32_000);
    expect(audioBitrateFor('wifi', { rtt: 250, packetLoss: 5 })).toBe(32_000);
    expect(audioBitrateFor('wifi', { rtt: 251, packetLoss: 0 })).toBe(24_000);
    expect(audioBitrateFor('cellular', { rtt: 50, packetLoss: 0 })).toBe(24_000);
    expect(audioBitrateFor('economy', { rtt: 50, packetLoss: 0 })).toBe(20_000);
    expect(audioBitrateFor('degraded', { rtt: 900, packetLoss: 0 })).toBe(16_000);
  });

  test('une gigue soutenue ramène la voix à 24 kb/s même sur un lien rapide ; le profil économie reste en dessous', () => {
    expect(audioBitrateFor('wifi', { rtt: 20, packetLoss: 0, jitterCapped: true })).toBe(24_000);
    expect(audioBitrateFor('economy', { rtt: 20, packetLoss: 0, jitterCapped: true })).toBe(20_000);
  });

  test('le profil plafonne le palier vidéo sans jamais le relever', () => {
    expect(profiledEncoding(TIER_ENCODING.good, 'wifi')).toEqual(TIER_ENCODING.good);
    expect(profiledEncoding(TIER_ENCODING.excellent, 'wifi')).toEqual({ active: true, maxBitrate: 1_500_000, scaleResolutionDownBy: 1, maxFramerate: 30 });
    expect(profiledEncoding(TIER_ENCODING.excellent, 'cellular')).toEqual({ active: true, maxBitrate: 600_000, scaleResolutionDownBy: 1.5, maxFramerate: 24 });
    expect(profiledEncoding(TIER_ENCODING.excellent, 'economy')).toEqual({ active: true, maxBitrate: 250_000, scaleResolutionDownBy: 2, maxFramerate: 15 });
    expect(profiledEncoding(TIER_ENCODING.excellent, 'degraded')).toEqual({ active: true, maxBitrate: 150_000, scaleResolutionDownBy: 2, maxFramerate: 15 });
    expect(profiledEncoding(TIER_ENCODING.critical, 'wifi')).toEqual(TIER_ENCODING.critical);
    expect(profiledEncoding(TIER_ENCODING.frozen, 'wifi')).toEqual(TIER_ENCODING.frozen);
    expect(profiledEncoding(TIER_ENCODING.suspended, 'economy')).toEqual(TIER_ENCODING.suspended);
  });

  /** `CallDataProfile.resolve` (iOS) : un lien mauvais dégrade, seul un lien bon lève ; sur les frontières, pas sur le premier palier. */
  describe('le profil dégradé tient jusqu\u2019à un lien bon (#24467)', () => {
    const resolve = (heuristic: LadderLevel, current: DataProfile, path: PathProfile = 'wifi') => resolveDataProfile({ path, heuristic, current });

    test('poor et critical dégradent, quel que soit le chemin', () => {
      expect(resolve('poor', 'wifi')).toBe('degraded');
      expect(resolve('critical', 'cellular', 'cellular')).toBe('degraded');
      expect(resolve('fair', 'wifi')).toBe('wifi');
    });

    test('un relevé fair garde le profil courant : dégradé reste dégradé, wifi reste wifi', () => {
      expect(resolve('fair', 'degraded')).toBe('degraded');
      expect(resolve('fair', 'cellular', 'cellular')).toBe('cellular');
    });

    test('good lève le dégradé et rend le profil du chemin', () => {
      expect(resolve('good', 'degraded')).toBe('wifi');
      expect(resolve('excellent', 'degraded', 'economy')).toBe('economy');
      expect(resolve('good', 'degraded', 'cellular')).toBe('cellular');
    });
  });

  test('la capture reste bornée à 720p et 15 à 30 images par seconde, en 16:9', () => {
    for (const profile of ['wifi', 'cellular', 'economy', 'degraded'] as const) {
      const shape = captureShape(profile);
      expect(shape.height.max).toBe(720);
      expect(shape.width.max).toBe(1280);
      expect(shape.frameRate.max).toBe(30);
      expect(shape.frameRate.ideal).toBeGreaterThanOrEqual(15);
      expect(shape.aspectRatio.ideal).toBeCloseTo(16 / 9);
    }
  });

  /**
   * #19775 — le cellulaire capture en 720p comme le Wi-Fi : c'est l'encodeur qui
   * descend (débit plafonné, `balanced`), et l'image remonte d'elle-même quand
   * le lien le permet, sans rouvrir la caméra. Seule l'économie capture plus petit,
   * et jamais réduite une seconde fois à l'encodage.
   */
  test('le cellulaire capture en 720p à 30 i/s ; l’économie et le dégradé en 720p à 15 i/s, l’encodeur réduit une seule fois (#24467)', () => {
    expect(captureShape('wifi')).toMatchObject({ width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } });
    expect(captureShape('cellular')).toMatchObject({ width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } });
    expect(captureShape('economy')).toMatchObject({ width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 15 } });
    expect(captureShape('degraded')).toEqual(captureShape('economy'));
  });

  test('la voix demandée au pair suit le même barème ; en économie, la bande élargie suffit', () => {
    expect(opusShapeFor('wifi')).toEqual({ maxAverageBitrate: 32_000 });
    expect(opusShapeFor('cellular')).toEqual({ maxAverageBitrate: 24_000 });
    expect(opusShapeFor('economy')).toEqual({ maxAverageBitrate: 20_000, maxPlaybackRate: 16_000 });
  });

  test('la description suivante (offre, réponse, redémarrage ICE) porte le profil dégradé tant que la boucle le tient, comme iOS applyDataProfile (#24467)', () => {
    expect(opusShapeFor(negotiatedProfile({ path: 'wifi', live: 'degraded' }))).toEqual({ maxAverageBitrate: 16_000 });
    expect(negotiatedProfile({ path: 'cellular', live: 'degraded' })).toBe('degraded');
    expect(negotiatedProfile({ path: 'cellular', live: 'wifi' })).toBe('cellular');
    expect(negotiatedProfile({ path: 'economy', live: undefined })).toBe('economy');
  });

  test('chaque profil dit sa préférence de dégradation à l’encodeur', () => {
    expect(DATA_PROFILES.wifi.degradationPreference).toBe('maintain-framerate');
    expect(DATA_PROFILES.economy.degradationPreference).toBe('maintain-resolution');
  });
});

describe('la caméra d’un appel suit le profil (#8697)', () => {
  const recorder = () => {
    const asked: MediaStreamConstraints[] = [];
    const mediaDevices = {
      getUserMedia: async (constraints?: MediaStreamConstraints) => {
        asked.push(constraints ?? {});
        return { getVideoTracks: () => [{ kind: 'video' }], getAudioTracks: () => [] } as unknown as MediaStream;
      },
    };
    return { asked, mediaDevices };
  };

  test('l’appel vidéo ouvre la caméra à la forme du profil, face gardée', async () => {
    const { asked, mediaDevices } = recorder();
    await acquireCallMedia({ video: true, facing: 'user', profile: 'economy', mediaDevices });
    expect(asked[0]?.video).toEqual({ ...captureShape('economy'), facingMode: 'user' });
  });

  test('la caméra rouverte (bascule, reprise) garde la forme du profil', async () => {
    const { asked, mediaDevices } = recorder();
    await acquireCamera({ facing: 'environment', profile: 'wifi', mediaDevices });
    expect(asked[0]?.video).toEqual({ ...captureShape('wifi'), facingMode: 'environment' });
  });

  test('sans profil, la caméra s’ouvre à la forme du Wi-Fi (#19775)', () => {
    expect(videoConstraints('user')).toEqual({ ...captureShape('wifi'), facingMode: 'user' });
  });

  test('la caméra choisie au sélecteur garde la forme du profil courant (#19775)', async () => {
    const { asked, mediaDevices } = recorder();
    await acquireChosenInput({ kind: 'camera', deviceId: 'cam-2', profile: 'wifi', mediaDevices });
    expect(asked[0]?.video).toMatchObject({ width: { ideal: 1280 }, height: { ideal: 720 }, deviceId: { exact: 'cam-2' } });
  });
});

describe('le partage d’écran reste net (#19777)', () => {
  test('l’écran est demandé jusqu’en 1080p à 15 i/s, marqué « détail » pour l’encodeur', async () => {
    const asked: DisplayMediaStreamOptions[] = [];
    const track = { kind: 'video', contentHint: '' };
    const mediaDevices = {
      getDisplayMedia: async (options?: DisplayMediaStreamOptions) => {
        asked.push(options ?? {});
        return { getVideoTracks: () => [track] } as unknown as MediaStream;
      },
    };
    await acquireDisplay({ mediaDevices });
    expect(asked[0]?.video).toEqual({ width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 15, max: 30 } });
    expect(track.contentHint).toBe('detail');
  });
});
