package me.meeshy.sdk.model.battery

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import org.junit.Test

/** « Tu as la charge ? » : les charges de la passerelle (`batteryAsk.ts`) lues par le client, tolérantes. */
class BatteryAskContractTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val askId = "0123456789abcdef0123456789abcdef"
    private val alice = "64b7f0c2a1b2c3d4e5f60718"

    @Test
    fun `battery asked se lit depuis la charge reelle, niveau du demandeur compris`() {
        val raw = """{"askId":"$askId","askedAt":"2026-12-06T10:00:00.000Z",
            "asker":{"id":"$alice","username":"alice","displayName":"Alice","avatar":"https://cdn/a.jpg"},
            "askerBattery":{"level":64,"charging":true,"measuredAt":"2026-12-06T09:59:58.000Z"},"futur":1}"""

        val ask = json.decodeFromString(BatteryAskedWire.serializer(), raw).served()!!

        assertThat(ask.askId).isEqualTo(askId)
        assertThat(ask.asker.name).isEqualTo("Alice")
        assertThat(ask.asker.avatar).isEqualTo("https://cdn/a.jpg")
        assertThat(ask.askerBattery).isEqualTo(BatteryAskLevel(64, true, 1_796_551_198_000L))
    }

    @Test
    fun `un demandeur sans niveau joint reste une demande, sans glyphe`() {
        val raw = """{"askId":"$askId","askedAt":"2026-12-06T10:00:00.000Z","asker":{"id":"$alice","username":"alice","displayName":null,"avatar":null},"askerBattery":null}"""

        val ask = json.decodeFromString(BatteryAskedWire.serializer(), raw).served()!!

        assertThat(ask.askerBattery).isNull()
        assertThat(ask.asker.name).isEqualTo("alice")
    }

    @Test
    fun `une demande sans identifiant valide ou sans demandeur est ecartee`() {
        assertThat(json.decodeFromString(BatteryAskedWire.serializer(), """{"askId":"court","asker":{"id":"$alice","username":"a"}}""").served()).isNull()
        assertThat(json.decodeFromString(BatteryAskedWire.serializer(), """{"askId":"$askId"}""").served()).isNull()
    }

    @Test
    fun `battery ask answered porte la reponse et le niveau, et se pose en etat sur l'avatar`() {
        val raw = """{"askId":"$askId","userId":"$alice","answer":"no","battery":{"level":64,"charging":false,"measuredAt":"2026-12-06T10:00:00.000Z"},"answeredAt":"2026-12-06T10:00:05.000Z"}"""

        val answered = json.decodeFromString(BatteryAskAnsweredWire.serializer(), raw).served()!!
        val state = answered.asState()

        assertThat(answered.answer).isEqualTo(BatteryAskAnswer.NO)
        assertThat(state.userId).isEqualTo(alice)
        assertThat(state.level).isEqualTo(64)
        assertThat(BatteryPresentation.tone(state)).isEqualTo(BatteryTone.OK)
    }

    @Test
    fun `une reponse en charge ou critique garde sa teinte`() {
        fun answered(level: Int, charging: Boolean) =
            BatteryAskAnswered(askId, alice, BatteryAskAnswer.YES, BatteryAskLevel(level, charging, null), 5L)

        assertThat(BatteryPresentation.tone(answered(40, charging = true).asState())).isEqualTo(BatteryTone.CHARGING)
        assertThat(BatteryPresentation.tone(answered(3, charging = false).asState())).isEqualTo(BatteryTone.CRITICAL)
        assertThat(BatteryPresentation.tone(answered(20, charging = false).asState())).isEqualTo(BatteryTone.LOW)
        assertThat(answered(20, charging = false).asState().measuredAtMillis).isEqualTo(5L)
    }

    @Test
    fun `une reponse inconnue ou sans niveau est ecartee`() {
        val maybe = """{"askId":"$askId","userId":"$alice","answer":"maybe","battery":{"level":4,"charging":false},"answeredAt":"2026-12-06T10:00:05.000Z"}"""
        val noLevel = """{"askId":"$askId","userId":"$alice","answer":"yes","battery":{"level":140},"answeredAt":"2026-12-06T10:00:05.000Z"}"""

        assertThat(json.decodeFromString(BatteryAskAnsweredWire.serializer(), maybe).served()).isNull()
        assertThat(json.decodeFromString(BatteryAskAnsweredWire.serializer(), noLevel).served()).isNull()
    }

    @Test
    fun `les corps montants ont la forme stricte du contrat`() {
        val report = BatteryReportBodies.of(BatteryReading(64, charging = true, lowPower = false), nowMillis = 0L)
        val wire = Json { explicitNulls = false }

        val ask = wire.parseToJsonElement(wire.encodeToString(BatteryAskPayload.serializer(), BatteryAskPayload(alice, report))).jsonObject
        val answer = wire.parseToJsonElement(
            wire.encodeToString(BatteryAskAnswerPayload.serializer(), BatteryAskAnswerPayload(askId, BatteryAskAnswer.YES.wire, report)),
        ).jsonObject

        assertThat(ask.keys).containsExactly("userId", "own")
        assertThat(ask["own"]!!.jsonObject.keys).containsExactly("level", "charging", "lowPower", "measuredAt")
        assertThat(answer.keys).containsExactly("askId", "answer", "report")
        assertThat(report.measuredAt).isEqualTo("1970-01-01T00:00:00Z")
    }

    @Test
    fun `la notification device_battery_ask ouvre la demande depuis ses donnees FCM`() {
        val data = mapOf(
            "type" to "device_battery_ask", "askId" to askId, "userId" to alice, "askerLevel" to "12", "askerCharging" to "false",
            "senderUsername" to "alice", "senderDisplayName" to "Alice", "senderAvatar" to "",
        )

        val ask = BatteryAskPush.from(data)!!

        assertThat(ask.asker.id).isEqualTo(alice)
        assertThat(ask.asker.name).isEqualTo("Alice")
        assertThat(ask.asker.avatar).isNull()
        assertThat(ask.askerBattery).isEqualTo(BatteryAskLevel(12, false, null))
        assertThat(BatteryAskPush.from(data - "askId")).isNull()
        assertThat(BatteryAskPush.from(data + ("type" to "device_battery"))).isNull()
        assertThat(BatteryAskPush.from(data - "askerLevel")!!.askerBattery).isNull()
    }

    @Test
    fun `la boite ne montre qu'une demande, et une demande close ne revient jamais`() {
        val ask = BatteryAsk(askId, askedAtMillis = 1_000L, asker = BatteryAsker(alice, "alice", null, null), askerBattery = null)

        val shown = BatteryAskInbox().offer(ask, nowMillis = 2_000L)
        val closed = shown.close(askId.uppercase())

        assertThat(shown.pending).isEqualTo(ask)
        assertThat(closed.pending).isNull()
        assertThat(closed.offer(ask, nowMillis = 2_000L).pending).isNull()
    }

    @Test
    fun `une demande perimee ne s'ouvre pas, une demande sans date s'ouvre`() {
        val old = BatteryAsk(askId, askedAtMillis = 0L, asker = BatteryAsker(alice, "alice", null, null), askerBattery = null)

        assertThat(BatteryAskInbox().offer(old, nowMillis = 15 * 60 * 1_000L + 1).pending).isNull()
        assertThat(BatteryAskInbox().offer(old.copy(askedAtMillis = null), nowMillis = Long.MAX_VALUE).pending).isNotNull()
    }

    @Test
    fun `les refus se lisent par leur code`() {
        assertThat(BatteryAskOutcome.ofRefusal("BATTERY_PULL_TOO_SOON")).isEqualTo(BatteryAskOutcome.TOO_SOON)
        assertThat(BatteryAskOutcome.ofRefusal("BATTERY_PULL_FORBIDDEN")).isEqualTo(BatteryAskOutcome.FORBIDDEN)
        assertThat(BatteryAskOutcome.ofRefusal(null)).isEqualTo(BatteryAskOutcome.UNAVAILABLE)
        assertThat(BatteryAskAnswerOutcome.ofRefusal(BatteryAskContract.ASK_GONE)).isEqualTo(BatteryAskAnswerOutcome.DONE)
        assertThat(BatteryAskAnswerOutcome.ofRefusal("BATTERY_INVALID")).isEqualTo(BatteryAskAnswerOutcome.FAILED)
    }
}

class BatteryAvatarGlyphTest {
    private fun state(level: Int, charging: Boolean = false, phase: BatteryPhase = BatteryPhase.LOW) =
        BatteryState("u", phase, level, charging, lowPower = false, estimatedMinutes = null, measuredAtMillis = 0L, deviceLabel = null)

    @Test
    fun `le chiffre s'ecrit dans l'icone, sans pourcent`() {
        val glyph = BatteryAvatarGlyph.of(state(64), avatarDp = 52f)

        assertThat(glyph.number).isEqualTo("64")
        assertThat(glyph.fill).isWithin(0.001f).of(0.64f)
        assertThat(glyph.bolt).isFalse()
    }

    @Test
    fun `en charge l'eclair se dessine sous le chiffre`() {
        val glyph = BatteryAvatarGlyph.of(state(12, charging = true, phase = BatteryPhase.CHARGING), avatarDp = 52f)

        assertThat(glyph.bolt).isTrue()
        assertThat(glyph.number).isEqualTo("12")
        assertThat(glyph.tone).isEqualTo(BatteryTone.CHARGING)
    }

    @Test
    fun `sous la largeur lisible de la loi l'icone garde son remplissage sans chiffre`() {
        val glyph = BatteryAvatarGlyph.of(state(64), avatarDp = 44f)

        assertThat(glyph.number).isNull()
        assertThat(glyph.fill).isGreaterThan(0f)
    }

    @Test
    fun `le niveau joint a une demande se dessine pareil, et la pile suit l'empreinte par la loi`() {
        assertThat(BatteryAvatarGlyph.of(BatteryAskLevel(100, false, null), avatarDp = 72f).number).isEqualTo("100")
        assertThat(BatteryAvatarGlyph.of(BatteryAskLevel(100, false, null), avatarDp = 44f).number).isNull()
        assertThat(checkNotNull(AvatarBadgeLayout(96f).battery).width).isEqualTo(34f)
        assertThat(AvatarBadgeLayout(20f).battery).isNull()
    }
}
