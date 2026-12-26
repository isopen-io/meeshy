// Message Effect Flags — Bit assignments (source of truth)
// These MUST match MessageEffectFlags in packages/MeeshySDK/Sources/MeeshySDK/Models/MessageEffects.swift

export const MESSAGE_EFFECT_FLAGS = {
    // Lifecycle (bits 0-7)
    EPHEMERAL: 1 << 0,   // 1
    BLURRED:   1 << 1,   // 2
    VIEW_ONCE: 1 << 2,   // 4
    // Flamme-œil (#8302) : toujours avec EPHEMERAL, sans durée — le message
    // disparaît chez chaque lecteur quand il l'a vu puis a quitté la conversation.
    EPHEMERAL_AFTER_READ: 1 << 3, // 8
    // Appearance one-shot (bits 8-15)
    SHAKE:     1 << 8,   // 256
    ZOOM:      1 << 9,   // 512
    EXPLODE:   1 << 10,  // 1024
    CONFETTI:  1 << 11,  // 2048
    FIREWORKS: 1 << 12,  // 4096
    WAOO:      1 << 13,  // 8192
    // Persistent (bits 16-23)
    GLOW:      1 << 16,  // 65536
    PULSE:     1 << 17,  // 131072
    RAINBOW:   1 << 18,  // 262144
    SPARKLE:   1 << 19,  // 524288
} as const;

const LIFECYCLE_MASK =
    MESSAGE_EFFECT_FLAGS.EPHEMERAL | MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ | MESSAGE_EFFECT_FLAGS.BLURRED | MESSAGE_EFFECT_FLAGS.VIEW_ONCE;

/** Éphémère, à vue unique ou flouté : protégé. Miroirs : `hasLifecycleEffect` (Swift), `MessageEffectFlags.hasLifecycle` (Kotlin). */
export function hasLifecycleEffect(flags: number | null | undefined): boolean {
    return hasEffect(flags ?? 0, LIFECYCLE_MASK);
}

export function hasEffect(flags: number, effect: number): boolean {
    return (flags & effect) !== 0;
}

export function mergeEffects(flags: number, ...effects: number[]): number {
    return effects.reduce((acc, e) => acc | e, flags);
}
