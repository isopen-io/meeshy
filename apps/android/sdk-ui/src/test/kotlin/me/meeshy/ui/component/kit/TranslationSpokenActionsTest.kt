package me.meeshy.ui.component.kit

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.sdk.translation.TranslationAction.State
import me.meeshy.sdk.translation.TranslationNews
import me.meeshy.ui.component.kit.TranslationLanguagePhrase.Role
import me.meeshy.ui.component.kit.TranslationSpokenOffer.Does
import org.junit.Test
import java.util.Locale

/** Ce que TalkBack offre et dit d'une traduction (#26430). Jumeau de `TranslationAccessibilityActionsTests` (iOS). */
class TranslationSpokenActionsTest {

    private val words = frenchMarkWords()
    private val explore = TranslationSpokenOffer("Explorer les langues", Does.Explore)

    private fun offers(action: TranslationAction, canExplore: Boolean = true) =
        TranslationSpokenOffer.of(action, words, "Explorer les langues".takeIf { canExplore }) { "français" }

    @Test
    fun `les deux actions portent les mots de la marque`() {
        assertThat(offers(TranslationAction.Translate("fr", State.READY)))
            .containsExactly(TranslationSpokenOffer("Voir en français", Does.Show("fr")), explore).inOrder()
        assertThat(offers(TranslationAction.ShowOriginal))
            .containsExactly(TranslationSpokenOffer("Voir l'original", Does.Show(null)), explore).inOrder()
        assertThat(offers(TranslationAction.Translate("fr", State.FAILED)).first())
            .isEqualTo(TranslationSpokenOffer("Réessayer", Does.Show("fr")))
    }

    @Test
    fun `ce qu'un toucher ne peut pas faire ne s'offre pas`() {
        listOf(State.PENDING, State.WAITING, State.UNAVAILABLE).forEach {
            assertThat(offers(TranslationAction.Translate("fr", it))).containsExactly(explore)
        }
        assertThat(offers(TranslationAction.Translate("fr", State.PENDING), canExplore = false)).isEmpty()
        assertThat(offers(TranslationAction.None)).isEmpty()
    }

    @Test
    fun `le resultat d'un geste a les mots de la marque`() {
        fun said(news: TranslationNews) = words.said(news, shownIn = { "Traduit en $it" }, spoken = { "français" })
        assertThat(said(TranslationNews.OriginalShown)).isEqualTo("original affiché")
        assertThat(said(TranslationNews.Shown("fr"))).isEqualTo("Traduit en français")
        assertThat(said(TranslationNews.Status(TranslationAction.Translate("fr", State.WAITING)))).isEqualTo("En attente du réseau")
    }

    @Test
    fun `la bulle dit sa langue quand ce n'est pas celle de l'interface`() {
        fun said(displayed: String?, original: String?) = words.provenance(displayed, original, Locale.FRENCH)
        assertThat(said("es", "es")).isEqualTo("en espagnol")
        assertThat(said(null, "es")).isEqualTo("en espagnol")
        assertThat(said("fr", "es")).isEqualTo("traduit de l'espagnol")
        assertThat(said("en", "fr")).isEqualTo("traduit du français")
        assertThat(said("fr", "fr")).isNull()
        assertThat(said("fr", null)).isNull()
    }

    @Test
    fun `le nom d'une langue s'accorde dans chaque interface`() {
        fun of(code: String, locale: Locale) = Role.entries.map { TranslationLanguagePhrase.phrase(code, it, locale) }
        assertThat(of("de", Locale.FRENCH)).containsExactly("de l'allemand", "en allemand").inOrder()
        assertThat(of("pt", Locale.FRENCH)).containsExactly("du portugais", "en portugais").inOrder()
        assertThat(of("en", Locale.ITALIAN)).containsExactly("dall'inglese", "in inglese").inOrder()
        assertThat(of("fr", Locale.forLanguageTag("es"))).containsExactly("del francés", "en francés").inOrder()
        assertThat(of("fr", Locale.forLanguageTag("pt"))).containsExactly("do francês", "em francês").inOrder()
        assertThat(of("es", Locale.GERMAN)).containsExactly("aus dem Spanischen", "auf Spanisch").inOrder()
        assertThat(of("it", Locale.ENGLISH)).containsExactly("from Italian", "in Italian").inOrder()
    }

    @Test
    fun `aux tailles d'accessibilite la marque prend sa ligne et peut en tenir deux`() {
        assertThat(TranslationActionLineRule.takesOwnLine(1.3f)).isFalse()
        assertThat(TranslationActionLineRule.maxLines(1.3f)).isEqualTo(1)
        assertThat(TranslationActionLineRule.reservedHeight(1f)).isEqualTo(TRANSLATION_ACTION_HEIGHT)
        assertThat(TranslationActionLineRule.takesOwnLine(2f)).isTrue()
        assertThat(TranslationActionLineRule.maxLines(2f)).isEqualTo(2)
        assertThat(TranslationActionLineRule.reservedHeight(2f)).isEqualTo(TRANSLATION_ACTION_HEIGHT * 2f)
    }
}
