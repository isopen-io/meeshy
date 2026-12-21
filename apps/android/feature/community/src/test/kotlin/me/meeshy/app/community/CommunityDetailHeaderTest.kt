package me.meeshy.app.community

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.community.CommunityAppearance
import me.meeshy.sdk.model.ApiCommunity
import me.meeshy.sdk.model.toCommunity
import me.meeshy.sdk.theme.DynamicColorGenerator
import org.junit.Test

class CommunityDetailHeaderTest {

    private val club = ApiCommunity(id = "c1", name = "Club").toCommunity()

    @Test
    fun `the emoji chosen for the community is set on its banner`() {
        val state = CommunityDetailUiState(community = club, appearance = CommunityAppearance(color = "FF0000", emoji = "🎸"))

        assertThat(state.headerEmoji).isEqualTo("🎸")
    }

    @Test
    fun `no emoji chosen leaves the banner bare`() {
        val state = CommunityDetailUiState(community = club, appearance = CommunityAppearance(color = "FF0000", emoji = " "))

        assertThat(state.headerEmoji).isNull()
    }

    @Test
    fun `before the local appearance is read the accent is the one derived from the name, never a fixed indigo`() {
        val state = CommunityDetailUiState(community = club, appearance = null)

        assertThat(state.headerAccentHex).isEqualTo(DynamicColorGenerator.colorForName("Club"))
    }

    @Test
    fun `the colour chosen on this device wins over the derived one`() {
        val state = CommunityDetailUiState(community = club, appearance = CommunityAppearance(color = "FF0000", emoji = ""))

        assertThat(state.headerAccentHex).isEqualTo("FF0000")
    }
}
