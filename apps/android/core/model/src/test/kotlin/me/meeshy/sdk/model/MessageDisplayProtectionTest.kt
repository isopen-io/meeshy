package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #26446 — l'affichage lit « le message OU une de ses pièces » : la rangée servie d'un message scellé ne dit rien. */
class MessageDisplayProtectionTest {
    private fun message(vararg pieces: ApiMessageAttachment, flags: Int? = null, isViewOnce: Boolean? = null) =
        ApiMessage(id = "m", conversationId = "c", attachments = pieces.toList(), effectFlags = flags, isViewOnce = isViewOnce)

    private val open = ApiMessageAttachment(id = "o")

    @Test
    fun `une piece a vue unique rend le message a vue unique, par son drapeau ou son bitfield`() {
        listOf(open.copy(isViewOnce = true), open.copy(effectFlags = MessageEffectFlags.VIEW_ONCE)).forEach { once ->
            val effects = message(open, once).displayEffects
            assertThat(effects.has(MessageEffectFlags.VIEW_ONCE)).isTrue()
            assertThat(effects.has(MessageEffectFlags.BLURRED)).isFalse()
        }
    }

    @Test
    fun `une piece floue voile le message, par son drapeau ou son bitfield`() {
        listOf(open.copy(isBlurred = true), open.copy(effectFlags = MessageEffectFlags.BLURRED)).forEach { blurred ->
            val effects = message(open, blurred).displayEffects
            assertThat(effects.has(MessageEffectFlags.BLURRED)).isTrue()
            assertThat(effects.has(MessageEffectFlags.VIEW_ONCE)).isFalse()
        }
    }

    @Test
    fun `les autres effets du message restent, et un message ordinaire ne recoit rien`() {
        val glowing = message(open.copy(isBlurred = true), flags = MessageEffectFlags.GLOW.toInt()).displayEffects
        assertThat(glowing.has(MessageEffectFlags.GLOW)).isTrue()
        assertThat(glowing.has(MessageEffectFlags.BLURRED)).isTrue()
        assertThat(message(open).displayEffects.flags).isEqualTo(0L)
        assertThat(message(open, isViewOnce = true).displayEffects.has(MessageEffectFlags.VIEW_ONCE)).isTrue()
    }
}
