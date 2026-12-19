package me.meeshy.sdk.model.composer

import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffectOption
import me.meeshy.sdk.model.MessageEffects

/**
 * Le détail d'une protection ou d'un effet armé s'affiche quelques secondes, puis disparaît (#22489, loi 12 de
 * `docs/product/barre-de-saisie-vue-finale.md`) — miroir d'iOS `ComposerProtectionNotice` (Android #24430). Ensuite
 * seule la couleur de l'outil, dans la rangée, dit ce qui est armé ; désarmer retire le détail tout de suite. Il paraît
 * et part seul, sans décompte (iOS #24574).
 */
public sealed interface ComposerProtectionNotice {

    /** La protection annoncée ; `null` pour un effet d'apparition ou en continu, qui prend l'accent de la conversation. */
    public val protection: ComposerProtection?

    public data class Ephemeral(val choice: EphemeralChoice) : ComposerProtectionNotice {
        override val protection: ComposerProtection get() = ComposerProtection.EPHEMERAL
    }

    public data object ViewOnce : ComposerProtectionNotice {
        override val protection: ComposerProtection get() = ComposerProtection.VIEW_ONCE
    }

    public data object Blurred : ComposerProtectionNotice {
        override val protection: ComposerProtection get() = ComposerProtection.BLURRED
    }

    public data class Effect(val option: MessageEffectOption) : ComposerProtectionNotice {
        override val protection: ComposerProtection? get() = null
    }

    public companion object {
        /** « Quelques secondes » : assez pour être lu, jamais permanent. */
        public const val DISPLAY_MILLIS: Long = 3_000L

        /** Le détail qu'annonce le passage de [previous] à [next], ou `null` quand rien ne s'arme. */
        public fun announcing(previous: MessageEffects, next: MessageEffects): ComposerProtectionNotice? {
            val choice = EphemeralChoice.of(next)
            val armedNow = next.flags and previous.flags.inv()
            return when {
                choice != null && choice != EphemeralChoice.of(previous) -> Ephemeral(choice)
                MessageEffectFlags.has(armedNow, MessageEffectFlags.VIEW_ONCE) -> ViewOnce
                MessageEffectFlags.has(armedNow, MessageEffectFlags.BLURRED) -> Blurred
                else -> (ComposerWandMenu.APPEARANCES + ComposerWandMenu.CONTINUOUS)
                    .firstOrNull { MessageEffectFlags.has(armedNow, it.flag) }
                    ?.let(::Effect)
            }
        }
    }
}
