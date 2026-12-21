package me.meeshy.sdk.model.e2ee

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #24451 — ce que l'écran du numéro de sécurité montre et accepte, sans coffre ni caméra (iOS `SafetyNumberVerificationModel`). */
class SafetyNumberScreenTest {
    private fun number(deviceId: Int, verifiedAt: Long? = null) =
        SafetyNumber(deviceId = deviceId, identityKey = "key$deviceId", displayable = "1".repeat(60), qrPayload = "qr$deviceId", verifiedAt = verifiedAt)

    private val loaded = SafetyNumberScreen().read(listOf(number(1)))

    @Test
    fun `the screen waits for the vault before saying anything`() {
        val screen = SafetyNumberScreen()

        assertThat(screen.load).isEqualTo(SafetyNumberLoad.LOADING)
        assertThat(screen.acceptsScan).isFalse()
    }

    @Test
    fun `a vault that does not answer, or a contact without any session, has nothing to compare`() {
        assertThat(SafetyNumberScreen().read(null).load).isEqualTo(SafetyNumberLoad.UNAVAILABLE)
        assertThat(SafetyNumberScreen().read(emptyList()).load).isEqualTo(SafetyNumberLoad.UNAVAILABLE)
        assertThat(loaded.read(null).numbers).isEmpty()
        assertThat(loaded.read(null).standing).isEqualTo(PeerVerificationStanding.UNAVAILABLE)
        assertThat(loaded.read(null).acceptsScan).isFalse()
    }

    @Test
    fun `the numbers of the vault are shown, and nothing is said verified without a comparison`() {
        assertThat(loaded.load).isEqualTo(SafetyNumberLoad.LOADED)
        assertThat(loaded.standing).isEqualTo(PeerVerificationStanding.UNVERIFIED)
        assertThat(loaded.acceptsScan).isTrue()
    }

    @Test
    fun `each card says its device only when the contact has several`() {
        assertThat(loaded.namesDevices).isFalse()
        assertThat(loaded.read(listOf(number(1), number(2))).namesDevices).isTrue()
    }

    @Test
    fun `a code read while another is compared, or while a result is shown, is not read`() {
        val comparing = loaded.comparing()
        val answered = comparing.compared(SafetyNumberScan(SafetyNumberVerdict.MISMATCH, deviceId = null))

        assertThat(comparing.acceptsScan).isFalse()
        assertThat(answered.notice).isEqualTo(SafetyNumberScanNotice.DIFFERENT)
        assertThat(answered.acceptsScan).isFalse()
        assertThat(answered.noticeRead().acceptsScan).isTrue()
    }

    @Test
    fun `a comparison that did not happen says so, and verifies nothing`() {
        val failed = loaded.comparing().compared(null)

        assertThat(failed.notice).isEqualTo(SafetyNumberScanNotice.FAILED)
        assertThat(failed.standing).isEqualTo(PeerVerificationStanding.UNVERIFIED)
    }

    @Test
    fun `verified is read from the vault after a match, never from the scan itself`() {
        val matched = loaded.comparing().compared(SafetyNumberScan(SafetyNumberVerdict.MATCH, deviceId = 1))

        assertThat(matched.notice).isEqualTo(SafetyNumberScanNotice.VERIFIED)
        assertThat(matched.standing).isEqualTo(PeerVerificationStanding.UNVERIFIED)
        assertThat(matched.read(listOf(number(1, verifiedAt = 9L))).standing).isEqualTo(PeerVerificationStanding.VERIFIED)
    }

    @Test
    fun `a replaced key read from the vault takes verified away while the screen is open`() {
        val verified = loaded.read(listOf(number(1, verifiedAt = 9L)))

        assertThat(verified.read(listOf(number(1))).standing).isEqualTo(PeerVerificationStanding.UNVERIFIED)
    }

    @Test
    fun `only a verified result closes the reader`() {
        assertThat(SafetyNumberScanNotice.entries.filter { it.endsReading }).containsExactly(SafetyNumberScanNotice.VERIFIED)
    }
}
