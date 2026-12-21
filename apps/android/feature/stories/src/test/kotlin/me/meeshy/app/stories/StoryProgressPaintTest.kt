package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyPalette
import org.junit.Test

class StoryProgressPaintTest {

    @Test
    fun `le segment en cours porte le degrade indigo, rouge, indigo d iOS`() {
        assertThat(StoryProgressPaint.of(segment = 2, current = 2)).isEqualTo(StoryProgressPaint.Active)
        assertThat(StoryProgressPaint.ActiveColors)
            .containsExactly(MeeshyPalette.Indigo500, MeeshyPalette.Error, MeeshyPalette.Indigo400)
            .inOrder()
    }

    @Test
    fun `les segments lus restent blancs, ceux a venir sont vides`() {
        assertThat(StoryProgressPaint.of(segment = 0, current = 2)).isEqualTo(StoryProgressPaint.Read)
        assertThat(StoryProgressPaint.of(segment = 3, current = 2)).isEqualTo(StoryProgressPaint.Unread)
    }
}
