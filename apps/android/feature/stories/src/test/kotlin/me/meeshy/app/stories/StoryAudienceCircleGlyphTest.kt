package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.component.avatar.circleBadgeIcon
import me.meeshy.ui.component.avatar.circleBadgeStyle
import org.junit.Test

/** #20532 — l'audience choisie porte la goutte et la flamme de l'avatar, dans leurs couleurs. */
class StoryAudienceCircleGlyphTest {

    @Test
    fun `Sang et Proche portent le glyphe et la couleur de leur cercle`() {
        mapOf(StoryVisibility.BLOOD to RelationLevel.BLOOD, StoryVisibility.CLOSE to RelationLevel.CLOSE).forEach { (audience, level) ->
            assertThat(audience.icon()).isSameInstanceAs(level.circleBadgeIcon())
            assertThat(audience.paintedCircle()).isEqualTo(level)
            assertThat(circleBadgeStyle(level)).isNotNull()
        }
    }

    @Test
    fun `les autres audiences restent a l'encre du socle`() {
        val plain = StoryVisibility.entries - setOf(StoryVisibility.BLOOD, StoryVisibility.CLOSE)
        plain.forEach { assertThat(it.paintedCircle()).isNull() }
    }
}
