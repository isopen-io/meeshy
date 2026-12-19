package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.chrome.CollapsibleHeaderMetrics
import org.junit.Test

class FeedHeaderCollapseStateTest {

    private fun state(index: Int = 0, offset: Int = 0) =
        FeedHeaderCollapseState.of(
            firstVisibleItemIndex = index,
            firstVisibleItemScrollOffsetPx = offset,
            thresholdPx = 100,
        )

    private fun barHeight(state: FeedHeaderCollapseState) = CollapsibleHeaderMetrics.headerHeight(
        state.progress,
        CollapsibleHeaderMetrics.effectiveCollapsedHeight(hasCenterReveal = false),
    )

    @Test
    fun `at rest the bar is unfolded and the title has its full height`() {
        val s = state()
        assertThat(s.progress).isEqualTo(0f)
        assertThat(s.isCollapsed).isFalse()
        assertThat(barHeight(s)).isEqualTo(CollapsibleHeaderMetrics.EXPANDED_HEIGHT)
    }

    @Test
    fun `half way through the threshold the header is half folded`() {
        val s = state(offset = 50)
        assertThat(s.progress).isEqualTo(0.5f)
        assertThat(s.isCollapsed).isFalse()
    }

    @Test
    fun `past the threshold the bar is folded to 44 dp and the title stays in it`() {
        assertThat(state(offset = 100).isCollapsed).isTrue()
        assertThat(state(offset = 900).progress).isEqualTo(1f)
        assertThat(barHeight(state(offset = 900))).isEqualTo(CollapsibleHeaderMetrics.COLLAPSED_HEIGHT)
    }

    @Test
    fun `scrolled to a later item the header never re-expands`() {
        assertThat(state(index = 3, offset = 0).isCollapsed).isTrue()
    }

    @Test
    fun `the actions stay while the list is moving - the fold is the only thing the state carries`() {
        assertThat(state(offset = 40)).isEqualTo(FeedHeaderCollapseState(progress = 0.4f))
        assertThat(state(index = 2, offset = 40)).isEqualTo(FeedHeaderCollapseState(progress = 1f))
    }

    @Test
    fun `the actions never wait for a stillness delay - the same geometry gives the same header`() {
        assertThat(state(offset = 50)).isEqualTo(state(offset = 50))
        assertThat(state(offset = 50)).isNotEqualTo(state(offset = 51))
    }
}
