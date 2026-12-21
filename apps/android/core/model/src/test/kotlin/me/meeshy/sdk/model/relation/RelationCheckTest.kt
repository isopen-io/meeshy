package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Test

/**
 * « TU VAS BIEN ? » ET « DISPO POUR UN APPEL ? » (#25270, iso `RelationCheck.swift` + `UnifiedMapPersonCardModel.overflow`,
 * #25269) : le contrat lu par Android, la loi d'offre du ⋯ de la plaque, la lecture des refus et les boutons de la bannière.
 */
class RelationCheckTest {

    // Le contrat

    @Test
    fun `chaque type nomme sa notification de demande et ses reponses admises`() {
        assertThat(RelationCheckKind.WELLBEING.wire).isEqualTo("wellbeing")
        assertThat(RelationCheckKind.CALL.wire).isEqualTo("call")
        assertThat(RelationCheckKind.WELLBEING.askNotificationType).isEqualTo("wellbeing_ask")
        assertThat(RelationCheckKind.CALL.askNotificationType).isEqualTo("call_ask")
        assertThat(RelationCheckKind.WELLBEING.answers).containsExactly(RelationCheckAnswer.FINE)
        assertThat(RelationCheckKind.CALL.answers).containsExactly(RelationCheckAnswer.AVAILABLE, RelationCheckAnswer.NOT_NOW).inOrder()
    }

    @Test
    fun `une notification de sollicitation dit son type, toute autre ne dit rien`() {
        assertThat(RelationCheckKind.asked("wellbeing_ask")).isEqualTo(RelationCheckKind.WELLBEING)
        assertThat(RelationCheckKind.asked("call_ask")).isEqualTo(RelationCheckKind.CALL)
        assertThat(RelationCheckKind.asked("wellbeing_answered")).isNull()
        assertThat(RelationCheckKind.asked("device_battery_ask")).isNull()
        assertThat(RelationCheckKind.asked(null)).isNull()
    }

    @Test
    fun `les reponses partent sous leur nom de fil, pas maintenant avec son tiret`() {
        assertThat(RelationCheckAnswer.entries.map { it.wire }).containsExactly("fine", "available", "not-now").inOrder()
        assertThat(RelationCheckAnswer.of("not-now")).isEqualTo(RelationCheckAnswer.NOT_NOW)
        assertThat(RelationCheckAnswer.of("NOT_NOW")).isNull()
    }

    @Test
    fun `les corps montants sont ceux du contrat strict`() {
        val json = Json { explicitNulls = false }

        assertThat(json.encodeToString(RelationCheckAskBody.of(RelationCheckKind.CALL))).isEqualTo("""{"kind":"call"}""")
        assertThat(json.encodeToString(RelationCheckAnswerBody.of(RelationCheckAnswer.NOT_NOW))).isEqualTo("""{"answer":"not-now"}""")
    }

    @Test
    fun `l'identifiant d'une demande est de 32 caracteres hexadecimaux`() {
        assertThat(RelationCheckContract.isAskId("0123456789abcdef0123456789ABCDEF")).isTrue()
        assertThat(RelationCheckContract.isAskId("0123456789abcdef")).isFalse()
        assertThat(RelationCheckContract.isAskId("zz23456789abcdef0123456789abcdef")).isFalse()
        assertThat(RelationCheckContract.isAskId(null)).isFalse()
    }

    // La loi d'offre du ⋯ de la plaque

    @Test
    fun `Tu vas bien suit le Bring et Dispo pour un appel suit la dispo d'appel, des Ami`() {
        listOf(SharedLocationCircle.FRIEND, SharedLocationCircle.CLOSE, SharedLocationCircle.BLOOD).forEach { circle ->
            assertThat(RelationCheckOffer.offered(circle, isOffline = false))
                .containsExactly(RelationCheckKind.WELLBEING, RelationCheckKind.CALL).inOrder()
        }
    }

    @Test
    fun `hors ligne aucune demande n'est offerte`() {
        assertThat(RelationCheckOffer.offered(SharedLocationCircle.BLOOD, isOffline = true)).isEmpty()
    }

    @Test
    fun `un cercle non servi n'ouvre aucune demande`() {
        assertThat(RelationCheckOffer.offered(null, isOffline = false)).isEmpty()
    }

    @Test
    fun `la loi suit le niveau minimal de chaque feature, pas une table recopiee`() {
        assertThat(RelationFeature.BRING.minimumLevel).isEqualTo(RelationLevel.FRIEND)
        assertThat(RelationFeature.PRESENCE_CALL_AVAILABILITY.minimumLevel).isEqualTo(RelationLevel.FRIEND)
        assertThat(RelationCheckKind.WELLBEING.feature).isEqualTo(RelationFeature.BRING)
        assertThat(RelationCheckKind.CALL.feature).isEqualTo(RelationFeature.PRESENCE_CALL_AVAILABILITY)
    }

    // La lecture des refus

    @Test
    fun `le code nomme par la passerelle passe avant le statut`() {
        assertThat(RelationCheckAskOutcome.ofRefusal("RELATION_CHECK_TOO_SOON", 500)).isEqualTo(RelationCheckAskOutcome.TOO_SOON)
        assertThat(RelationCheckAskOutcome.ofRefusal("RELATION_CHECK_FORBIDDEN", 500)).isEqualTo(RelationCheckAskOutcome.FORBIDDEN)
    }

    @Test
    fun `sans code nomme, le statut decide`() {
        assertThat(RelationCheckAskOutcome.ofRefusal(null, 429)).isEqualTo(RelationCheckAskOutcome.TOO_SOON)
        assertThat(RelationCheckAskOutcome.ofRefusal("HTTP_403", 403)).isEqualTo(RelationCheckAskOutcome.FORBIDDEN)
        assertThat(RelationCheckAskOutcome.ofRefusal(null, 404)).isEqualTo(RelationCheckAskOutcome.UNAVAILABLE)
        assertThat(RelationCheckAskOutcome.ofRefusal(null, 503)).isEqualTo(RelationCheckAskOutcome.UNAVAILABLE)
        assertThat(RelationCheckAskOutcome.ofRefusal(null, 500)).isEqualTo(RelationCheckAskOutcome.FAILED)
        assertThat(RelationCheckAskOutcome.ofRefusal("PARSE", null)).isEqualTo(RelationCheckAskOutcome.FAILED)
    }

    @Test
    fun `le transport coupe dit hors ligne`() {
        assertThat(RelationCheckAskOutcome.ofRefusal("NETWORK", null)).isEqualTo(RelationCheckAskOutcome.OFFLINE)
        assertThat(RelationCheckAnswerOutcome.ofRefusal("NETWORK", null)).isEqualTo(RelationCheckAnswerOutcome.OFFLINE)
    }

    @Test
    fun `deja demande n'est pas un echec, la personne a bien une demande en cours`() {
        assertThat(RelationCheckAskOutcome.ASKED.isSent).isTrue()
        assertThat(RelationCheckAskOutcome.TOO_SOON.isSent).isTrue()
        listOf(
            RelationCheckAskOutcome.FORBIDDEN,
            RelationCheckAskOutcome.UNAVAILABLE,
            RelationCheckAskOutcome.OFFLINE,
            RelationCheckAskOutcome.FAILED,
        ).forEach { assertThat(it.isSent).isFalse() }
    }

    @Test
    fun `une reponse a une demande partie ou etrangere est gone, une reponse hors type est invalide`() {
        assertThat(RelationCheckAnswerOutcome.ofRefusal("RELATION_CHECK_GONE", 410)).isEqualTo(RelationCheckAnswerOutcome.GONE)
        assertThat(RelationCheckAnswerOutcome.ofRefusal(null, 404)).isEqualTo(RelationCheckAnswerOutcome.GONE)
        assertThat(RelationCheckAnswerOutcome.ofRefusal(null, 410)).isEqualTo(RelationCheckAnswerOutcome.GONE)
        assertThat(RelationCheckAnswerOutcome.ofRefusal("RELATION_CHECK_INVALID", 400)).isEqualTo(RelationCheckAnswerOutcome.INVALID)
        assertThat(RelationCheckAnswerOutcome.ofRefusal(null, 400)).isEqualTo(RelationCheckAnswerOutcome.INVALID)
        assertThat(RelationCheckAnswerOutcome.ofRefusal(null, 500)).isEqualTo(RelationCheckAnswerOutcome.FAILED)
    }

    @Test
    fun `la banniere se retire quand la reponse est faite, ou quand il n'y a plus rien a repondre`() {
        assertThat(RelationCheckAnswerOutcome.ANSWERED.retiresBanner).isTrue()
        assertThat(RelationCheckAnswerOutcome.GONE.retiresBanner).isTrue()
        assertThat(RelationCheckAnswerOutcome.OFFLINE.retiresBanner).isFalse()
        assertThat(RelationCheckAnswerOutcome.FAILED.retiresBanner).isFalse()
        assertThat(RelationCheckAnswerOutcome.INVALID.retiresBanner).isFalse()
    }

    // Les boutons de la bannière

    private fun push(type: String?, askId: String? = ASK_ID, userId: String? = "64b7f0c2a1b2c3d4e5f60718") =
        buildMap {
            type?.let { put("type", it) }
            askId?.let { put("askId", it) }
            userId?.let { put("userId", it) }
            put("senderDisplayName", "Awa")
            put("senderUsername", "awa")
        }

    @Test
    fun `Tu vas bien porte Je vais bien`() {
        val ask = RelationCheckPush.from(push("wellbeing_ask"))!!

        assertThat(ask.kind).isEqualTo(RelationCheckKind.WELLBEING)
        assertThat(RelationCheckBannerActions.of(ask.kind))
            .containsExactly(RelationCheckBannerAction.Answer(RelationCheckAnswer.FINE))
    }

    @Test
    fun `Dispo pour un appel porte Oui dispo, Appeler et Pas maintenant, dans cet ordre`() {
        val ask = RelationCheckPush.from(push("call_ask"))!!

        assertThat(RelationCheckBannerActions.of(ask.kind)).containsExactly(
            RelationCheckBannerAction.Answer(RelationCheckAnswer.AVAILABLE),
            RelationCheckBannerAction.CallBack,
            RelationCheckBannerAction.Answer(RelationCheckAnswer.NOT_NOW),
        ).inOrder()
    }

    @Test
    fun `la demande lue porte la demande, le demandeur et son nom`() {
        val ask = RelationCheckPush.from(push("call_ask"))!!

        assertThat(ask.askId).isEqualTo(ASK_ID)
        assertThat(ask.askerId).isEqualTo("64b7f0c2a1b2c3d4e5f60718")
        assertThat(ask.askerName).isEqualTo("Awa")
    }

    @Test
    fun `sans nom affiche le pseudo nomme le demandeur, sans demandeur sur rien`() {
        val withoutDisplay = push("call_ask") - "senderDisplayName"
        val withSenderOnly = push("call_ask", userId = null) + ("senderId" to "abc")

        assertThat(RelationCheckPush.from(withoutDisplay)!!.askerName).isEqualTo("awa")
        assertThat(RelationCheckPush.from(withSenderOnly)!!.askerId).isEqualTo("abc")
        assertThat(RelationCheckPush.from(push("call_ask", userId = null))!!.askerId).isNull()
    }

    @Test
    fun `une notification sans demande valide ou d'un autre type ne porte aucun bouton`() {
        assertThat(RelationCheckPush.from(push("call_ask", askId = null))).isNull()
        assertThat(RelationCheckPush.from(push("call_ask", askId = "nope"))).isNull()
        assertThat(RelationCheckPush.from(push("call_ask_answered"))).isNull()
        assertThat(RelationCheckPush.from(push("device_battery_ask"))).isNull()
        assertThat(RelationCheckPush.from(push(null))).isNull()
    }

    private companion object {
        const val ASK_ID = "0123456789abcdef0123456789abcdef"
    }
}
