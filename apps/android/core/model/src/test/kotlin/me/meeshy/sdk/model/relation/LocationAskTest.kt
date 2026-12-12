package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * « TU ES OÙ ? » SUR LA FICHE D'UN AMI (#23317, iso #23315) : la rangée de position porte deux gestes côte à côte,
 * « Partager ma position » et « Tu es où ? ». Le second n'est offert que dès Ami (`location.temporary`) ; sous Ami il est
 * ABSENT, jamais grisé, même quand la rangée reste là pour « Arrêter » un partage en cours.
 */
class LocationAskTest {

    @Test
    fun `sous Ami la rangee ne propose rien quand rien n'est partage`() {
        listOf(null, RelationLevel.PUBLIC, RelationLevel.COMMUNITY, RelationLevel.ACQUAINTANCE).forEach { level ->
            assertThat(ProfileLocationGestures.of(level, isSharing = false)).isEmpty()
        }
    }

    @Test
    fun `sous Ami un partage en cours reste arretable, et Tu es ou reste absent`() {
        listOf(null, RelationLevel.PUBLIC, RelationLevel.COMMUNITY, RelationLevel.ACQUAINTANCE).forEach { level ->
            assertThat(ProfileLocationGestures.of(level, isSharing = true)).containsExactly(ProfileLocationGesture.STOP)
        }
    }

    @Test
    fun `des Ami les deux gestes sont cote a cote, le partage d'abord`() {
        listOf(RelationLevel.FRIEND, RelationLevel.CLOSE, RelationLevel.BLOOD).forEach { level ->
            assertThat(ProfileLocationGestures.of(level, isSharing = false))
                .containsExactly(ProfileLocationGesture.SHARE, ProfileLocationGesture.ASK).inOrder()
        }
    }

    @Test
    fun `des Ami pendant un partage, Arreter prend la place de Partager et Tu es ou reste`() {
        assertThat(ProfileLocationGestures.of(RelationLevel.FRIEND, isSharing = true))
            .containsExactly(ProfileLocationGesture.STOP, ProfileLocationGesture.ASK).inOrder()
    }

    @Test
    fun `le seuil est celui de la loi d'acces, pas un niveau recopie`() {
        val opening = RelationFeature.LOCATION_TEMPORARY.minimumLevel
        RelationLevel.entries.forEach { level ->
            assertThat(LocationAskOfferRule.offers(level)).isEqualTo(level >= opening)
        }
    }

    @Test
    fun `un refus nomme se lit par son code avant son statut`() {
        assertThat(LocationAskOutcome.ofRefusal("SHARED_LOCATION_REQUEST_TOO_SOON", 429)).isEqualTo(LocationAskOutcome.TOO_SOON)
        assertThat(LocationAskOutcome.ofRefusal("SHARED_LOCATION_REQUEST_FORBIDDEN", 403)).isEqualTo(LocationAskOutcome.FORBIDDEN)
        assertThat(LocationAskOutcome.ofRefusal("SHARED_LOCATION_RATE_LIMITED", 429)).isEqualTo(LocationAskOutcome.RATE_LIMITED)
        assertThat(LocationAskOutcome.ofRefusal("SHARED_LOCATION_UNAVAILABLE", 503)).isEqualTo(LocationAskOutcome.UNAVAILABLE)
    }

    @Test
    fun `un refus sans code garde le sens de son statut, et le transport coupe dit hors ligne`() {
        assertThat(LocationAskOutcome.ofRefusal(null, 429)).isEqualTo(LocationAskOutcome.TOO_SOON)
        assertThat(LocationAskOutcome.ofRefusal("HTTP_403", 403)).isEqualTo(LocationAskOutcome.FORBIDDEN)
        assertThat(LocationAskOutcome.ofRefusal("HTTP_404", 404)).isEqualTo(LocationAskOutcome.UNAVAILABLE)
        assertThat(LocationAskOutcome.ofRefusal(null, 503)).isEqualTo(LocationAskOutcome.UNAVAILABLE)
        assertThat(LocationAskOutcome.ofRefusal("HTTP_500", 500)).isEqualTo(LocationAskOutcome.FAILED)
        assertThat(LocationAskOutcome.ofRefusal("NETWORK", null)).isEqualTo(LocationAskOutcome.OFFLINE)
    }

    @Test
    fun `le geste dit aussitot Demande envoyee, puis le refus le remplace`() {
        val begun = LocationAskStatus().begin()
        assertThat(begun.isSending).isTrue()
        assertThat(begun.notice).isEqualTo(LocationAskNotice.SENT)

        val refused = begun.settle(LocationAskOutcome.TOO_SOON)
        assertThat(refused.isSending).isFalse()
        assertThat(refused.notice).isEqualTo(LocationAskNotice.TOO_SOON)

        assertThat(begun.settle(LocationAskOutcome.ASKED).notice).isEqualTo(LocationAskNotice.SENT)
    }

    @Test
    fun `chaque issue se dit a cote du bouton`() {
        val said = LocationAskOutcome.entries.associateWith { LocationAskStatus().begin().settle(it).notice }
        assertThat(said).containsExactly(
            LocationAskOutcome.ASKED, LocationAskNotice.SENT,
            LocationAskOutcome.TOO_SOON, LocationAskNotice.TOO_SOON,
            LocationAskOutcome.FORBIDDEN, LocationAskNotice.FORBIDDEN,
            LocationAskOutcome.RATE_LIMITED, LocationAskNotice.FAILED,
            LocationAskOutcome.UNAVAILABLE, LocationAskNotice.UNAVAILABLE,
            LocationAskOutcome.OFFLINE, LocationAskNotice.OFFLINE,
            LocationAskOutcome.FAILED, LocationAskNotice.FAILED,
        )
        assertThat(LocationAskStatus().begin().settle(LocationAskOutcome.TOO_SOON).dismissed().notice).isNull()
    }
}
