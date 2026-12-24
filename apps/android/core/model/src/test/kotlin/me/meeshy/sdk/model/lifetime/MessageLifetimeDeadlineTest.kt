package me.meeshy.sdk.model.lifetime

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageSender
import org.junit.Test

/** L'échéance commune comptée sur l'appareil, hors ligne compris (#26334). */
class MessageLifetimeDeadlineTest {

    private fun at(iso: String): Long = Instant.parse(iso).toEpochMilli()

    private fun message(
        seconds: Int? = 3_600,
        endsAt: String? = null,
        expiresAt: String? = null,
        deliveredToAllAt: String? = null,
        senderId: String? = "awa",
    ) = ApiMessage(
        id = "m1",
        conversationId = "c1",
        senderId = senderId,
        createdAt = "2026-12-24T10:00:00Z",
        lifetimeSeconds = seconds,
        lifetimeEndsAt = endsAt,
        expiresAt = expiresAt,
        deliveredToAllAt = deliveredToAllAt,
    )

    private fun line(updatedAt: String, endsAt: String? = null) = message(endsAt = endsAt).copy(
        messageType = "system",
        messageSource = "system",
        updatedAt = updatedAt,
        metadata = Json.parseToJsonElement("""{"kind":"conversation-trace"}""").jsonObject,
    )

    @Test
    fun `un message sans duree de vie ne part que de sa flamme`() {
        assertThat(MessageLifetimeDeadline.leavesAt(message(seconds = null))).isNull()
        assertThat(MessageLifetimeDeadline.leavesAt(message(seconds = null, expiresAt = "2026-12-24T10:05:00Z"))).isEqualTo(at("2026-12-24T10:05:00Z"))
        assertThat(MessageLifetimeDeadline.leavesAt(message(seconds = null), counted = at("2026-12-24T10:05:00Z"))).isNull()
        assertThat(MessageLifetimeDeadline.countedFrom(message(seconds = null), "moi", at("2026-12-24T10:00:00Z"))).isNull()
    }

    @Test
    fun `l echeance servie fait foi, meme contre un decompte de l appareil`() {
        val served = message(endsAt = "2026-12-24T11:00:00Z")
        assertThat(MessageLifetimeDeadline.leavesAt(served)).isEqualTo(at("2026-12-24T11:00:00Z"))
        assertThat(MessageLifetimeDeadline.leavesAt(served, counted = at("2026-12-24T10:30:00Z"))).isEqualTo(at("2026-12-24T11:00:00Z"))
    }

    @Test
    fun `entre une flamme et une duree de vie, la premiere echue gagne`() {
        val both = message(endsAt = "2026-12-24T11:00:00Z", expiresAt = "2026-12-24T10:05:00Z")
        assertThat(MessageLifetimeDeadline.leavesAt(both)).isEqualTo(at("2026-12-24T10:05:00Z"))
        assertThat(MessageLifetimeDeadline.leavesAt(both.copy(expiresAt = "2026-12-24T12:00:00Z"))).isEqualTo(at("2026-12-24T11:00:00Z"))
    }

    @Test
    fun `sans echeance servie, un message recu se compte de sa reception ici`() {
        val counted = MessageLifetimeDeadline.countedFrom(message(), readerId = "moi", receivedAtMillis = at("2026-12-24T10:10:00Z"))
        assertThat(counted).isEqualTo(at("2026-12-24T11:10:00Z"))
        assertThat(MessageLifetimeDeadline.leavesAt(message(), counted)).isEqualTo(at("2026-12-24T11:10:00Z"))
    }

    @Test
    fun `le mien attend que l autre le recoive`() {
        val mine = message(senderId = "moi")
        assertThat(MessageLifetimeDeadline.countedFrom(mine, "moi", at("2026-12-24T10:10:00Z"))).isNull()
        assertThat(MessageLifetimeDeadline.leavesAt(mine)).isNull()
        assertThat(MessageLifetimeDeadline.leavesAt(mine.copy(deliveredToAllAt = "2026-12-24T10:20:00Z"))).isEqualTo(at("2026-12-24T11:20:00Z"))
        val byParticipant = message(senderId = "p-9").copy(sender = ApiMessageSender(id = "p-9", userId = "moi"))
        assertThat(MessageLifetimeDeadline.countedFrom(byParticipant, "moi", at("2026-12-24T10:10:00Z"))).isNull()
    }

    @Test
    fun `sans savoir qui lit, l appareil ne compte rien`() {
        assertThat(MessageLifetimeDeadline.countedFrom(message(), readerId = null, receivedAtMillis = at("2026-12-24T10:10:00Z"))).isNull()
        assertThat(MessageLifetimeDeadline.countedFrom(message(), readerId = "", receivedAtMillis = at("2026-12-24T10:10:00Z"))).isNull()
    }

    @Test
    fun `une relecture garde le decompte commence, une echeance servie le remplace`() {
        assertThat(MessageLifetimeDeadline.keepsCount(held = message(), next = message())).isTrue()
        assertThat(MessageLifetimeDeadline.keepsCount(held = message(seconds = null), next = message())).isFalse()
        assertThat(MessageLifetimeDeadline.keepsCount(held = message(seconds = 7_200), next = message())).isFalse()
    }

    @Test
    fun `une ligne reecrite par la passerelle repart de zero`() {
        val held = line("2026-12-24T10:00:00Z")
        assertThat(MessageLifetimeDeadline.keepsCount(held, line("2026-12-24T10:00:00Z"))).isTrue()
        assertThat(MessageLifetimeDeadline.keepsCount(held, line("2026-12-24T10:50:00Z"))).isFalse()
        assertThat(MessageLifetimeDeadline.keepsCount(line("2026-12-24T10:00:00Z", endsAt = "2026-12-24T11:00:00Z"), line("2026-12-24T10:50:00Z"))).isFalse()
    }

    @Test
    fun `un message part de sa duree de vie, ou de sa flamme`() {
        val now = at("2026-12-24T11:00:00Z")
        assertThat(MessageLifetimeDeadline.hasEnded(message(endsAt = "2026-12-24T11:00:00Z"), leftAtMillis = now, nowMillis = now)).isTrue()
        assertThat(MessageLifetimeDeadline.hasEnded(message(endsAt = "2026-12-24T11:00:01Z"), leftAtMillis = at("2026-12-24T11:00:01Z"), nowMillis = now)).isFalse()
        val counted = at("2026-12-24T10:59:00Z")
        assertThat(MessageLifetimeDeadline.hasEnded(message(), leftAtMillis = counted, nowMillis = now)).isTrue()
        val flameFirst = message(endsAt = "2026-12-24T11:30:00Z", expiresAt = "2026-12-24T10:05:00Z")
        assertThat(MessageLifetimeDeadline.hasEnded(flameFirst, leftAtMillis = at("2026-12-24T10:05:00Z"), nowMillis = now)).isFalse()
        assertThat(MessageLifetimeDeadline.hasEnded(message(seconds = null, expiresAt = "2026-12-24T10:05:00Z"), leftAtMillis = at("2026-12-24T10:05:00Z"), nowMillis = now)).isFalse()
    }

    @Test
    fun `une expiration annoncee est celle de la duree de vie, sauf quand la flamme est deja echue`() {
        val now = at("2026-12-24T11:00:00Z")
        assertThat(MessageLifetimeDeadline.endsWhenAnnounced(message(), now)).isTrue()
        assertThat(MessageLifetimeDeadline.endsWhenAnnounced(message(expiresAt = "2026-12-24T12:00:00Z"), now)).isTrue()
        assertThat(MessageLifetimeDeadline.endsWhenAnnounced(message(expiresAt = "2026-12-24T11:00:00Z"), now)).isFalse()
        assertThat(MessageLifetimeDeadline.endsWhenAnnounced(message(seconds = null), now)).isFalse()
    }
}
