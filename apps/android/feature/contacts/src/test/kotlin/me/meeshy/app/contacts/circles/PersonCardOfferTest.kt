package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.relation.SharedLocationCircle
import org.junit.Test

/**
 * Ce que la carte unifiée offre pour CHAQUE personne (#22546), iso `UnifiedMapPersonActions.offered` (iOS) : écrire
 * toujours, appeler en ligne, Talkie dès Proche, Bring dès Ami quand la passerelle l'offre ; ce qui est fermé est absent.
 */
class PersonCardOfferTest {

    @Test
    fun `un Proche en ligne se voit offrir les quatre actions, dans l ordre de la fiche`() {
        val offered = PersonCardOffer.offered(SharedLocationCircle.CLOSE, isOffline = false, bringIsAvailable = true)

        assertThat(offered)
            .containsExactly(PersonCardAction.CALL, PersonCardAction.WRITE, PersonCardAction.TALKIE, PersonCardAction.BRING)
            .inOrder()
    }

    @Test
    fun `un Ami n a pas de Talkie, qui s ouvre des Proche`() {
        val offered = PersonCardOffer.offered(SharedLocationCircle.FRIEND, isOffline = false, bringIsAvailable = true)

        assertThat(offered).containsExactly(PersonCardAction.CALL, PersonCardAction.WRITE, PersonCardAction.BRING).inOrder()
    }

    @Test
    fun `un cercle non servi n ouvre que ce qui ne depend pas de lui`() {
        val offered = PersonCardOffer.offered(circle = null, isOffline = false, bringIsAvailable = true)

        assertThat(offered).containsExactly(PersonCardAction.CALL, PersonCardAction.WRITE).inOrder()
    }

    @Test
    fun `hors ligne, seul Ecrire reste, il part en file`() {
        val offered = PersonCardOffer.offered(SharedLocationCircle.BLOOD, isOffline = true, bringIsAvailable = true)

        assertThat(offered).containsExactly(PersonCardAction.WRITE)
    }

    @Test
    fun `un Bring que la passerelle n offre pas est absent`() {
        val offered = PersonCardOffer.offered(SharedLocationCircle.BLOOD, isOffline = false, bringIsAvailable = false)

        assertThat(offered).doesNotContain(PersonCardAction.BRING)
        assertThat(offered).contains(PersonCardAction.TALKIE)
    }

    @Test
    fun `sans regle propre a l hote, la fiche prend ce que l application fournit pour la personne`() {
        val talkie: PersonCardTile = {}
        val provided = LocationMapActions(onWrite = {}, onCall = {}, talkie = talkie)

        assertThat(LocationMapActions.resolve(host = null, provided = provided)).isSameInstanceAs(provided)
    }

    @Test
    fun `l hote tranche Ecrire, Appeler et Partager, les tuiles Talkie et Bring viennent de l application`() {
        val talkie: PersonCardTile = {}
        val bring: PersonCardTile = {}
        val share = {}
        val host = LocationMapActions(onShareMine = share)
        val provided = LocationMapActions(onWrite = {}, onCall = {}, talkie = talkie, bring = bring)

        val resolved = LocationMapActions.resolve(host = host, provided = provided)

        assertThat(resolved.onWrite).isNull()
        assertThat(resolved.onCall).isNull()
        assertThat(resolved.onShareMine).isSameInstanceAs(share)
        assertThat(resolved.talkie).isSameInstanceAs(talkie)
        assertThat(resolved.bring).isSameInstanceAs(bring)
    }

    @Test
    fun `les demandes Tu vas bien et Dispo pour un appel viennent toujours de l application, meme sous la regle de l hote (#25270)`() {
        val wellbeing = {}
        val call = {}
        val host = LocationMapActions(onShareMine = {})
        val provided = LocationMapActions(onAskWellbeing = wellbeing, onAskCall = call)

        val resolved = LocationMapActions.resolve(host = host, provided = provided)

        assertThat(resolved.onAskWellbeing).isSameInstanceAs(wellbeing)
        assertThat(resolved.onAskCall).isSameInstanceAs(call)
    }
}

