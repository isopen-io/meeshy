package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.EphemeralDuration
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffectOption
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.composer.ComposerWandMenu.Intent
import me.meeshy.sdk.model.composer.ComposerWandMenu.Offer
import me.meeshy.sdk.model.composer.ComposerWandMenu.Page
import me.meeshy.sdk.model.composer.ComposerWandMenu.Row
import org.junit.Test

class ComposerWandMenuTest {

    private fun effects(vararg flags: Long) = MessageEffects(flags = flags.fold(0L) { acc, f -> acc or f })

    @Test fun `la racine porte la protection a cocher puis les deux sous-menus`() {
        val rows = ComposerWandMenu.rows(Page.ROOT, MessageEffects(), Offer())
        assertThat(rows).containsExactly(
            Row.Header(Page.ROOT),
            Row.Toggle(MessageEffectOption.EPHEMERAL, checked = false),
            Row.Toggle(MessageEffectOption.BLURRED, checked = false),
            Row.Toggle(MessageEffectOption.VIEW_ONCE, checked = false),
            Row.Submenu(Page.APPEARANCE, armed = 0),
            Row.Submenu(Page.CONTINUOUS, armed = 0),
        ).inOrder()
    }

    @Test fun `tout effacer parait des qu'un effet est coche et chaque sous-menu dit ce qu'il a d'arme`() {
        val armed = effects(MessageEffectFlags.SHAKE, MessageEffectFlags.CONFETTI, MessageEffectFlags.GLOW)
        val rows = ComposerWandMenu.rows(Page.ROOT, armed, Offer())
        assertThat(rows).contains(Row.Submenu(Page.APPEARANCE, armed = 2))
        assertThat(rows).contains(Row.Submenu(Page.CONTINUOUS, armed = 1))
        assertThat(rows.last()).isEqualTo(Row.ClearAll)
    }

    @Test fun `un sous-menu commence par le retour et coche ce qui est arme`() {
        val rows = ComposerWandMenu.rows(Page.CONTINUOUS, effects(MessageEffectFlags.PULSE), Offer())
        assertThat(rows.first()).isEqualTo(Row.Back)
        assertThat(rows).contains(Row.Toggle(MessageEffectOption.PULSE, checked = true))
        assertThat(rows).hasSize(1 + ComposerWandMenu.CONTINUOUS.size)
    }

    @Test fun `ce que l'hote n'offre pas n'est pas dans le menu`() {
        val onlyContinuous = Offer(ephemeral = false, blur = false, viewOnce = false, appearance = false)
        assertThat(ComposerWandMenu.rows(Page.ROOT, MessageEffects(), onlyContinuous))
            .containsExactly(Row.Submenu(Page.CONTINUOUS, armed = 0))
        assertThat(Offer(false, false, false, false, false).offersAnything).isFalse()
    }

    @Test fun `l'ephemere compte pour un dans le compte de la baguette`() {
        val armed = effects(MessageEffectFlags.EPHEMERAL, MessageEffectFlags.EPHEMERAL_AFTER_READ, MessageEffectFlags.BLURRED)
        assertThat(ComposerWandMenu.count(armed)).isEqualTo(2)
        assertThat(ComposerWandMenu.count(MessageEffects())).isEqualTo(0)
    }

    @Test fun `cocher l'ephemere arme quinze secondes et le decocher le desarme`() {
        val toggle = Row.Toggle(MessageEffectOption.EPHEMERAL, checked = false)
        assertThat(ComposerWandMenu.intents(toggle, MessageEffects()))
            .containsExactly(Intent.Ephemeral(EphemeralChoice.Duration(EphemeralDuration.FIFTEEN_SECONDS)))
        assertThat(ComposerWandMenu.intents(toggle, effects(MessageEffectFlags.EPHEMERAL)))
            .containsExactly(Intent.Ephemeral(null))
    }

    @Test fun `flou et vue unique s'excluent`() {
        val blur = Row.Toggle(MessageEffectOption.BLURRED, checked = false)
        assertThat(ComposerWandMenu.intents(blur, effects(MessageEffectFlags.VIEW_ONCE)))
            .containsExactly(Intent.Toggle(MessageEffectFlags.BLURRED), Intent.Toggle(MessageEffectFlags.VIEW_ONCE))
        val once = Row.Toggle(MessageEffectOption.VIEW_ONCE, checked = false)
        assertThat(ComposerWandMenu.intents(once, effects(MessageEffectFlags.BLURRED)))
            .containsExactly(Intent.Toggle(MessageEffectFlags.VIEW_ONCE), Intent.Toggle(MessageEffectFlags.BLURRED))
    }

    @Test fun `un effet d'apparition bascule seul`() {
        val zoom = Row.Toggle(MessageEffectOption.ZOOM, checked = false)
        assertThat(ComposerWandMenu.intents(zoom, MessageEffects())).containsExactly(Intent.Toggle(MessageEffectFlags.ZOOM))
    }

    @Test fun `tout effacer retire les voiles, l'ephemere et les effets, puis ferme le menu`() {
        val armed = effects(MessageEffectFlags.EPHEMERAL, MessageEffectFlags.VIEW_ONCE, MessageEffectFlags.SPARKLE)
        assertThat(ComposerWandMenu.intents(Row.ClearAll, armed))
            .containsExactly(Intent.Toggle(MessageEffectFlags.VIEW_ONCE), Intent.Ephemeral(null), Intent.ClearPanel)
            .inOrder()
        assertThat(ComposerWandMenu.nextPage(Row.ClearAll, Page.ROOT)).isNull()
    }

    @Test fun `un sous-menu s'ouvre, le retour ramene a la racine, une case cochee garde la page`() {
        assertThat(ComposerWandMenu.nextPage(Row.Submenu(Page.APPEARANCE, 0), Page.ROOT)).isEqualTo(Page.APPEARANCE)
        assertThat(ComposerWandMenu.nextPage(Row.Back, Page.APPEARANCE)).isEqualTo(Page.ROOT)
        assertThat(ComposerWandMenu.nextPage(Row.Toggle(MessageEffectOption.SHAKE, false), Page.APPEARANCE))
            .isEqualTo(Page.APPEARANCE)
    }

    @Test fun `la barre d'options de l'ephemere ne parait que menu ouvert et ephemere arme`() {
        val armed = effects(MessageEffectFlags.EPHEMERAL)
        assertThat(ComposerWandMenu.showsOptionsBar(menuOpen = true, effects = armed)).isTrue()
        assertThat(ComposerWandMenu.showsOptionsBar(menuOpen = false, effects = armed)).isFalse()
        assertThat(ComposerWandMenu.showsOptionsBar(menuOpen = true, effects = MessageEffects())).isFalse()
    }
}
