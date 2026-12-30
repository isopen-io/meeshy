package me.meeshy.app.stories

import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.appearance.AvatarRingStroke
import me.meeshy.sdk.model.appearance.RingStrokeStyle
import org.junit.Test

class StoryEntryMetricsTest {

    @Test
    fun `mesures du plateau identiques a iOS`() {
        assertThat(StoryEntryMetrics.avatar).isEqualTo(88.dp)
        assertThat(StoryEntryMetrics.ring).isEqualTo(94.dp)
        assertThat(StoryEntryMetrics.labelWidth).isEqualTo(96.dp)
        assertThat(StoryEntryMetrics.height).isEqualTo(120.dp)
    }

    @Test
    fun `un rail sans contour ne reserve rien, un contour reserve en haut et en bas`() {
        val ring = AvatarRingDesign(
            key = "anneau",
            stroke = AvatarRingStroke(style = RingStrokeStyle.entries.first(), width = 0.04, colors = listOf("#FF0000")),
        )
        val reserve = StoryEntryMetrics.railReserve(listOf(ring))

        assertThat(StoryEntryMetrics.railReserve(emptyList())).isEqualTo(StoryEntryMetrics.DecorReserve.None)
        assertThat(reserve.top.value).isGreaterThan(0f)
        assertThat(reserve.bottom.value).isGreaterThan(0f)
    }

    @Test
    fun `anneau non lu a double epaisseur du lu`() {
        assertThat(StoryEntryMetrics.ringWidthAccented.value)
            .isEqualTo(StoryEntryMetrics.ringWidthQuiet.value * 2)
    }

    @Test
    fun `la cascade couvre dix anneaux puis s'arrete`() {
        assertThat(StoryEntryMetrics.cascadeDelayMillis(0)).isEqualTo(0L)
        assertThat(StoryEntryMetrics.cascadeDelayMillis(9)).isEqualTo(450L)
        assertThat(StoryEntryMetrics.cascadeDelayMillis(10)).isNull()
        assertThat(StoryEntryMetrics.cascadeDelayMillis(-1)).isNull()
    }
}
