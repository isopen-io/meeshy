import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Budget CHOISI d'un témoin, et non hérité (#23616). Le défaut de vitest
    // est 5 000 ms — une valeur mesurée contre aucune suite de ce dépôt.
    //
    // Un délai d'attente en temps de MONTRE, sous concurrence, mesure la
    // CHARGE DU RUNNER et non le code. Mesuré ici, le 2026-12-12, sur 4 cœurs :
    // un témoin à 185 ms isolé (`sticker-catalogue.test.ts`) rend 2 164 ms
    // quand la suite tourne, soit un facteur de 11,7x. La CI lance les 541
    // fichiers de cette suite sur un runner plus étroit encore, et le job
    // `Tests · shared` a dépassé les 5 s DEUX fois sur `dev` sans qu'une ligne
    // de `packages/shared` ait changé (runs 48856868778 et 49020610657 — 13 587
    // témoins verts sur 13 588, le rouge nommant à chaque fois le témoin le
    // plus lent au lieu d'un défaut, qui n'existait pas).
    //
    // 30 s = 21,6x le témoin NON déclaré le plus lent de la suite (1 391 ms en
    // suite, 1 232 ms isolé : `__tests__/ci/socket-event-emitter-gate.test.ts`)
    // — le même ordre de grandeur de marge que le raisonnement déjà ratifié
    // pour `behaviour-matrix.test.ts` (60 s pour 4,2 s), et la valeur que le
    // dépôt emploie déjà pour un budget généreux
    // (`services/gateway/jest.config.status-tests.json`). Elle ne masque pas un
    // blocage : un témoin bloqué tombe toujours, 30 s plus tard.
    //
    // Quatorze témoins déclarent déjà le leur (30 s à 120 s) : ils gardent le
    // leur, ce réglage ne porte que sur les 9 508 qui ne demandent rien.
    testTimeout: 30_000,
    // Les fichiers partagent leurs workers (#23617) : en relancer un par fichier
    // coûtait un quart de la suite. Un témoin qui ne tombe qu'ici dépend de
    // l'ordre des fichiers : c'est lui qui se corrige, pas ce réglage.
    isolate: false,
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
