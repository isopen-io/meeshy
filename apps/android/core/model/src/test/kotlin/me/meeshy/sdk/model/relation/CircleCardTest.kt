package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La carte « Notre cercle » de la page « Réglages » (planche R2, L1, L2). */
class CircleCardTest {

    private fun circle(level: RelationLevel, eligible: RelationLevel? = null, pending: RelationLevel? = null, blocked: Boolean = false) = ProfileCircle(
        link = RelationLink(userId = "u1", effectiveLevel = level, grantedByMe = level, since = "2026-12-02T10:00:00.000Z", eligibleFor = eligible),
        pending = pending,
        raiseBlocked = blocked,
    )

    @Test
    fun `une Connaissance ouvre l ecriture et annonce ce qu Ami ajoute`() {
        val card = CircleCard.of(circle(RelationLevel.ACQUAINTANCE))

        assertThat(card.opens).containsExactly(RelationFeature.DM_DIRECT)
        assertThat(card.next).isEqualTo(RelationLevel.FRIEND)
        assertThat(card.adds).containsExactly(RelationFeature.PRESENCE_ONLINE, RelationFeature.BRING, RelationFeature.LOCATION_TEMPORARY).inOrder()
        assertThat(card.since).isEqualTo("2026-12-02T10:00:00.000Z")
    }

    @Test
    fun `un Proche montre d abord ce que son niveau ouvre, puis le Bring`() {
        assertThat(CircleCard.of(circle(RelationLevel.CLOSE)).opens).containsExactly(
            RelationFeature.PRESENCE_DETAILED,
            RelationFeature.TALKIE,
            RelationFeature.TOGETHER,
            RelationFeature.DEVICE_BATTERY,
            RelationFeature.DEVICE_UNREACHABLE,
            RelationFeature.BRING,
        ).inOrder()
    }

    @Test
    fun `au Sang, rien ne reste a ajouter ni a demander`() {
        val card = CircleCard.of(circle(RelationLevel.BLOOD))

        assertThat(card.opens).containsExactly(
            RelationFeature.LOCATION_LIVE,
            RelationFeature.LOCATION_HISTORY,
            RelationFeature.LOCATION_PROXIMITY,
            RelationFeature.DEVICE_BATTERY_PULL,
            RelationFeature.TALKIE,
            RelationFeature.TOGETHER,
        ).inOrder()
        assertThat(card.next).isNull()
        assertThat(card.adds).isEmpty()
        assertThat(card.raise).isNull()
    }

    @Test
    fun `le bouton ne parait que si le cran se demande maintenant`() {
        assertThat(CircleCard.of(circle(RelationLevel.ACQUAINTANCE)).raise).isEqualTo(RelationLevel.FRIEND)
        assertThat(CircleCard.of(circle(RelationLevel.CLOSE)).raise).isNull()
        assertThat(CircleCard.of(circle(RelationLevel.CLOSE, eligible = RelationLevel.BLOOD)).raise).isEqualTo(RelationLevel.BLOOD)
        assertThat(CircleCard.of(circle(RelationLevel.CLOSE, eligible = RelationLevel.BLOOD, blocked = true)).raise).isNull()
        val asked = CircleCard.of(circle(RelationLevel.CLOSE, eligible = RelationLevel.BLOOD, pending = RelationLevel.BLOOD))
        assertThat(asked.raise).isNull()
        assertThat(asked.pending).isEqualTo(RelationLevel.BLOOD)
    }
}
