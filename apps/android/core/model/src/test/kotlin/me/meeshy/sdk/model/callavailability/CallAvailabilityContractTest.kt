package me.meeshy.sdk.model.callavailability

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.push.PushPayload
import me.meeshy.sdk.model.push.PushTapDestination
import org.junit.Test

/**
 * Le décodeur de « dispo pour un appel » (#18743, TEL-07), nourri des charges telles que la passerelle les émet
 * (`callAvailabilityRelay.ts` → `call-availability:updated` / `call-availability:cleared`, `GET /relations/call-availability`,
 * `/me/call-availability`) et traversant la VRAIE couche de désérialisation, avec la configuration `Json` du client réseau.
 */
class CallAvailabilityContractTest {
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
        coerceInputValues = true
        encodeDefaults = false
    }

    private val awa = "64b7f0c2a1b2c3d4e5f60718"
    private val since = "2026-12-04T17:30:00.000Z"
    private val until = "2026-12-04T18:30:00.000Z"
    private val millis = { iso: String -> Instant.parse(iso).toEpochMilli() }

    private fun updated(raw: String) = json.decodeFromString(CallAvailabilityUpdatedWire.serializer(), raw).served()

    private fun cleared(raw: String) = json.decodeFromString(CallAvailabilityClearedWire.serializer(), raw).served()

    private fun state(userId: String = awa) = """{"userId":"$userId","since":"$since","until":"$until"}"""

    @Test
    fun `updated se lit avec son etat et son annonce`() {
        val event = updated("""{"userId":"$awa","state":${state()},"announcement":{"kind":"available","at":"$since"}}""")
            as CallAvailabilityEvent.Updated
        assertThat(event.state).isEqualTo(CallAvailabilityState(awa, millis(since), millis(until)))
        assertThat(event.announcedAtMillis).isEqualTo(millis(since))
    }

    @Test
    fun `une annonce inconnue est ignoree, jamais l'evenement`() {
        val unknown = updated("""{"userId":"$awa","state":${state()},"announcement":{"kind":"busy","at":"$since"}}""")
            as CallAvailabilityEvent.Updated
        assertThat(unknown.announcedAtMillis).isNull()
        val malformed = updated("""{"userId":"$awa","state":${state()},"announcement":"oui"}""") as CallAvailabilityEvent.Updated
        assertThat(malformed.announcedAtMillis).isNull()
        val absent = updated("""{"userId":"$awa","state":${state()}}""") as CallAvailabilityEvent.Updated
        assertThat(absent.announcedAtMillis).isNull()
    }

    @Test
    fun `un etat illisible retire l'etat tenu de la personne nommee`() {
        val removed = CallAvailabilityEvent.Cleared(awa, reason = null)
        assertThat(updated("""{"userId":"$awa","state":{"userId":"$awa","since":"tout a l'heure","until":"$until"}}""")).isEqualTo(removed)
        assertThat(updated("""{"userId":"$awa","state":"dispo"}""")).isEqualTo(removed)
        assertThat(updated("""{"userId":"$awa","state":${state("64b7f0c2a1b2c3d4e5f60719")}}""")).isEqualTo(removed)
        assertThat(updated("""{"state":${state()}}""")).isNull()
    }

    @Test
    fun `cleared retire l'etat et tolere une raison inconnue`() {
        assertThat(cleared("""{"userId":"$awa","reason":"ended"}"""))
            .isEqualTo(CallAvailabilityEvent.Cleared(awa, CallAvailabilityClearedReason.ENDED))
        assertThat(cleared("""{"userId":"$awa","reason":"withdrawn"}"""))
            .isEqualTo(CallAvailabilityEvent.Cleared(awa, CallAvailabilityClearedReason.WITHDRAWN))
        assertThat(cleared("""{"userId":"$awa","reason":"expired"}""")).isEqualTo(CallAvailabilityEvent.Cleared(awa, reason = null))
        assertThat(cleared("""{"reason":"ended"}""")).isNull()
    }

    @Test
    fun `le rattrapage ecarte un element illisible sans perdre les autres`() {
        val wire = json.decodeFromString(
            CallAvailabilitySnapshotWire.serializer(),
            """{"items":[${state()},{"userId":"x","since":"nope"},"bruit"]}""",
        )
        assertThat(wire.served(json)).containsExactly(CallAvailabilityState(awa, millis(since), millis(until)))
    }

    @Test
    fun `la pose ne porte que la duree fermee et le fuseau`() {
        val body = json.encodeToString(CallAvailabilitySetBody.serializer(), CallAvailabilitySetBody.of(CallAvailabilityDuration.EVENING, "Europe/Paris"))
        assertThat(body).isEqualTo("""{"until":"evening","timezone":"Europe/Paris"}""")
        val hour = json.encodeToString(CallAvailabilitySetBody.serializer(), CallAvailabilitySetBody.of(CallAvailabilityDuration.HOUR, "Africa/Douala"))
        assertThat(hour).isEqualTo("""{"until":"hour","timezone":"Africa/Douala"}""")
        assertThat(CallAvailabilityDuration.entries.map { it.wire }).containsExactly("hour", "evening").inOrder()
    }

    @Test
    fun `l'accuse de pose et mon etat relu donnent mon propre statut`() {
        val ack = json.decodeFromString(
            CallAvailabilitySetAckWire.serializer(),
            """{"recorded":false,"since":"$since","availableUntil":"$until","servedCount":4}""",
        )
        assertThat(ack.own()).isEqualTo(OwnCallAvailability(millis(since), millis(until)))
        assertThat(ack.recorded).isFalse()
        val mine = json.decodeFromString(CallAvailabilityMineWire.serializer(), """{"available":true,"since":"$since","availableUntil":"$until"}""")
        assertThat(mine.own()).isEqualTo(OwnCallAvailability(millis(since), millis(until)))
        val off = json.decodeFromString(CallAvailabilityMineWire.serializer(), """{"available":false,"since":null,"availableUntil":null}""")
        assertThat(off.own()).isNull()
        val incoherent = json.decodeFromString(CallAvailabilityMineWire.serializer(), """{"available":false,"since":"$since","availableUntil":"$until"}""")
        assertThat(incoherent.own()).isNull()
    }

    @Test
    fun `le reglage par personne est servi par defaut et son corps ne porte que shared`() {
        assertThat(json.decodeFromString(CallAvailabilityPersonSettingsWire.serializer(), """{"userId":"$awa","shared":false}""").shared).isFalse()
        assertThat(json.decodeFromString(CallAvailabilityPersonSettingsWire.serializer(), """{"userId":"$awa"}""").shared).isTrue()
        assertThat(json.encodeToString(CallAvailabilityPersonSettingsBody.serializer(), CallAvailabilityPersonSettingsBody(shared = true)))
            .isEqualTo("""{"shared":true}""")
    }

    @Test
    fun `un refus occupe garde l'interrupteur, un autre echec le ramene`() {
        assertThat(CallAvailabilityRefusal.of("CALL_AVAILABILITY_BUSY")).isEqualTo(CallAvailabilityRefusal.BUSY)
        assertThat(CallAvailabilityRefusal.of("AUTRE")).isNull()
        assertThat(CallAvailabilityShareOutcome.of(succeeded = true, refusal = null)).isEqualTo(CallAvailabilityShareOutcome.SAVED)
        assertThat(CallAvailabilityShareOutcome.of(succeeded = false, refusal = CallAvailabilityRefusal.BUSY).keepsSwitch).isTrue()
        assertThat(CallAvailabilityShareOutcome.of(succeeded = false, refusal = null).keepsSwitch).isFalse()
    }

    @Test
    fun `le push nomme la personne, la fin seulement la retire`() {
        val posed = mapOf("type" to "call_availability", "userId" to " $awa ")
        val ended = mapOf("type" to "call_availability_ended", "userId" to awa)
        assertThat(CallAvailabilityContract.availableUserId(posed)).isEqualTo(awa)
        assertThat(CallAvailabilityContract.endedUserId(posed)).isNull()
        assertThat(CallAvailabilityContract.endedUserId(ended)).isEqualTo(awa)
        assertThat(CallAvailabilityContract.availableUserId(mapOf("type" to "call_availability"))).isNull()
        assertThat(CallAvailabilityContract.PUSH_TYPES).containsExactly("call_availability", "call_availability_ended")
        assertThat(CallAvailabilityContract.availableUserId(PushPayload(type = "call_availability", userId = awa))).isEqualTo(awa)
        assertThat(CallAvailabilityContract.availableUserId(PushPayload(type = "circle_signal", userId = awa))).isNull()
    }

    @Test
    fun `le toucher ouvre la fiche faute de direct, la fin n'ouvre rien`() {
        assertThat(PushTapDestination.resolve(PushPayload(type = "call_availability", userId = awa))).isEqualTo(PushTapDestination.Profile(awa))
        assertThat(PushTapDestination.resolve(PushPayload(type = "call_availability"))).isEqualTo(PushTapDestination.Notifications)
        assertThat(PushTapDestination.resolve(PushPayload(type = "call_availability_ended", userId = awa))).isEqualTo(PushTapDestination.None)
    }

    @Test
    fun `la pose et la fin d'une meme personne partagent une banniere, une autre personne a la sienne`() {
        val posed = CallAvailabilityContract.bannerKey(PushPayload(type = "call_availability", userId = awa))
        val ended = CallAvailabilityContract.bannerKey(PushPayload(type = "call_availability_ended", userId = " $awa "))
        assertThat(posed).isNotNull()
        assertThat(ended).isEqualTo(posed)
        assertThat(CallAvailabilityContract.bannerKey(PushPayload(type = "call_availability", userId = "autre"))).isNotEqualTo(posed)
        assertThat(CallAvailabilityContract.bannerKey(PushPayload(type = "call_availability"))).isNull()
        assertThat(CallAvailabilityContract.bannerKey(PushPayload(type = "circle_signal", userId = awa))).isNull()
        assertThat(CallAvailabilityContract.bannerKeyOf(awa)).isEqualTo(posed)
    }
}
