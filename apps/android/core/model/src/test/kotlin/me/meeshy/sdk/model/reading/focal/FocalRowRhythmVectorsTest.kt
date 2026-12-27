package me.meeshy.sdk.model.reading.focal

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.reading.mode.ConversationReadingMode
import me.meeshy.sdk.testutil.SharedFixtures
import org.junit.Test

/**
 * Rejeu des vecteurs COMMUNS du rythme vertical de la rangée plate (`row-rhythm.vectors.json`, #25144, décision
 * porteur 2026-12-20 : « Script = lecture dense, Focal = lecture aérée »), plus ce que la loi partagée garde par
 * contrainte : la tuck de la ligne de drapeaux ne dépasse jamais la marge verticale de la rangée.
 */
class FocalRowRhythmVectorsTest {

    private val cases = SharedFixtures.vectors("reading-modes/row-rhythm.vectors.json")

    private fun densityOf(wire: String): FocalRowDensity =
        checkNotNull(FocalRowDensity.fromWire(wire)) { "densité inconnue : $wire" }

    @Test
    fun `les deux vecteurs sont charges`() {
        assertThat(cases).hasSize(2)
        assertThat(cases.map { it.input.getValue("density").jsonPrimitive.content }).containsExactly("script", "focal")
    }

    @Test
    fun `chaque vecteur se rejoue`() {
        cases.forEach { case ->
            val expected = case.expected!!.jsonObject
            val rhythm = FocalRowRhythm.of(densityOf(case.input.getValue("density").jsonPrimitive.content))
            assertWithMessage(case.label).that(rhythm).isEqualTo(
                FocalRowRhythm(
                    paddingVertical = expected.getValue("paddingVertical").jsonPrimitive.double,
                    groupTopPadding = expected.getValue("groupTopPadding").jsonPrimitive.double,
                    flagLineTuck = expected.getValue("flagLineTuck").jsonPrimitive.double,
                ),
            )
        }
    }

    @Test
    fun `la tuck de la ligne de drapeaux ne depasse jamais la marge verticale`() {
        FocalRowDensity.entries.forEach { density ->
            val rhythm = FocalRowRhythm.of(density)
            assertWithMessage(density.name).that(rhythm.flagLineTuck).isAtMost(rhythm.paddingVertical)
            assertWithMessage(density.name).that(rhythm.flagLineTuck).isAtLeast(0.0)
        }
    }

    @Test
    fun `Script garde les cotes denses de FocalMetrics, une seule source`() {
        assertThat(FocalRowRhythm.script).isEqualTo(
            FocalRowRhythm(
                paddingVertical = FocalMetrics.Row.PADDING_VERTICAL,
                groupTopPadding = FocalMetrics.Row.GROUP_TOP_PADDING,
                flagLineTuck = FocalMetrics.Row.FLAG_LINE_TUCK,
            ),
        )
    }

    @Test
    fun `Focal est plus aere que Script sur chaque cote`() {
        assertThat(FocalRowRhythm.focal.paddingVertical).isGreaterThan(FocalRowRhythm.script.paddingVertical)
        assertThat(FocalRowRhythm.focal.groupTopPadding).isGreaterThan(FocalRowRhythm.script.groupTopPadding)
        assertThat(FocalRowRhythm.focal.flagLineTuck).isGreaterThan(FocalRowRhythm.script.flagLineTuck)
    }

    @Test
    fun `la densite d'une rangee suit le mode de lecture, Focal est la seule aeree`() {
        assertThat(FocalRowDensity.of(ConversationReadingMode.FOCAL)).isEqualTo(FocalRowDensity.FOCAL)
        assertThat(FocalRowDensity.of(ConversationReadingMode.SCRIPT)).isEqualTo(FocalRowDensity.SCRIPT)
        assertThat(FocalRowDensity.of(ConversationReadingMode.BUBBLES)).isEqualTo(FocalRowDensity.SCRIPT)
        assertThat(FocalRowDensity.of(null)).isEqualTo(FocalRowDensity.SCRIPT)
    }

    @Test
    fun `un fil se dit par son mot partage`() {
        assertThat(FocalRowDensity.fromWire("script")).isEqualTo(FocalRowDensity.SCRIPT)
        assertThat(FocalRowDensity.fromWire("focal")).isEqualTo(FocalRowDensity.FOCAL)
        assertThat(FocalRowDensity.fromWire("dense")).isNull()
        assertThat(FocalRowDensity.fromWire(null)).isNull()
    }

    @Test
    fun `la respiration de tete de suite ne se pose que sur une prise de parole en tete`() {
        val focal = FocalRowRhythm.focal
        assertThat(focal.headBreathing(isFirstInGroup = true, isSystem = false)).isEqualTo(8.0)
        assertThat(focal.headBreathing(isFirstInGroup = false, isSystem = false)).isEqualTo(0.0)
        assertThat(focal.headBreathing(isFirstInGroup = true, isSystem = true)).isEqualTo(0.0)
        assertThat(FocalRowRhythm.script.headBreathing(isFirstInGroup = true, isSystem = false)).isEqualTo(4.0)
    }

    @Test
    fun `seule une prise de parole du lecteur porte le liseré`() {
        assertThat(FocalOwnStripe.carries(isOutgoing = true, isSystem = false)).isTrue()
        assertThat(FocalOwnStripe.carries(isOutgoing = false, isSystem = false)).isFalse()
        assertThat(FocalOwnStripe.carries(isOutgoing = true, isSystem = true)).isFalse()
        assertThat(FocalOwnStripe.carries(isOutgoing = false, isSystem = true)).isFalse()
        assertThat(FocalOwnStripe.WIDTH).isEqualTo(2.5)
    }
}
