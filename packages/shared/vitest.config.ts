import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Budget CHOISI d'un témoin, et non hérité (#23616). Le défaut de vitest
    // est 5 000 ms — une valeur mesurée contre aucune suite de ce dépôt. Le
    // 2026-12-12 à 20:27 UTC elle a rendu ROUGE la tête de `dev` (run
    // 49020610657) sur le balayage Unicode de `sticker-ref.vectors.test.ts`,
    // qui passe en 1 462 ms sur un conteneur au repos : la CI met les 540
    // fichiers de cette suite en concurrence sur le CPU d'un runner, et le
    // facteur de contention mesuré ce jour-là vaut >= 5 000 / 1 462 = 3,42x.
    //
    // Un delai d'attente en temps de MONTRE, sous concurrence, mesure la
    // CHARGE DU RUNNER et non le code : il ne rougit jamais seul, seulement en
    // suite, et son message designe le temoin le plus lent au lieu d'un defaut
    // qui n'existe pas.
    //
    // 30 s = 13,9x le temoin NON declare le plus lent de la suite (2 164 ms,
    // `sticker-catalogue.test.ts`) — le meme ordre de grandeur de marge que le
    // raisonnement deja ratifie pour `behaviour-matrix.test.ts` (60 s pour
    // 4,2 s), et la valeur que le depot emploie deja pour un budget genereux
    // (`services/gateway/jest.config.status-tests.json`, et cinq des treize
    // temoins qui declarent le leur). Elle ne masque pas un blocage : un
    // temoin bloque tombe toujours, 30 s plus tard.
    //
    // Treize temoins declarent deja leur propre budget (30 s a 120 s) : ils
    // gardent le leur, ce reglage ne porte que sur ceux qui ne demandent rien.
    testTimeout: 30_000,
    include: ['**/__tests__/**/*.test.ts', '**/*.test.ts'],
    exclude: ['node_modules', 'dist'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      // Include all tested modules
      include: [
        'utils/**/*.ts',
        'encryption/crypto-adapter.ts',
        'encryption/encryption-utils.ts',
        'encryption/encryption-service.ts',
        'encryption/signal/signal-types.ts',
        'types/encryption.ts',
        'types/role-types.ts',
        'types/status-types.ts',
        'types/conversation.ts',
        'types/delivery-queue.ts',
        'types/attachment-audio.ts',
        'types/audio-transcription.ts',
        'types/audio-effects-timeline.ts',
        'types/attachment-transcription.ts',
        'types/translated-audio.ts',
        'types/notification.ts',
        'types/notification-preferences.ts',
        'types/preferences/notification.ts',
        'types/preferences/video.ts',
        'types/preferences/audio.ts',
        'types/preferences/privacy.ts',
        'types/preferences/message.ts',
        'types/preferences/document.ts',
        'types/preferences/application.ts',
        // types/post.ts intentionally excluded: file contains only TypeScript interfaces/type aliases
        // which emit no executable JavaScript. Coverage would show 0/0 (no lines to cover).
        // The smoke test in __tests__/types/post.test.ts verifies the module loads without error.
        'types/reaction.ts',
        'types/attachment.ts',
      ],
      exclude: ['**/*.d.ts', '**/index.ts', '**/signal-store-interface.ts'],
      // vitest 4's rewritten coverage remapper (ast-v8-to-istanbul) does not honor
      // `/* v8 ignore next */` comment hints (verified: they are silently dropped,
      // not a source/test regression). Thresholds are set to the real measured
      // baseline under vitest 4.1.10 + @vitest/coverage-v8 4.1.10 with a small margin.
      thresholds: {
        branches: 94,
        functions: 93,
        lines: 98,
        statements: 98,
      },
    },
  },
});
