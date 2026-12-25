package me.meeshy.core.e2ee.content

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import me.meeshy.sdk.model.MessageEffectFlags

/**
 * **La protection d'une pièce, scellée avec elle** (#26446), miroir de `E2EEAttachmentProtection` (SDK iOS) et de
 * `packages/shared/types/e2ee-attachment-protection.ts`.
 *
 * L'auteur la dit dans le pointeur que libsignal chiffre et authentifie, y compris pour dire « rien » : un serveur
 * compromis réécrit la ligne qu'il sert, jamais ceci. Un pointeur sans ce champ vient d'un client antérieur ; sa protection
 * est INCONNUE, et la pièce se lit sans pouvoir sortir. Hors contrat, elle ne se construit pas.
 */
@Serializable
public data class E2eeAttachmentProtection(
    /** Les bits de [MessageEffectFlags], sur 32 bits non signés. */
    val effectFlags: Long,
    val isBlurred: Boolean,
    val isViewOnce: Boolean,
    /** Le nombre d'ouvertures d'une vue unique ; `null`, une seule. */
    val maxViewOnceCount: Int? = null,
) {
    init {
        require(effectFlags in 0..UINT32_MAX) { "effect flags outside the sealed contract" }
        require(maxViewOnceCount == null || maxViewOnceCount >= 1) { "openings outside the sealed contract" }
    }

    private val declaresViewOnce: Boolean get() = isViewOnce || (effectFlags and MessageEffectFlags.VIEW_ONCE) != 0L

    public companion object {
        private const val UINT32_MAX: Long = 0xFFFF_FFFFL

        /** Lecture tolérante : hors contrat, la protection est inconnue et la pièce reste. */
        internal fun of(value: JsonElement?): E2eeAttachmentProtection? {
            if (value == null) return null
            return try {
                val fields = fieldsOf(value)
                E2eeAttachmentProtection(
                    effectFlags = fields.safeInteger("effectFlags"),
                    isBlurred = fields.boolean("isBlurred"),
                    isViewOnce = fields.boolean("isViewOnce"),
                    maxViewOnceCount = fields.optionalSafeInteger("maxViewOnceCount")?.let(Math::toIntExact),
                )
            } catch (_: InvalidField) {
                null
            } catch (_: IllegalArgumentException) {
                null
            } catch (_: ArithmeticException) {
                null
            }
        }

        /**
         * **L'union du scellé et de la ligne servie** : chaque restriction que dit l'un OU l'autre s'applique. Le serveur
         * peut en ajouter une, jamais en lever une, ni relever le nombre d'ouvertures de l'auteur.
         */
        public fun effective(
            sealed: E2eeAttachmentProtection?,
            isViewOnce: Boolean?,
            maxViewOnceCount: Int?,
            isBlurred: Boolean?,
            effectFlags: Long?,
        ): E2eeAttachmentProtection {
            val flags = (sealed?.effectFlags ?: 0L) or ((effectFlags ?: 0L) and UINT32_MAX)
            val once = sealed?.isViewOnce == true || isViewOnce == true || (flags and MessageEffectFlags.VIEW_ONCE) != 0L
            val blurred = sealed?.isBlurred == true || isBlurred == true || (flags and MessageEffectFlags.BLURRED) != 0L
            val openings = listOfNotNull(
                sealed?.takeIf { it.declaresViewOnce }?.let { it.maxViewOnceCount ?: 1 },
                maxViewOnceCount?.coerceAtLeast(1),
            )
            return E2eeAttachmentProtection(
                effectFlags = flags or (if (once) MessageEffectFlags.VIEW_ONCE else 0L) or (if (blurred) MessageEffectFlags.BLURRED else 0L),
                isBlurred = blurred,
                isViewOnce = once,
                maxViewOnceCount = if (once) openings.minOrNull() else null,
            )
        }
    }
}
