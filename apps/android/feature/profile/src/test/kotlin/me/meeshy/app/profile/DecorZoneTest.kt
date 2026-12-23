package me.meeshy.app.profile

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #25988 : une section du décor montre trois rangées au plus et défile pour elle-même. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class DecorZoneTest {

    @get:Rule
    val compose = createComposeRule()

    private fun showRows(count: Int) {
        compose.setContent {
            MeeshyTheme {
                Box(Modifier.width(300.dp)) {
                    DecorZone(itemCount = count, estimatedRow = 10.dp, testTag = "zone", columns = { 1 }) {
                        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
                            repeat(count) { Box(Modifier.fillMaxWidth().height(40.dp)) }
                        }
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `ten rows show exactly three`() {
        showRows(10)
        compose.onNodeWithTag("zone").assertHeightIsEqualTo(40.dp * 3 + MeeshySpacing.md * 2 + MeeshySpacing.sm * 2)
    }

    @Test
    fun `two rows keep their own height`() {
        showRows(2)
        compose.onNodeWithTag("zone").assertHeightIsEqualTo(40.dp * 2 + MeeshySpacing.md + MeeshySpacing.sm * 2)
    }

    @Test
    fun `columns follow the width and the partial row counts`() {
        assertThat(DecorZoneLayout.columns(width = 330f, tile = 84f, spacing = 12f)).isEqualTo(3)
        assertThat(DecorZoneLayout.columns(width = 0f, tile = 84f, spacing = 12f)).isEqualTo(1)
        assertThat(DecorZoneLayout.rows(itemCount = 9, columns = 3)).isEqualTo(3)
        assertThat(DecorZoneLayout.rows(itemCount = 10, columns = 3)).isEqualTo(4)
    }
}
