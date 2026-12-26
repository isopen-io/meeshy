package me.meeshy.sdk.model.reading.focal

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Qui lit quel rythme (#25144) : la géométrie d'élection ne vit qu'en Focal et lit les cotes AÉRÉES ; les cotes
 * denses de [FocalMetrics.Row] restent celles du fil resserré, que Script garde et que leurs gardes de parité figent.
 */
class FocalRowRhythmReadersTest {

    private val focal = FocalRowRhythm.focal

    @Test
    fun `Focal lit les cotes aerees de FocalMetrics, une seule source`() {
        assertThat(focal).isEqualTo(
            FocalRowRhythm(
                paddingVertical = FocalMetrics.AiredRow.PADDING_VERTICAL,
                groupTopPadding = FocalMetrics.AiredRow.GROUP_TOP_PADDING,
                flagLineTuck = FocalMetrics.AiredRow.FLAG_LINE_TUCK,
            ),
        )
    }

    @Test
    fun `le fil resserre garde ses cotes denses, FocalMetrics Row n a pas bouge`() {
        assertThat(FocalMetrics.Row.PADDING_VERTICAL).isEqualTo(2.0)
        assertThat(FocalMetrics.Row.GROUP_TOP_PADDING).isEqualTo(4.0)
        assertThat(FocalMetrics.Row.FLAG_LINE_TUCK).isEqualTo(2.0)
    }

    @Test
    fun `la tete de suite d une rangee elue se pose sous la marge et l air de tete aeres`() {
        val g = FocalScrollPerspective.electedGeometry(isFirstInGroup = true, cellHeight = 140.0, contentScale = 1.0)
        assertThat(g.identityChip.top).isEqualTo(focal.paddingVertical + focal.groupTopPadding)
        val follow = FocalScrollPerspective.electedGeometry(isFirstInGroup = false, cellHeight = 140.0, contentScale = 1.0)
        assertThat(follow.identityChip.top).isEqualTo(focal.paddingVertical)
    }

    @Test
    fun `le contenu d une suite elue descend sous la pastille d identite d une marge aeree, respiration comprise`() {
        assertThat(FocalScrollPerspective.electedContentLift(isFirstInGroup = true))
            .isEqualTo(FocalScrollPerspective.ELECTED_CONTENT_BREATHING)
        assertThat(FocalScrollPerspective.electedContentLift(isFirstInGroup = false))
            .isEqualTo(FocalMetrics.FocusStrip.IDENTITY_CHIP_HEIGHT + focal.paddingVertical + FocalScrollPerspective.ELECTED_CONTENT_BREATHING)
    }

    @Test
    fun `l ecart entre le contenu et la bande de l elu est la marge aeree plus la respiration`() {
        val gap = focal.paddingVertical + FocalScrollPerspective.ELECTED_CONTENT_BREATHING
        assertThat(FocalScrollPerspective.electedStripTop(100.0, 10.0, 50.0, 1.0)).isEqualTo(100.0 + gap)
        val g = FocalScrollPerspective.electedGeometry(isFirstInGroup = false, cellHeight = 90.0, contentScale = 1.0)
        assertThat(g.strip.top - g.content.bottom).isEqualTo(gap)
    }

    @Test
    fun `la respiration de l elu suit la marge aeree`() {
        assertThat(FocalScrollPerspective.ELECTED_CONTENT_BREATHING).isEqualTo(focal.paddingVertical)
    }

    @Test
    fun `la marge interieure de la carte reste le jeton partage du verre et tient sous les deux rythmes`() {
        assertThat(FocalScrollPerspective.FOCUS_CARD_INNER_MARGIN).isEqualTo(FocalMetrics.Glass.VERTICAL_INSET)
        assertThat(FocalScrollPerspective.FOCUS_CARD_INNER_MARGIN).isAtMost(FocalRowRhythm.script.paddingVertical)
        assertThat(FocalScrollPerspective.FOCUS_CARD_INNER_MARGIN).isAtMost(focal.paddingVertical)
    }
}
