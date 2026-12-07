package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.friend.FriendPreviewAction.ACCEPT
import me.meeshy.sdk.model.friend.FriendPreviewAction.BATTERY
import me.meeshy.sdk.model.friend.FriendPreviewAction.BLOCK
import me.meeshy.sdk.model.friend.FriendPreviewAction.CALL
import me.meeshy.sdk.model.friend.FriendPreviewAction.CANCEL
import me.meeshy.sdk.model.friend.FriendPreviewAction.CIRCLE
import me.meeshy.sdk.model.friend.FriendPreviewAction.DECLINE
import me.meeshy.sdk.model.friend.FriendPreviewAction.DIRECTIONS
import me.meeshy.sdk.model.friend.FriendPreviewAction.PROFILE
import me.meeshy.sdk.model.friend.FriendPreviewAction.RENAME
import me.meeshy.sdk.model.friend.FriendPreviewAction.WRITE
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.SharedLocationEntry
import me.meeshy.sdk.model.relation.SharedLocationFreshness
import me.meeshy.sdk.model.relation.SharedLocationMotion
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import org.junit.Test

/** L'aperçu d'un ami au long press (vue Amis v2, B1–B2) : le menu ne porte que les gestes qui existent, l'aperçu que le servi. */
class FriendPreviewTest {

    private val all = FriendPreviewAction.entries.toSet()
    private val now = 1_765_000_000_000L

    private fun entry(
        latitude: Double = 48.8566,
        longitude: Double = 2.3522,
        updatedAt: Long = now - 4 * 60_000L,
        motion: SharedLocationMotion? = null,
    ) = SharedLocationEntry(
        latitude = latitude,
        longitude = longitude,
        precision = SharedLocationPrecision.EXACT,
        radiusMeters = 0.0,
        circle = null,
        updatedAtMillis = updatedAt,
        deadlineMillis = now + 3_600_000L,
        motion = motion,
    )

    @Test
    fun `le menu suit l'ordre de la maquette, en trois groupes`() {
        val groups = FriendPreviewActions.groups(all, sharesPosition = true, level = RelationLevel.BLOOD)

        assertThat(groups).containsExactly(
            listOf(PROFILE, WRITE, CALL, CIRCLE),
            listOf(DIRECTIONS, BATTERY, RENAME),
            listOf(BLOCK),
        ).inOrder()
    }

    @Test
    fun `une action dont le geste n'existe pas n'est pas au menu`() {
        val groups = FriendPreviewActions.groups(all - CALL - RENAME - CIRCLE, sharesPosition = true, level = RelationLevel.BLOOD)

        assertThat(groups).containsExactly(listOf(PROFILE, WRITE), listOf(DIRECTIONS, BATTERY), listOf(BLOCK)).inOrder()
    }

    @Test
    fun `l'itineraire exige sa position partagee`() {
        assertThat(FriendPreviewActions.offered(DIRECTIONS, all, sharesPosition = false, level = RelationLevel.BLOOD)).isFalse()
        assertThat(FriendPreviewActions.offered(DIRECTIONS, all, sharesPosition = true, level = RelationLevel.FRIEND)).isTrue()
    }

    @Test
    fun `la batterie ne se demande qu'a un Sang`() {
        assertThat(FriendPreviewActions.offered(BATTERY, all, sharesPosition = false, level = RelationLevel.BLOOD)).isTrue()
        assertThat(FriendPreviewActions.offered(BATTERY, all, sharesPosition = false, level = RelationLevel.CLOSE)).isFalse()
        assertThat(FriendPreviewActions.offered(BATTERY, all, sharesPosition = false, level = null)).isFalse()
    }

    @Test
    fun `un groupe vide ne se pose pas, ni son separateur`() {
        val groups = FriendPreviewActions.groups(setOf(PROFILE, BLOCK, DIRECTIONS, BATTERY), sharesPosition = false, level = RelationLevel.FRIEND)

        assertThat(groups).containsExactly(listOf(PROFILE), listOf(BLOCK)).inOrder()
    }

    @Test
    fun `bloquer est la seule action destructive`() {
        assertThat(FriendPreviewAction.entries.filter { it.isDestructive }).containsExactly(BLOCK)
    }

    @Test
    fun `sans position partagee, pas de carte, de fraicheur, de distance a moi ni de deplacement`() {
        val facts = FriendPreviewFacts.of(RelationLevel.CLOSE, position = null, me = GeoPoint(48.0, 2.0), hasBloodDistance = false, nowMillis = now)

        assertThat(facts.showsMap).isFalse()
        assertThat(facts.freshness).isNull()
        assertThat(facts.distanceMeters).isNull()
        assertThat(facts.motion).isNull()
        assertThat(facts.circle).isEqualTo(RelationLevel.CLOSE)
    }

    @Test
    fun `sa position partagee pose la carte, sa fraicheur et, ma position connue, la distance entre nous`() {
        val facts = FriendPreviewFacts.of(
            RelationLevel.FRIEND,
            position = entry(),
            me = GeoPoint(48.8566, 2.3622),
            hasBloodDistance = false,
            nowMillis = now,
        )

        assertThat(facts.showsMap).isTrue()
        assertThat(facts.freshness).isEqualTo(SharedLocationFreshness.Stale(4))
        assertThat(facts.distanceMeters!!).isWithin(20.0).of(731.0)
        assertThat(facts.showsBloodDistance).isFalse()
    }

    @Test
    fun `sans ma position, la distance d'un Sang qui la partage prend le relais`() {
        assertThat(FriendPreviewFacts.of(RelationLevel.BLOOD, entry(), me = null, hasBloodDistance = true, nowMillis = now).showsBloodDistance)
            .isTrue()
        assertThat(FriendPreviewFacts.of(RelationLevel.CLOSE, null, me = null, hasBloodDistance = true, nowMillis = now).showsBloodDistance)
            .isFalse()
        assertThat(FriendPreviewFacts.of(RelationLevel.BLOOD, entry(), GeoPoint(48.0, 2.0), hasBloodDistance = true, nowMillis = now).showsBloodDistance)
            .isFalse()
    }

    @Test
    fun `le deplacement ne se montre que frais et en mouvement`() {
        val moving = entry(updatedAt = now - 60_000L, motion = SharedLocationMotion.WALKING)
        val old = entry(updatedAt = now - 6 * 60_000L, motion = SharedLocationMotion.WALKING)
        val still = entry(updatedAt = now - 60_000L, motion = SharedLocationMotion.STATIONARY)

        assertThat(FriendPreviewFacts.of(RelationLevel.FRIEND, moving, null, false, now).motion).isEqualTo(SharedLocationMotion.WALKING)
        assertThat(FriendPreviewFacts.of(RelationLevel.FRIEND, old, null, false, now).motion).isNull()
        assertThat(FriendPreviewFacts.of(RelationLevel.FRIEND, still, null, false, now).motion).isNull()
    }

    @Test
    fun `le cercle ne se nomme qu'au-dessus de Public`() {
        assertThat(FriendPreviewFacts.of(RelationLevel.PUBLIC, null, null, false, now).circle).isNull()
        assertThat(FriendPreviewFacts.of(null, null, null, false, now).circle).isNull()
        assertThat(FriendPreviewFacts.of(RelationLevel.ACQUAINTANCE, null, null, false, now).circle).isEqualTo(RelationLevel.ACQUAINTANCE)
    }

    @Test
    fun `une amie n'a jamais les gestes d'une demande`() {
        val groups = FriendPreviewActions.groups(all, sharesPosition = true, level = RelationLevel.BLOOD, relation = FriendPreviewRelation.FRIEND)

        assertThat(groups.flatten()).containsNoneOf(ACCEPT, DECLINE, CANCEL)
    }

    @Test
    fun `une demande recue n'offre que voir, ecrire, accepter, refuser et bloquer`() {
        val groups = FriendPreviewActions.groups(all, sharesPosition = true, level = RelationLevel.BLOOD, relation = FriendPreviewRelation.RECEIVED)

        assertThat(groups).containsExactly(listOf(PROFILE, WRITE), listOf(ACCEPT, DECLINE), listOf(BLOCK)).inOrder()
    }

    @Test
    fun `une demande envoyee n'offre que voir, ecrire, annuler et bloquer`() {
        val groups = FriendPreviewActions.groups(all, sharesPosition = true, level = null, relation = FriendPreviewRelation.SENT)

        assertThat(groups).containsExactly(listOf(PROFILE, WRITE), listOf(CANCEL), listOf(BLOCK)).inOrder()
    }

    @Test
    fun `une personne sans lien n'offre que voir, ecrire et bloquer`() {
        val groups = FriendPreviewActions.groups(all, sharesPosition = true, level = null, relation = FriendPreviewRelation.STRANGER)

        assertThat(groups).containsExactly(listOf(PROFILE, WRITE), listOf(BLOCK)).inOrder()
    }

    @Test
    fun `un geste de demande que l'hote ne sait pas faire ne parait pas`() {
        val groups = FriendPreviewActions.groups(setOf(PROFILE, ACCEPT, BLOCK), sharesPosition = false, level = null, relation = FriendPreviewRelation.RECEIVED)

        assertThat(groups).containsExactly(listOf(PROFILE), listOf(ACCEPT), listOf(BLOCK)).inOrder()
    }
}
