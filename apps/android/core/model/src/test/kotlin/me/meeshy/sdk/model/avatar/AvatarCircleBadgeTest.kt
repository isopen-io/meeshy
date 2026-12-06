package me.meeshy.sdk.model.avatar

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

/** La pastille de cercle en bas à gauche de l'avatar, iso `AvatarCircleBadge` iOS (#20178). */
class AvatarCircleBadgeTest {

    @Test
    fun `aucune pastille hors cercle - Public ou rien de servi`() {
        assertThat(AvatarCircleBadge.shownLevel(null)).isNull()
        assertThat(AvatarCircleBadge.shownLevel(RelationLevel.PUBLIC)).isNull()
        assertThat(AvatarCircleBadge.shownLevel(RelationLevel.ACQUAINTANCE)).isEqualTo(RelationLevel.ACQUAINTANCE)
        assertThat(AvatarCircleBadge.shownLevel(RelationLevel.BLOOD)).isEqualTo(RelationLevel.BLOOD)
    }

    @Test
    fun `la pastille d'un avatar de liste mesure 14 et ne grossit jamais au-dela de 30`() {
        assertThat(AvatarCircleBadge.diameter(44f)).isWithin(0.001f).of(14.08f)
        assertThat(AvatarCircleBadge.diameter(20f)).isEqualTo(14f)
        assertThat(AvatarCircleBadge.diameter(200f)).isEqualTo(30f)
        assertThat(AvatarCircleBadge.isDrawn(27f)).isFalse()
        assertThat(AvatarCircleBadge.isDrawn(44f)).isTrue()
    }

    @Test
    fun `elle se pose sur le contour, a 45 degres, en miroir du point de presence`() {
        val diameter = AvatarCircleBadge.diameter(44f)
        assertThat(AvatarCircleBadge.centerOffset(44f, 44f, diameter))
            .isEqualTo(AvatarPresenceDot.centerOffset(44f, 44f, diameter))
    }
}
