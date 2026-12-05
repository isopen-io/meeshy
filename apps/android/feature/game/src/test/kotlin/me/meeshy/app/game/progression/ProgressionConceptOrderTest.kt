package me.meeshy.app.game.progression

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/**
 * L'INSTANT D'ABORD (#22031, miroir d'iOS #21871 et de la fiche web #18423) : la fiche d'un concept dit où l'on en est
 * et ce qu'on peut faire maintenant, puis l'explication, dont la ligne « Comment ça marche » ouvre le carnet à l'entrée
 * du concept.
 */
class ProgressionConceptOrderTest {

    private val fiche = File("src/main/kotlin/me/meeshy/app/game/progression/ProgressionConceptScreen.kt").readText()

    @Test
    fun `the concept sheet shows the moment first, then its explanation, then leads to the rules`() {
        val order = listOf(
            "ConceptHero(card",
            "R.string.game_fiche_where",
            "R.string.game_concept_section_act",
            "ConceptWhatSection(",
            "R.string.game_door_rules",
            "R.string.game_fiche_earn",
            "R.string.game_fiche_more",
        )
        val positions = order.map { token ->
            fiche.indexOf(token).also { assertThat(it).isAtLeast(0) }
        }
        assertThat(positions).isInStrictOrder()
    }

    @Test
    fun `how it works on the sheet opens the rules at the entry of its concept`() {
        assertThat(fiche).contains("onOpenRules(concept)")
    }
}
