package me.meeshy.sdk.model.unwell

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.serialization.json.Json
import org.junit.Test

/**
 * Le décodeur de « je ne me sens pas bien » (#18749, SAN-02), nourri des charges telles que la passerelle les émet
 * (`unwellRelay.ts` → `unwell:declared` / `unwell:cleared`, `GET /relations/unwell`, `/me/health/unwell`) et traversant
 * la VRAIE couche de désérialisation, avec la configuration `Json` du client réseau.
 */
class UnwellContractTest {
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
        coerceInputValues = true
        encodeDefaults = false
    }

    private val awa = "64b7f0c2a1b2c3d4e5f60718"
    private val since = "2026-11-30T14:10:00.000Z"
    private val expires = "2026-12-01T02:10:00.000Z"
    private val millis = { iso: String -> Instant.parse(iso).toEpochMilli() }

    private fun declared(raw: String) = json.decodeFromString(UnwellDeclaredWire.serializer(), raw).served()

    private fun cleared(raw: String) = json.decodeFromString(UnwellClearedWire.serializer(), raw).served()

    @Test
    fun `unwell declared se lit avec son etat et son annonce`() {
        val event = declared(
            """{"userId":"$awa","state":{"userId":"$awa","since":"$since","expiresAt":"$expires"},"announcement":{"kind":"declared","at":"$since"}}""",
        ) as UnwellEvent.Declared
        assertThat(event.state).isEqualTo(UnwellState(awa, millis(since), millis(expires)))
        assertThat(event.announcedAtMillis).isEqualTo(millis(since))
    }

    @Test
    fun `une annonce inconnue est ignoree, jamais l'evenement`() {
        val event = declared(
            """{"userId":"$awa","state":{"userId":"$awa","since":"$since","expiresAt":"$expires"},"announcement":{"kind":"panic","at":"$since"}}""",
        ) as UnwellEvent.Declared
        assertThat(event.state.userId).isEqualTo(awa)
        assertThat(event.announcedAtMillis).isNull()
        val noAnnouncement = declared("""{"userId":"$awa","state":{"userId":"$awa","since":"$since","expiresAt":"$expires"},"announcement":"oui"}""")
        assertThat((noAnnouncement as UnwellEvent.Declared).announcedAtMillis).isNull()
    }

    @Test
    fun `un etat illisible retire l'etat tenu de la personne nommee`() {
        assertThat(declared("""{"userId":"$awa","state":{"userId":"$awa","since":"hier","expiresAt":"$expires"}}"""))
            .isEqualTo(UnwellEvent.Cleared(awa, reason = null))
        assertThat(declared("""{"userId":"$awa","state":"malade"}""")).isEqualTo(UnwellEvent.Cleared(awa, reason = null))
        assertThat(declared("""{"userId":"$awa","state":{"userId":"autre","since":"$since","expiresAt":"$expires"}}"""))
            .isEqualTo(UnwellEvent.Cleared(awa, reason = null))
    }

    @Test
    fun `sans personne nommee, rien ne se lit`() {
        assertThat(declared("""{"state":{"userId":"$awa","since":"$since","expiresAt":"$expires"}}""")).isNull()
        assertThat(declared("""{"userId":"  ","state":{}}""")).isNull()
        assertThat(cleared("""{"reason":"better"}""")).isNull()
    }

    @Test
    fun `unwell cleared se lit, une raison inconnue est ignoree, jamais l'evenement`() {
        assertThat(cleared("""{"userId":"$awa","reason":"better"}""")).isEqualTo(UnwellEvent.Cleared(awa, UnwellClearedReason.BETTER))
        assertThat(cleared("""{"userId":"$awa","reason":"withdrawn"}""")).isEqualTo(UnwellEvent.Cleared(awa, UnwellClearedReason.WITHDRAWN))
        assertThat(cleared("""{"userId":"$awa","reason":"healed"}""")).isEqualTo(UnwellEvent.Cleared(awa, reason = null))
        assertThat(cleared("""{"userId":"$awa"}""")).isEqualTo(UnwellEvent.Cleared(awa, reason = null))
    }

    @Test
    fun `le rattrapage ecarte un element illisible sans perdre les autres`() {
        val items = json.decodeFromString(
            UnwellSnapshotWire.serializer(),
            """{"items":[{"userId":"$awa","since":"$since","expiresAt":"$expires"},{"userId":"x","since":"jamais"},"bruit"]}""",
        ).served(json)
        assertThat(items).containsExactly(UnwellState(awa, millis(since), millis(expires)))
    }

    @Test
    fun `un etat n'est plus vivant a son expiration, meme sans cleared`() {
        val state = UnwellState(awa, millis(since), millis(expires))
        assertThat(state.isLive(millis(expires) - 1)).isTrue()
        assertThat(state.isLive(millis(expires))).isFalse()
    }

    @Test
    fun `l'accord global se lit et ne vaut que sur la version courante`() {
        val current = json.decodeFromString(
            UnwellConsentWire.serializer(),
            """{"consentedAt":"$since","consentVersion":"2026-11-30","currentVersion":"2026-11-30"}""",
        ).served()
        assertThat(current.isCurrent).isTrue()
        val stale = UnwellConsent(since, "2026-01-01", "2026-11-30")
        assertThat(stale.isCurrent).isFalse()
        assertThat(UnwellConsent(null, null, "2026-11-30").isCurrent).isFalse()
    }

    @Test
    fun `les corps sont stricts, l'etat ferme part meme s'il est le seul possible`() {
        assertThat(json.encodeToString(UnwellDeclareBody.serializer(), UnwellDeclareBody.unwell()))
            .isEqualTo("""{"state":"unwell"}""")
        assertThat(json.encodeToString(UnwellConsentGrantBody.serializer(), UnwellConsentGrantBody.of("2026-11-30")))
            .isEqualTo("""{"consented":true,"version":"2026-11-30"}""")
        assertThat(json.encodeToString(UnwellConsentWithdrawBody.serializer(), UnwellConsentWithdrawBody.of()))
            .isEqualTo("""{"consented":false}""")
        assertThat(json.encodeToString(UnwellPersonSettingsBody.serializer(), UnwellPersonSettingsBody(shared = false)))
            .isEqualTo("""{"shared":false}""")
    }

    @Test
    fun `l'accuse d'une declaration donne mon etat, et recorded faux veut dire deja declare`() {
        val ack = json.decodeFromString(
            UnwellDeclareAckWire.serializer(),
            """{"recorded":false,"since":"$since","expiresAt":"$expires","servedCount":3}""",
        )
        assertThat(ack.recorded).isFalse()
        assertThat(ack.servedCount).isEqualTo(3)
        assertThat(ack.own()).isEqualTo(OwnUnwell(millis(since), millis(expires)))
        assertThat(UnwellDeclareAckWire(recorded = true, since = "hier", expiresAt = expires).own()).isNull()
    }

    @Test
    fun `le reglage par personne se lit, un champ inconnu est ignore`() {
        val settings = json.decodeFromString(
            UnwellPersonSettingsWire.serializer(),
            """{"userId":"$awa","shared":true,"lockedByLevel":false,"bientot":1}""",
        )
        assertThat(settings.shared).isTrue()
        assertThat(json.decodeFromString(UnwellPersonSettingsWire.serializer(), "{}").shared).isFalse()
    }

    @Test
    fun `les refus nommes par la passerelle`() {
        assertThat(UnwellRefusal.of("UNWELL_CONSENT_REQUIRED")).isEqualTo(UnwellRefusal.CONSENT_REQUIRED)
        assertThat(UnwellRefusal.of("UNWELL_CONSENT_MINOR")).isEqualTo(UnwellRefusal.MINOR)
        assertThat(UnwellRefusal.of("UNWELL_CONSENT_VERSION_STALE")).isEqualTo(UnwellRefusal.VERSION_STALE)
        assertThat(UnwellRefusal.of("UNWELL_BUSY")).isEqualTo(UnwellRefusal.BUSY)
        assertThat(UnwellRefusal.of("AUTRE")).isNull()
    }

    @Test
    fun `le push neutre nomme la personne a ouvrir, la levee celle a effacer`() {
        val signal = mapOf("type" to "circle_signal", "userId" to awa)
        val lifted = mapOf("type" to "circle_signal_cleared", "userId" to " $awa ")
        assertThat(UnwellContract.signalUserId(signal)).isEqualTo(awa)
        assertThat(UnwellContract.signalUserId(lifted)).isNull()
        assertThat(UnwellContract.clearedUserId(lifted)).isEqualTo(awa)
        assertThat(UnwellContract.clearedUserId(signal)).isNull()
        assertThat(UnwellContract.clearedUserId(mapOf("type" to "circle_signal_cleared"))).isNull()
        assertThat(UnwellContract.PUSH_TYPES).containsExactly("circle_signal", "circle_signal_cleared")
    }

    @Test
    fun `une exclusion du malaise occupee est deja ecrite, elle se retente sans revenir en arriere`() {
        assertThat(UnwellShareOutcome.of(succeeded = true, refusal = null)).isEqualTo(UnwellShareOutcome.SAVED)
        assertThat(UnwellShareOutcome.of(false, UnwellRefusal.BUSY)).isEqualTo(UnwellShareOutcome.BUSY)
        assertThat(UnwellShareOutcome.BUSY.keepsSwitch).isTrue()
        assertThat(UnwellShareOutcome.of(false, null)).isEqualTo(UnwellShareOutcome.FAILED)
        assertThat(UnwellShareOutcome.FAILED.keepsSwitch).isFalse()
    }
}
