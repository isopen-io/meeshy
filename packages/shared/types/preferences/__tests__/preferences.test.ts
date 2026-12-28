/**
 * Tests unitaires pour les schemas Zod de préférences
 * Vérifie la validation, les defaults, et les types
 */

import { describe, test, expect } from 'vitest';
import {
  PrivacyPreferenceSchema,
  PRIVACY_PREFERENCE_DEFAULTS,
  AudioPreferenceSchema,
  AUDIO_PREFERENCE_DEFAULTS,
  MessagePreferenceSchema,
  MESSAGE_PREFERENCE_DEFAULTS,
  NotificationPreferenceSchema,
  NOTIFICATION_PREFERENCE_DEFAULTS,
  VideoPreferenceSchema,
  VIDEO_PREFERENCE_DEFAULTS,
  DocumentPreferenceSchema,
  DOCUMENT_PREFERENCE_DEFAULTS,
  ApplicationPreferenceSchema,
  APPLICATION_PREFERENCE_DEFAULTS
} from '../index';
import { CIRCLE_NOTIFY_DEFAULTS } from '../../../utils/relation-levels';

describe('PrivacyPreferenceSchema', () => {
  test('devrait accepter des données valides', () => {
    const valid = {
      showOnlineStatus: true,
      showLastSeen: false,
      showReadReceipts: true,
      showTypingIndicator: true,
      showForwardSource: false,
      allowContactRequests: true,
      allowGroupInvites: false,
      acceptCallsFromNonContacts: false,
      saveMediaToGallery: false,
      allowAnalytics: true,
      shareUsageData: false,
      blockScreenshots: false,
      hideProfileFromSearch: false,
      notifyContactsOnReturn: false,
      attachCityToPublications: false,
      encryptionPreference: 'optional' as const,
      autoEncryptNewConversations: false,
      showEncryptionStatus: true,
      warnOnUnencrypted: false
    };

    const result = PrivacyPreferenceSchema.parse(valid);
    expect(result).toEqual(valid);
  });

  test('devrait appliquer les valeurs par défaut', () => {
    const result = PrivacyPreferenceSchema.parse({});
    expect(result).toEqual(PRIVACY_PREFERENCE_DEFAULTS);
  });

  test('« Appels hors contacts » est ouvert à tous par défaut (#8073)', () => {
    expect(PrivacyPreferenceSchema.parse({}).acceptCallsFromNonContacts).toBe(true);
  });

  test('« Prévenir mes contacts quand je reviens » est activé par défaut, y compris pour un compte qui ne l’a jamais réglé (#8285)', () => {
    expect(PrivacyPreferenceSchema.parse({}).notifyContactsOnReturn).toBe(true);
    expect(PRIVACY_PREFERENCE_DEFAULTS.notifyContactsOnReturn).toBe(true);
    expect(PrivacyPreferenceSchema.strict().parse({ notifyContactsOnReturn: false }).notifyContactsOnReturn).toBe(false);
  });

  test('joint la ville aux publications par défaut, et l’utilisateur peut la couper', () => {
    expect(PrivacyPreferenceSchema.parse({}).attachCityToPublications).toBe(true);
    expect(PRIVACY_PREFERENCE_DEFAULTS.attachCityToPublications).toBe(true);
    expect(PrivacyPreferenceSchema.strict().parse({ attachCityToPublications: false }).attachCityToPublications).toBe(false);
  });

  test("l'ancienne clé allowCallsFromNonContacts est encore acceptée mais ne ferme plus rien (#8073)", () => {
    const result = PrivacyPreferenceSchema.strict().parse({ allowCallsFromNonContacts: false });
    expect(result.acceptCallsFromNonContacts).toBe(true);
  });

  test('devrait rejeter des types invalides', () => {
    expect(() => {
      PrivacyPreferenceSchema.parse({ showOnlineStatus: 'invalid' });
    }).toThrow();
  });

  test('devrait merger les valeurs partielles avec les defaults', () => {
    const partial = { showOnlineStatus: false };
    const result = PrivacyPreferenceSchema.parse(partial);

    expect(result.showOnlineStatus).toBe(false);
    expect(result.showLastSeen).toBe(PRIVACY_PREFERENCE_DEFAULTS.showLastSeen);
  });
});

describe('AudioPreferenceSchema', () => {
  test('devrait accepter des données valides', () => {
    const valid = {
      transcriptionEnabled: true,
      transcriptionSource: 'server' as const,
      autoTranscribeIncoming: false,
      audioTranslationEnabled: true,
      translatedAudioFormat: 'mp3' as const,
      ttsEnabled: false,
      ttsSpeed: 1.2,
      ttsPitch: 0.9,
      audioQuality: 'high' as const,
      noiseSuppression: true,
      echoCancellation: true,
      voiceProfileEnabled: false,
      voiceCloneQuality: 'balanced' as const,
      voiceCloningExaggeration: 0.5,
      voiceCloningCfgWeight: 0.5,
      voiceCloningTemperature: 1.0,
      voiceCloningTopP: 0.9,
      voiceCloningQualityPreset: 'balanced' as const
    };

    const result = AudioPreferenceSchema.parse(valid);
    expect(result).toEqual(valid);
  });

  test('devrait valider les enums correctement', () => {
    expect(() => {
      AudioPreferenceSchema.parse({ transcriptionSource: 'invalid' });
    }).toThrow();

    const valid = AudioPreferenceSchema.parse({ transcriptionSource: 'auto' });
    expect(valid.transcriptionSource).toBe('auto');
  });

  test('devrait valider les limites numériques', () => {
    // ttsSpeed doit être entre 0.5 et 2.0
    expect(() => {
      AudioPreferenceSchema.parse({ ttsSpeed: 3.0 });
    }).toThrow();

    expect(() => {
      AudioPreferenceSchema.parse({ ttsSpeed: 0.3 });
    }).toThrow();

    const valid = AudioPreferenceSchema.parse({ ttsSpeed: 1.5 });
    expect(valid.ttsSpeed).toBe(1.5);
  });
});

describe('MessagePreferenceSchema', () => {
  test('devrait accepter des données valides', () => {
    const valid = {
      sendOnEnter: false,
      showFormattingToolbar: true,
      enableMarkdown: true,
      enableEmoji: true,
      emojiSkinTone: 'medium' as const,
      autoCorrectEnabled: true,
      spellCheckEnabled: true,
      linkPreviewEnabled: true,
      imagePreviewEnabled: true,
      saveDrafts: true,
      draftExpirationDays: 45,
      defaultFontSize: 'large' as const,
      defaultTextAlign: 'left' as const,
      autoTranslateIncoming: false,
      autoTranslateLanguages: ['fr', 'es'],
      maxCharacterLimit: 5000,
      suggestedRepliesEnabled: false
    };

    const result = MessagePreferenceSchema.parse(valid);
    expect(result).toEqual(valid);
  });

  test('les réponses suggérées sont activées quand le document ne les nomme pas (ancien client, D4 #22886)', () => {
    expect(MessagePreferenceSchema.parse({}).suggestedRepliesEnabled).toBe(true);
    expect(MESSAGE_PREFERENCE_DEFAULTS.suggestedRepliesEnabled).toBe(true);
  });

  test('devrait valider draftExpirationDays entre 1 et 90', () => {
    expect(() => {
      MessagePreferenceSchema.parse({ draftExpirationDays: 0 });
    }).toThrow();

    expect(() => {
      MessagePreferenceSchema.parse({ draftExpirationDays: 100 });
    }).toThrow();

    const valid = MessagePreferenceSchema.parse({ draftExpirationDays: 60 });
    expect(valid.draftExpirationDays).toBe(60);
  });
});

describe('NotificationPreferenceSchema', () => {
  test('devrait accepter des données valides', () => {
    const valid = {
      pushEnabled: true,
      emailEnabled: false,
      soundEnabled: true,
      vibrationEnabled: true,
      newMessageEnabled: true,
      missedCallEnabled: true,
      callsEnabled: false,
      voicemailEnabled: true,
      systemEnabled: false,
      conversationEnabled: true,
      replyEnabled: true,
      mentionEnabled: true,
      reactionEnabled: false,
      contactRequestEnabled: true,
      groupInviteEnabled: true,
      memberJoinedEnabled: false,
      memberLeftEnabled: false,
      dndEnabled: true,
      dndStartTime: '20:00',
      dndEndTime: '07:30',
      dndDays: ['sat', 'sun'] as const,
      dndUtcOffsetMinutes: 540,
      showPreview: true,
      showSenderName: true,
      groupNotifications: true,
      notificationBadgeEnabled: true,
      postLikeEnabled: true,
      postCommentEnabled: true,
      postRepostEnabled: true,
      storyReactionEnabled: true,
      commentReplyEnabled: true,
      commentLikeEnabled: false,
      friendContentEnabled: false,
      contactActivityEnabled: false,
      deviceBatteryEnabled: false,
      deviceUnreachableEnabled: false,
      locationShareEnabled: false,
      bloodProximityEnabled: false,
      gameEnabled: false,
      gamePhotoEnabled: false,
      bringEnabled: false,
      talkieEnabled: false,
      togetherEnabled: false
    };

    const result = NotificationPreferenceSchema.parse(valid);
    expect(result).toEqual({ ...CIRCLE_NOTIFY_DEFAULTS, ...valid });
  });

  test('« Quand un contact revient sur Meeshy » est reçu par défaut (#8285)', () => {
    expect(NotificationPreferenceSchema.parse({}).contactActivityEnabled).toBe(true);
    expect(NOTIFICATION_PREFERENCE_DEFAULTS.contactActivityEnabled).toBe(true);
  });

  test('« Partages de position » est reçu par défaut (#19204)', () => {
    expect(NotificationPreferenceSchema.parse({}).locationShareEnabled).toBe(true);
    expect(NOTIFICATION_PREFERENCE_DEFAULTS.locationShareEnabled).toBe(true);
  });

  test('« Le téléphone de mes Proches est injoignable » est reçu par défaut (#18737)', () => {
    expect(NotificationPreferenceSchema.parse({}).deviceUnreachableEnabled).toBe(true);
    expect(NOTIFICATION_PREFERENCE_DEFAULTS.deviceUnreachableEnabled).toBe(true);
  });

  test('devrait valider le format des heures DND', () => {
    // Format invalide
    expect(() => {
      NotificationPreferenceSchema.parse({ dndStartTime: '25:00' });
    }).toThrow();

    expect(() => {
      NotificationPreferenceSchema.parse({ dndEndTime: '12:60' });
    }).toThrow();

    // Format valide
    const valid = NotificationPreferenceSchema.parse({
      dndStartTime: '23:59',
      dndEndTime: '00:00'
    });
    expect(valid.dndStartTime).toBe('23:59');
    expect(valid.dndEndTime).toBe('00:00');
  });

  test('devrait valider les jours de la semaine', () => {
    expect(() => {
      NotificationPreferenceSchema.parse({ dndDays: ['invalid'] });
    }).toThrow();

    const valid = NotificationPreferenceSchema.parse({
      dndDays: ['mon', 'wed', 'fri']
    });
    expect(valid.dndDays).toEqual(['mon', 'wed', 'fri']);
  });
});

describe('VideoPreferenceSchema', () => {
  test('devrait accepter des données valides', () => {
    const valid = {
      videoQuality: 'high' as const,
      videoBitrate: 2500,
      videoFrameRate: '30' as const,
      videoResolution: '1080p' as const,
      videoCodec: 'VP9' as const,
      mirrorLocalVideo: false,
      videoLayout: 'grid' as const,
      showSelfView: true,
      selfViewPosition: 'top-right' as const,
      backgroundBlurEnabled: true,
      virtualBackgroundEnabled: false,
      hardwareAccelerationEnabled: true,
      adaptiveBitrateEnabled: true,
      autoStartVideo: false,
      autoMuteOnJoin: true
    };

    const result = VideoPreferenceSchema.parse(valid);
    expect(result).toEqual(valid);
  });

  test('devrait valider les limites de bitrate', () => {
    expect(() => {
      VideoPreferenceSchema.parse({ videoBitrate: 50 });
    }).toThrow();

    expect(() => {
      VideoPreferenceSchema.parse({ videoBitrate: 6000 });
    }).toThrow();

    const valid = VideoPreferenceSchema.parse({ videoBitrate: 1500 });
    expect(valid.videoBitrate).toBe(1500);
  });
});

describe('DocumentPreferenceSchema', () => {
  test('devrait accepter des données valides', () => {
    const valid = {
      autoDownloadEnabled: false,
      autoDownloadOnWifi: true,
      autoDownloadMaxSize: 25,
      inlinePreviewEnabled: true,
      previewPdfEnabled: true,
      previewImagesEnabled: true,
      previewVideosEnabled: false,
      storageQuota: 10000,
      autoDeleteOldFiles: true,
      fileRetentionDays: 180,
      compressImagesOnUpload: true,
      imageCompressionQuality: 75,
      allowedFileTypes: ['image/*', 'application/pdf'],
      scanFilesForMalware: true,
      allowExternalLinks: false
    };

    const result = DocumentPreferenceSchema.parse(valid);
    expect(result).toEqual(valid);
  });

  test('la compression forte est un choix explicite, coupé par défaut, et un ancien client sans le champ reste valide (#9885)', () => {
    const ancien = DocumentPreferenceSchema.parse({});
    expect(ancien.compressImagesOnUpload).toBe(false);
    expect(ancien.imageCompressionQuality).toBe(85);
    expect(DOCUMENT_PREFERENCE_DEFAULTS.compressImagesOnUpload).toBe(false);
  });

  test('devrait valider les limites de taille', () => {
    expect(() => {
      DocumentPreferenceSchema.parse({ autoDownloadMaxSize: 0 });
    }).toThrow();

    expect(() => {
      DocumentPreferenceSchema.parse({ autoDownloadMaxSize: 150 });
    }).toThrow();

    const valid = DocumentPreferenceSchema.parse({ autoDownloadMaxSize: 50 });
    expect(valid.autoDownloadMaxSize).toBe(50);
  });

  test('devrait valider fileRetentionDays entre 7 et 365', () => {
    expect(() => {
      DocumentPreferenceSchema.parse({ fileRetentionDays: 5 });
    }).toThrow();

    const valid = DocumentPreferenceSchema.parse({ fileRetentionDays: 30 });
    expect(valid.fileRetentionDays).toBe(30);
  });
});

describe('ApplicationPreferenceSchema', () => {
  test('devrait accepter des données valides', () => {
    const valid = {
      theme: 'dark' as const,
      accentColor: 'purple',
      interfaceLanguage: 'fr',
      autoTranslateEnabled: false,
      fontSize: 'large' as const,
      fontFamily: 'roboto',
      lineHeight: 'relaxed' as const,
      compactMode: true,
      sidebarPosition: 'right' as const,
      showAvatars: false,
      animationsEnabled: false,
      reducedMotion: true,
      highContrastMode: true,
      screenReaderOptimized: true,
      keyboardShortcutsEnabled: true,
      tutorialsCompleted: ['onboarding', 'messaging'],
      betaFeaturesEnabled: true,
      telemetryEnabled: false
    };

    const result = ApplicationPreferenceSchema.parse(valid);
    expect(result).toEqual(valid);
  });

  test('devrait valider les enums de thème', () => {
    expect(() => {
      ApplicationPreferenceSchema.parse({ theme: 'invalid' });
    }).toThrow();

    const themes = ['light', 'dark', 'auto'];
    themes.forEach((theme) => {
      const result = ApplicationPreferenceSchema.parse({ theme });
      expect(result.theme).toBe(theme);
    });
  });

  test('devrait supporter les tutorialsCompleted comme array', () => {
    const valid = ApplicationPreferenceSchema.parse({
      tutorialsCompleted: ['tutorial1', 'tutorial2', 'tutorial3']
    });
    expect(valid.tutorialsCompleted).toHaveLength(3);
  });

  // #4180 — un consentement se prouve par UNE SEULE colonne, horodatée par le
  // serveur. Jusqu'ici ce schéma acceptait les CINQ mêmes noms que les
  // colonnes `User.*ConsentAt` que `VoiceProfileService.updateConsent`
  // horodate côté serveur : un client pouvait donc AFFIRMER un consentement
  // — avec la date de SON choix — via un PATCH de préférences ordinaire, et
  // `ConsentValidationService` donnait PRIORITÉ à cette affirmation sur la
  // colonne serveur. Les quatre témoins ci-dessous remplacent les anciens
  // « conserve »/« accepte null », qui gardaient exactement ce défaut.
  describe('clés de consentement legacy — rejetées, jamais strippées en silence (#4180)', () => {
    const LEGACY_KEYS = [
      'dataProcessingConsentAt',
      'voiceDataConsentAt',
      'voiceProfileConsentAt',
      'voiceCloningConsentAt',
      'voiceCloningEnabledAt',
    ] as const;

    test.each(LEGACY_KEYS)('rejette %s avec une date ISO (le client ne peut plus affirmer un consentement)', (key) => {
      expect(() => {
        ApplicationPreferenceSchema.parse({ [key]: '2026-07-08T10:00:00Z' });
      }).toThrow();
    });

    test.each(LEGACY_KEYS)('rejette %s à null (un retrait explicite reste une AFFIRMATION du client, pas une absence)', (key) => {
      expect(() => {
        ApplicationPreferenceSchema.parse({ [key]: null });
      }).toThrow();
    });

    test('rejette au format .partial() aussi — le chemin réel de PATCH /me/preferences/application', () => {
      // `preference-router-factory.ts` appelle `schema.partial().parse(body)`
      // sur PATCH (submittedFrom) — le témoin ci-dessus, sur `.parse()` nu,
      // ne prouverait pas que la garde survit à `.partial()`, qui enveloppe
      // CHAQUE champ dans un `.optional()` supplémentaire.
      expect(() => {
        ApplicationPreferenceSchema.partial().parse({ voiceCloningEnabledAt: '2026-07-08T10:00:00Z' });
      }).toThrow();
    });

    test('l\'absence des cinq clés continue de parser normalement', () => {
      const result = ApplicationPreferenceSchema.parse({ theme: 'dark' });
      for (const key of LEGACY_KEYS) {
        expect(result[key]).toBeUndefined();
      }
    });
  });

  test('conserve autoTranslateEnabled=false (le rang qui distingue la clé du défaut)', () => {
    // La préférence de traduction automatique n'avait AUCUN store : pas de
    // colonne User, et absente de ce schéma — Zod (mode strip) la supprimait
    // du corps de PATCH /me/preferences/application, donc personne ne pouvait
    // jamais la poser à `false`. Le témoin s'écrit sur `false` : sur `true`,
    // la clé strippée et le défaut rendent le même verdict.
    const result = ApplicationPreferenceSchema.parse({ autoTranslateEnabled: false });
    expect(result.autoTranslateEnabled).toBe(false);
  });

  test('autoTranslateEnabled vaut true par défaut, dans le schéma comme dans les défauts', () => {
    expect(ApplicationPreferenceSchema.parse({}).autoTranslateEnabled).toBe(true);
    expect(APPLICATION_PREFERENCE_DEFAULTS.autoTranslateEnabled).toBe(true);
  });

  test('rejette un autoTranslateEnabled non booléen', () => {
    expect(() => {
      ApplicationPreferenceSchema.parse({ autoTranslateEnabled: 'yes' });
    }).toThrow();
  });
});

describe('Schema.partial() pour updates partiels', () => {
  test('PrivacyPreferenceSchema.partial() devrait accepter un sous-ensemble', () => {
    const partial = PrivacyPreferenceSchema.partial().parse({
      showOnlineStatus: false
    });

    expect(partial.showOnlineStatus).toBe(false);
    // zod v4: `.partial()` ne fait qu'ajouter `.optional()` à chaque champ et
    // conserve le `.default()` interne, qui s'applique donc toujours pour les
    // clés absentes (contrairement à zod v3 qui retournait undefined). Tous les
    // champs de PrivacyPreferenceSchema ayant un default, le sous-ensemble est
    // accepté et les champs non fournis prennent leur valeur par défaut.
    expect(partial.showLastSeen).toBe(true);
  });

  test('NotificationPreferenceSchema.partial() devrait accepter plusieurs champs', () => {
    const partial = NotificationPreferenceSchema.partial().parse({
      pushEnabled: false,
      dndEnabled: true,
      dndStartTime: '21:00'
    });

    expect(partial.pushEnabled).toBe(false);
    expect(partial.dndEnabled).toBe(true);
    expect(partial.dndStartTime).toBe('21:00');
  });
});
