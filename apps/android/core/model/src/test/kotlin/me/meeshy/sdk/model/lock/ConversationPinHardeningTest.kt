package me.meeshy.sdk.model.lock

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.security.MessageDigest

/** Le code PIN d'un chat, tel que le coffre le garde, et ce que coûtent ses échecs (#15076, miroir `ConversationPinHardeningTests` d'iOS). */
class ConversationPinHardeningTest {

    private val start = 1_800_000_000_000L

    /** Le SHA-256 nu des versions antérieures, recalculé sans le code testé. */
    private fun legacy(pin: String): String =
        MessageDigest.getInstance("SHA-256").digest(pin.toByteArray()).joinToString("") { "%02x".format(it) }

    /** RFC 7914 § 11 : PBKDF2-HMAC-SHA256, P = « passwd », S = « salt », c = 1. */
    @Test
    fun `the derivation is the published one`() {
        val digest = PinDerivation.derive("passwd", "salt".toByteArray(), iterations = 1)

        assertThat(digest.joinToString("") { "%02x".format(it) })
            .isEqualTo("55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc")
    }

    @Test
    fun `the same code twice is never kept twice under the same value`() {
        val first = ConversationPinCredential.derive("1234", iterations = 1_000)
        val second = ConversationPinCredential.derive("1234", iterations = 1_000)

        assertThat(first.encoded).isNotEqualTo(second.encoded)
        assertThat(first.matches("1234")).isTrue()
        assertThat(second.matches("1234")).isTrue()
    }

    @Test
    fun `what is kept carries neither the code nor its bare hash`() {
        val credential = ConversationPinCredential.derive("1234", iterations = 1_000)

        assertThat(credential.encoded).startsWith("pbkdf2-sha256$1000$")
        assertThat(credential.encoded).doesNotContain(legacy("1234"))
        assertThat(credential.toString()).isEqualTo("ConversationPinCredential")
    }

    @Test
    fun `read back, it accepts its code and refuses another`() {
        val kept = ConversationPinCredential.derive("987654", iterations = 1_000).encoded

        val read = checkNotNull(ConversationPinCredential.decode(kept))

        assertThat(read.matches("987654")).isTrue()
        assertThat(read.matches("987655")).isFalse()
        assertThat(read.needsUpgrade(1_000)).isFalse()
        assertThat(read.needsUpgrade(2_000)).isTrue()
    }

    @Test
    fun `a code set by an older version still opens, and asks to be kept better`() {
        val old = checkNotNull(ConversationPinCredential.decode(legacy("4321")))

        assertThat(old.matches("4321")).isTrue()
        assertThat(old.matches("4322")).isFalse()
        assertThat(old.needsUpgrade(1)).isTrue()
        assertThat(old.encoded).isEqualTo(legacy("4321"))
    }

    @Test
    fun `what cannot be read is no code`() {
        listOf("", "1234", "pbkdf2-sha256$0\$c2FsdA==\$AAAA", "pbkdf2-sha256$99999999999\$c2FsdA==\$AAAA", "z".repeat(64), "pbkdf2-sha256$1\$§\$AAAA")
            .forEach { assertThat(ConversationPinCredential.decode(it)).isNull() }
    }

    @Test
    fun `a new code costs as many rounds as on iPhone`() {
        assertThat(ConversationPinCredential.ITERATIONS).isEqualTo(100_000)
    }

    @Test
    fun `the first four failures cost nothing, then the wait doubles up to one hour`() {
        assertThat((0..4).map(ConversationPinThrottle::delayAfter)).containsExactly(0L, 0L, 0L, 0L, 0L)
        assertThat((5..13).map { ConversationPinThrottle.delayAfter(it) / 1_000 })
            .containsExactly(30L, 60L, 120L, 240L, 480L, 960L, 1_920L, 3_600L, 3_600L).inOrder()
        assertThat(ConversationPinThrottle.delayAfter(Int.MAX_VALUE)).isEqualTo(3_600_000)
    }

    @Test
    fun `the wait shrinks as time passes`() {
        val waiting = ConversationPinThrottle(failures = 5, lastFailureAt = start)

        assertThat(waiting.retryDelay(start + 10_000)).isEqualTo(20_000)
        assertThat(waiting.retryDelay(start + 31_000)).isEqualTo(0)
    }

    @Test
    fun `moving the clock back does not shorten the wait`() {
        val waiting = ConversationPinThrottle(failures = 6, lastFailureAt = start)
        val earlier = start - 3_600_000

        assertThat(waiting.retryDelay(earlier)).isEqualTo(60_000)
        assertThat(waiting.anchored(earlier).lastFailureAt).isEqualTo(earlier)
        assertThat(waiting.anchored(start + 1)).isEqualTo(waiting)
    }

    @Test
    fun `the count survives being written and read`() {
        val failed = ConversationPinThrottle().recordingFailure(start).recordingFailure(start + 5)

        assertThat(ConversationPinThrottle.decode(failed.encoded)).isEqualTo(ConversationPinThrottle(2, start + 5))
        listOf("", "x", "3", "-1:5", "2:abc").forEach {
            assertThat(ConversationPinThrottle.decode(it)).isEqualTo(ConversationPinThrottle())
        }
    }
}
