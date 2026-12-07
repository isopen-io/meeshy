package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class StoryRailBarsToggleTest {

    @Test
    fun `toucher le coeur ouvre la barre de reactions et n envoie rien, comme iOS`() {
        val after = StoryRailOpenBars.CLOSED.afterTap(StoryScrubKind.Reactions)
        assertThat(after).isEqualTo(StoryRailOpenBars(reactions = true, languages = false))
    }

    @Test
    fun `un second toucher du coeur referme la barre`() {
        val open = StoryRailOpenBars(reactions = true, languages = false)
        assertThat(open.afterTap(StoryScrubKind.Reactions)).isEqualTo(StoryRailOpenBars.CLOSED)
    }

    @Test
    fun `ouvrir une barre ferme l autre`() {
        val languages = StoryRailOpenBars(reactions = false, languages = true)
        assertThat(languages.afterTap(StoryScrubKind.Reactions)).isEqualTo(StoryRailOpenBars(reactions = true, languages = false))
        val reactions = StoryRailOpenBars(reactions = true, languages = false)
        assertThat(reactions.afterTap(StoryScrubKind.Languages)).isEqualTo(StoryRailOpenBars(reactions = false, languages = true))
    }
}
