package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.translation.TranslationAction.State.FAILED
import me.meeshy.sdk.translation.TranslationAction.State.PENDING
import me.meeshy.sdk.translation.TranslationAction.State.READY
import me.meeshy.sdk.translation.TranslationAction.State.REQUEST
import me.meeshy.sdk.translation.TranslationAction.State.UNAVAILABLE
import me.meeshy.sdk.translation.TranslationAction.State.WAITING
import org.junit.Test

/** Le résultat d'un geste se dit une fois (#26430). Jumeau de `TranslationSpeechTests` (iOS). */
@OptIn(ExperimentalCoroutinesApi::class)
class TranslationSpeechTest {

    private val speech = TranslationSpeech()
    private val message = setOf("m1")

    private fun translate(state: TranslationAction.State, progress: Double? = null, language: String = "fr") =
        TranslationAction.Translate(language, state, null, progress)

    private fun state(action: TranslationAction, displayed: String? = null) = TranslationSpeech.State(action, displayed)

    private fun follow(action: TranslationAction, displayed: String? = null, isOnScreen: Boolean = true) =
        speech.follow({ isOnScreen }) { state(action, displayed) }

    private fun TestScope.heard(): List<TranslationNews> = mutableListOf<TranslationNews>().also { heard ->
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { speech.news.toList(heard) }
    }

    @Test
    fun `une demande repond au geste, puis dit la langue affichee, une seule fois`() = runTest {
        val heard = heard()
        speech.ask("fr", message, state(translate(REQUEST)))
        follow(translate(REQUEST))
        follow(translate(PENDING))
        follow(translate(PENDING, progress = 0.4))
        follow(TranslationAction.ShowOriginal, displayed = "fr")
        follow(TranslationAction.ShowOriginal, displayed = "fr")
        assertThat(heard).containsExactly(TranslationNews.Status(translate(PENDING)), TranslationNews.Shown("fr")).inOrder()
    }

    @Test
    fun `l'attente du reseau se dit une fois, et la reprise ne repond plus au geste`() = runTest {
        val heard = heard()
        speech.ask("fr", message, state(translate(REQUEST)))
        listOf(WAITING, WAITING, PENDING, WAITING).forEach { follow(translate(it)) }
        assertThat(heard).containsExactly(TranslationNews.Status(translate(WAITING)))
    }

    @Test
    fun `un echec et une langue indisponible terminent le geste`() = runTest {
        val heard = heard()
        listOf(FAILED, UNAVAILABLE).forEach { end ->
            speech.ask("fr", message, state(translate(REQUEST)))
            follow(translate(end))
            follow(TranslationAction.ShowOriginal, displayed = "fr")
        }
        assertThat(heard).containsExactly(TranslationNews.Status(translate(FAILED)), TranslationNews.Status(translate(UNAVAILABLE))).inOrder()
    }

    @Test
    fun `l'original se dit au geste et oublie la demande`() = runTest {
        val heard = heard()
        speech.ask("fr", message, state(translate(READY)))
        speech.ask(null, message, state(TranslationAction.ShowOriginal, "fr"))
        follow(TranslationAction.ShowOriginal, displayed = "fr")
        assertThat(heard).containsExactly(TranslationNews.OriginalShown)
    }

    @Test
    fun `une langue deja affichee se dit tout de suite`() = runTest {
        val heard = heard()
        speech.ask("fr", message, state(TranslationAction.ShowOriginal, "fr"))
        follow(TranslationAction.ShowOriginal, displayed = "fr")
        assertThat(heard).containsExactly(TranslationNews.Shown("fr"))
    }

    @Test
    fun `une autre langue que celle demandee ne se dit pas`() = runTest {
        val heard = heard()
        speech.ask("de", message, state(TranslationAction.ShowOriginal, "fr"))
        follow(TranslationAction.ShowOriginal, displayed = "fr")
        follow(translate(PENDING, language = "fr"))
        assertThat(heard).isEmpty()
        follow(TranslationAction.ShowOriginal, displayed = "de")
        assertThat(heard).containsExactly(TranslationNews.Shown("de"))
    }

    @Test
    fun `un contenu qui quitte l'ecran revient a la pilule`() = runTest {
        val heard = heard()
        speech.ask("fr", message, state(translate(REQUEST)))
        follow(translate(PENDING), isOnScreen = false)
        follow(TranslationAction.ShowOriginal, displayed = "fr")
        assertThat(heard).isEmpty()
    }

    @Test
    fun `le dernier geste sur un message de la suite remplace celui de la suite`() = runTest {
        val heard = heard()
        speech.ask("fr", setOf("m1", "m2"), state(translate(REQUEST)))
        speech.ask("de", setOf("m2"), state(translate(REQUEST, language = "de")))
        speech.follow({ true }) { ids -> state(TranslationAction.ShowOriginal, if (ids == setOf("m2")) "de" else "fr") }
        assertThat(heard).containsExactly(TranslationNews.Shown("de"))
    }
}
