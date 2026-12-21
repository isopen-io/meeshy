package me.meeshy.core.e2ee.linking

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.signal.libsignal.protocol.IdentityKey

/** Ce qu'Android et iOS doivent écrire à l'identique (#14617), jumeau de `E2EEOwnDeviceLinkingTests` (iOS). */
class E2eeFingerprintTest {
    private fun bytes(hex: String): ByteArray = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    /** Vecteurs officiels de libsignal (`NumericFingerprintGeneratorTest`, version 2), les mêmes que le témoin iOS. */
    @Test
    fun theFingerprint_matchesTheOfficialLibsignalVectors() {
        val alice = IdentityKey(bytes(ALICE_KEY))
        val bob = IdentityKey(bytes(BOB_KEY))

        val fingerprint = E2eeFingerprint.between("+14152222222".toByteArray(), alice, "+14153333333".toByteArray(), bob)

        assertThat(fingerprint.displayableFingerprint.displayText)
            .isEqualTo("300354477692869396892869876765458257569162576843440918079131")
        assertThat(fingerprint.scannableFingerprint.serialized).isEqualTo(bytes(ALICE_SCANNABLE_V2))
    }

    @Test
    fun theOwnDeviceIdentifier_isDomainSeparated_lowercased_andDecimal() {
        assertThat(E2eeFingerprint.ownDeviceIdentifier("6ADA27BF", 3)).isEqualTo("meeshy-own-device:v1:6ada27bf.3".toByteArray())
    }

    @Test
    fun thePairingPayload_isText_roundTrips_andRejectsAnythingElse() {
        val every = ByteArray(256) { it.toByte() }

        val text = E2eePairingPayload.encode(every)

        assertThat(text).startsWith("meeshy-device-link:v1:")
        assertThat(text.substringAfter("v1:")).matches("[A-Za-z0-9_-]+")
        assertThat(E2eePairingPayload.decode(text)).isEqualTo(every)
        assertThat(E2eePairingPayload.decode("https://meeshy.me/world")).isNull()
        assertThat(E2eePairingPayload.decode("meeshy-device-link:v2:AAAA")).isNull()
        assertThat(E2eePairingPayload.decode("meeshy-device-link:v1:pas du base64 !")).isNull()
    }

    private companion object {
        const val ALICE_KEY = "0506863bc66d02b40d27b8d49ca7c09e9239236f9d7d25d6fcca5ce13c7064d868"
        const val BOB_KEY = "05f781b6fb32fed9ba1cf2de978d4d5da28dc34046ae814402b5c0dbd96fda907b"
        const val ALICE_SCANNABLE_V2 = "080212220a201e301a0353dce3dbe7684cb8336e85136cdc0ee96219494ada305d62a7bd61df" +
            "1a220a20d62cbf73a11592015b6b9f1682ac306fea3aaf3885b84d12bca631e9d4fb3a4d"
    }
}
