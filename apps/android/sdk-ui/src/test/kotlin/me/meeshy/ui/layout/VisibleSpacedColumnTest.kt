package me.meeshy.ui.layout

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertTopPositionInRootIsEqualTo
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class VisibleSpacedColumnTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun visibleChildren_areSeparatedByTheGap() {
        assertThat(VisibleSpacing.place(intArrayOf(50, 100, 30), gap = 16))
            .isEqualTo(VisibleSpacing.Placement(listOf(0, 66, 182), total = 212))
    }

    @Test
    fun childrenThatDrawNothing_takeNoSpace() {
        assertThat(VisibleSpacing.place(intArrayOf(50, 0, 0, 0, 100), gap = 16))
            .isEqualTo(VisibleSpacing.Placement(listOf(0, 50, 50, 50, 66), total = 166))
    }

    @Test
    fun emptyChildrenAroundTheVisibleOnes_leaveNoGapAtTheEdges() {
        assertThat(VisibleSpacing.place(intArrayOf(0, 0, 100, 0, 40, 0), gap = 16))
            .isEqualTo(VisibleSpacing.Placement(listOf(0, 0, 0, 100, 116, 156), total = 156))
    }

    @Test
    fun aColumnOfSilentChildren_measuresNothing() {
        assertThat(VisibleSpacing.place(intArrayOf(0, 0, 0), gap = 16))
            .isEqualTo(VisibleSpacing.Placement(listOf(0, 0, 0), total = 0))
    }

    @Composable
    private fun Silent() = Box(Modifier.width(10.dp))

    @Test
    fun theColumn_placesTheSecondVisibleChildOneGapBelowTheFirst_whateverIsSilentBetween() {
        compose.setContent {
            VisibleSpacedColumn(space = 16.dp, modifier = Modifier.testTag("col")) {
                Box(Modifier.height(40.dp).width(10.dp).testTag("a"))
                Silent()
                Silent()
                Silent()
                Box(Modifier.height(20.dp).width(10.dp).testTag("b"))
                Silent()
            }
        }
        compose.onNodeWithTag("b").assertTopPositionInRootIsEqualTo(56.dp)
        compose.onNodeWithTag("col").assertHeightIsEqualTo(76.dp)
    }
}
