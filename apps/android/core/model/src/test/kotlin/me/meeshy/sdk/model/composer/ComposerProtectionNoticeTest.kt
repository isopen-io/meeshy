package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.EphemeralDuration
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffectOption
import me.meeshy.sdk.model.MessageEffects
import org.junit.Test

/**
 * Loi 12 de la barre de saisie (#22489, Android #24430) : le détail d'une protection ou d'un effet qu'on vient d'armer
 * paraît quelques secondes dans la bande, puis seule la couleur de l'outil dit ce qui est armé. Jumeau d'iOS
 * `ComposerProtectionNoticeTests`.
 */
class ComposerProtectionNoticeTest {

    private fun armed(vararg flags: Long, seconds: Int? = null) =
        MessageEffects(flags = flags.fold(0L) { acc, flag -> acc or flag }, ephemeralDuration = seconds)

    private fun ephemeral(seconds: Int) = armed(MessageEffectFlags.EPHEMERAL, seconds = seconds)

    private val afterRead = armed(MessageEffectFlags.EPHEMERAL, MessageEffectFlags.EPHEMERAL_AFTER_READ)

    @Test
    fun `arming the ephemeral announces its detail`() {
        assertThat(ComposerProtectionNotice.announcing(armed(), afterRead))
            .isEqualTo(ComposerProtectionNotice.Ephemeral(EphemeralChoice.AfterRead))
    }

    @Test
    fun `changing the duration of the ephemeral announces it again`() {
        assertThat(ComposerProtectionNotice.announcing(afterRead, ephemeral(3_600)))
            .isEqualTo(ComposerProtectionNotice.Ephemeral(EphemeralChoice.Duration(EphemeralDuration.ONE_HOUR)))
    }

    @Test
    fun `arming view once announces view once`() {
        assertThat(ComposerProtectionNotice.announcing(armed(), armed(MessageEffectFlags.VIEW_ONCE)))
            .isEqualTo(ComposerProtectionNotice.ViewOnce)
    }

    @Test
    fun `going from blur to view once announces the one that arms, never the one that goes out`() {
        assertThat(ComposerProtectionNotice.announcing(armed(MessageEffectFlags.BLURRED), armed(MessageEffectFlags.VIEW_ONCE)))
            .isEqualTo(ComposerProtectionNotice.ViewOnce)
    }

    @Test
    fun `arming the blur announces the blur`() {
        assertThat(ComposerProtectionNotice.announcing(armed(), armed(MessageEffectFlags.BLURRED)))
            .isEqualTo(ComposerProtectionNotice.Blurred)
    }

    @Test
    fun `disarming announces nothing`() {
        assertThat(ComposerProtectionNotice.announcing(afterRead, armed())).isNull()
        assertThat(ComposerProtectionNotice.announcing(armed(MessageEffectFlags.VIEW_ONCE), armed())).isNull()
    }

    @Test
    fun `an unchanged state announces nothing`() {
        val same = armed(MessageEffectFlags.EPHEMERAL, MessageEffectFlags.EPHEMERAL_AFTER_READ, MessageEffectFlags.BLURRED)

        assertThat(ComposerProtectionNotice.announcing(same, same)).isNull()
    }

    @Test
    fun `arming an effect announces its name, without a protection tint`() {
        val notice = ComposerProtectionNotice.announcing(armed(), armed(MessageEffectFlags.SHAKE))

        assertThat(notice).isEqualTo(ComposerProtectionNotice.Effect(MessageEffectOption.SHAKE))
        assertThat(notice?.protection).isNull()
    }

    @Test
    fun `adding an effect announces the new one, not the one already armed`() {
        assertThat(ComposerProtectionNotice.announcing(armed(MessageEffectFlags.SHAKE), armed(MessageEffectFlags.SHAKE, MessageEffectFlags.GLOW)))
            .isEqualTo(ComposerProtectionNotice.Effect(MessageEffectOption.GLOW))
    }

    @Test
    fun `removing an effect announces nothing`() {
        assertThat(ComposerProtectionNotice.announcing(armed(MessageEffectFlags.SHAKE, MessageEffectFlags.GLOW), armed(MessageEffectFlags.GLOW)))
            .isNull()
    }

    @Test
    fun `each protection tints its detail with its own colour`() {
        assertThat(ComposerProtectionNotice.Ephemeral(EphemeralChoice.AfterRead).protection).isEqualTo(ComposerProtection.EPHEMERAL)
        assertThat(ComposerProtectionNotice.ViewOnce.protection).isEqualTo(ComposerProtection.VIEW_ONCE)
        assertThat(ComposerProtectionNotice.Blurred.protection).isEqualTo(ComposerProtection.BLURRED)
    }

    @Test
    fun `a few seconds, enough to be read and never permanent`() {
        assertThat(ComposerProtectionNotice.DISPLAY_MILLIS).isEqualTo(3_000L)
    }
}
