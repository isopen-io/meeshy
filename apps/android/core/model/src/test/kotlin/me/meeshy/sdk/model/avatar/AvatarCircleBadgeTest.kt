package me.meeshy.sdk.model.avatar

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLevelRaisedEvent
import me.meeshy.sdk.model.relation.RelationLink
import org.junit.Test

/** La pastille de cercle d'un avatar, en bas à gauche (#20178) — miroir d'`AvatarCircleBadge` (iOS). */
class AvatarCircleBadgeTest {

    private fun link(userId: String, level: RelationLevel) =
        RelationLink(userId = userId, effectiveLevel = level, grantedByMe = level)

    @Test
    fun `hors cercle, aucune pastille`() {
        assertThat(AvatarCircleBadge.shownLevel(null)).isNull()
        assertThat(AvatarCircleBadge.shownLevel(RelationLevel.PUBLIC)).isNull()
        assertThat(AvatarCircleBadge.shownLevel(RelationLevel.COMMUNITY)).isEqualTo(RelationLevel.COMMUNITY)
        assertThat(AvatarCircleBadge.shownLevel(RelationLevel.BLOOD)).isEqualTo(RelationLevel.BLOOD)
    }

    @Test
    fun `sous 28 dp d'avatar, la pastille ne se peint pas`() {
        assertThat(AvatarCircleBadge.isDrawn(27.9f)).isFalse()
        assertThat(AvatarCircleBadge.isDrawn(28f)).isTrue()
    }

    @Test
    fun `le diametre est celui de la loi des ornements, borne entre 10 et 30 dp`() {
        assertThat(AvatarCircleBadge.diameter(28f)).isWithin(0.001f).of(10.08f)
        assertThat(AvatarCircleBadge.diameter(20f)).isEqualTo(10f)
        assertThat(AvatarCircleBadge.diameter(44f)).isWithin(0.001f).of(15.84f)
        assertThat(AvatarCircleBadge.diameter(52f)).isWithin(0.001f).of(18.72f)
        assertThat(AvatarCircleBadge.diameter(88f)).isWithin(0.001f).of(25.344f)
        assertThat(AvatarCircleBadge.diameter(200f)).isEqualTo(30f)
    }

    @Test
    fun `la pastille est le miroir horizontal du point de presence, sur le cercle de l'empreinte`() {
        val layout = AvatarBadgeLayout(44f)
        val circle = checkNotNull(layout.circle)
        val presence = layout.presence()
        assertThat(circle.centerX).isWithin(0.001f).of(44f - presence.centerX)
        assertThat(circle.centerY).isWithin(0.001f).of(presence.centerY)
    }

    @Test
    fun `la table des liens garde le niveau effectif au-dessus de Public, jamais le mien`() {
        val levels = AvatarCircleLevels.of(
            listOf(link("a", RelationLevel.CLOSE), link("b", RelationLevel.PUBLIC), link("me", RelationLevel.BLOOD)),
            viewerId = "me",
        )
        assertThat(levels.level("a")).isEqualTo(RelationLevel.CLOSE)
        assertThat(levels.level("b")).isNull()
        assertThat(levels.level("me")).isNull()
        assertThat(levels.level("inconnu")).isNull()
        assertThat(levels.level(null)).isNull()
        assertThat(levels.level("")).isNull()
    }

    @Test
    fun `une elevation recue en direct pose le nouveau cercle`() {
        val levels = AvatarCircleLevels.of(listOf(link("a", RelationLevel.FRIEND)), viewerId = "me")
            .raised(RelationLevelRaisedEvent(userId = "a", level = "CLOSE"), viewerId = "me")
            .raised(RelationLevelRaisedEvent(userId = "c", level = "ACQUAINTANCE"), viewerId = "me")
        assertThat(levels.level("a")).isEqualTo(RelationLevel.CLOSE)
        assertThat(levels.level("c")).isEqualTo(RelationLevel.ACQUAINTANCE)
    }

    @Test
    fun `ma propre elevation ou un niveau illisible ne pose aucune pastille`() {
        val levels = AvatarCircleLevels.NONE
            .raised(RelationLevelRaisedEvent(userId = "me", level = "BLOOD"), viewerId = "me")
            .raised(RelationLevelRaisedEvent(userId = "x", level = "???"), viewerId = "me")
        assertThat(levels.byUser).isEmpty()
    }
}
