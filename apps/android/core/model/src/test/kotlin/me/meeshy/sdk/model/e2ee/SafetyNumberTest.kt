package me.meeshy.sdk.model.e2ee

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import java.util.Base64
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

/**
 * #24451 — ce qui, dans le numéro de sécurité d'un contact (#12520), se décide SANS libsignal : l'identifiant d'un appareil,
 * le texte du QR, les règles 1 à 3 du verdict (`packages/shared/fixtures/e2ee-safety-number/README.md`), les 12 groupes, l'état
 * du contact. Le calcul de l'empreinte et la règle 4 sont rejoués sur le même fichier par `:core:e2ee`.
 */
class SafetyNumberTest {

    private fun repositoryFile(path: String): File {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            val candidate = File(dir, path)
            if (candidate.isFile) return candidate
            dir = dir.parentFile
        }
        throw AssertionError("Fichier partagé introuvable : $path")
    }

    private val vectors = Json.parseToJsonElement(
        repositoryFile("packages/shared/fixtures/e2ee-safety-number/safety-number-v1.vectors.json").readText(),
    ).jsonObject

    private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.content
    private fun JsonObject.obj(key: String) = getValue(key).jsonObject
    private fun JsonObject.rows(key: String) = getValue(key).jsonArray.map { it.jsonObject }

    private fun number(deviceId: Int, verifiedAt: Long? = null, digits: String = "0".repeat(60)) =
        SafetyNumber(deviceId = deviceId, identityKey = "key$deviceId", displayable = digits, qrPayload = "qr$deviceId", verifiedAt = verifiedAt)

    /** Une comparaison libsignal qui ne doit pas avoir lieu : les règles 1 à 3 tranchent avant elle. */
    private val neverCompared: (ByteArray) -> SafetyNumberVerdict = { throw AssertionError("libsignal ne doit pas être consulté") }

    @Test
    fun `the identifier of every shared device is the one of the file, account lowercased and device in decimal`() {
        val devices = vectors.obj("devices")
        vectors.rows("pairs").forEach { pair ->
            listOf("local" to "localSide", "remote" to "remoteSide").forEach { (who, side) ->
                val device = devices.obj(pair.text(who))
                val identifier = SafetyNumberText.identifier(device.text("userId"), device.getValue("deviceId").jsonPrimitive.int)
                assertWithMessage("${pair.text("name")} $who").that(identifier).isEqualTo(pair.obj(side).text("identifier"))
            }
        }
        assertThat(SafetyNumberText.identifier("6ADA27BF", 3)).isEqualTo("meeshy-safety-number:v1:6ada27bf.3")
    }

    @Test
    fun `the qr text of every shared pair is the base64url of its scannable bytes, without padding, and reads back`() {
        vectors.rows("pairs").forEach { pair ->
            listOf("localSide", "remoteSide").forEach { side ->
                val scannable = Base64.getDecoder().decode(pair.obj(side).text("scannableBase64"))
                val name = "${pair.text("name")} $side"
                assertWithMessage(name).that(SafetyNumberText.encode(scannable)).isEqualTo(pair.obj(side).text("qrPayload"))
                val read = SafetyNumberText.read(pair.obj(side).text("qrPayload"))
                assertWithMessage(name).that((read as SafetyNumberReading.Scannable).bytes).isEqualTo(scannable)
            }
        }
    }

    @Test
    fun `every byte value survives the qr text`() {
        val every = ByteArray(256) { it.toByte() }

        val text = SafetyNumberText.encode(every)

        assertThat(text.removePrefix("meeshy-safety-number:v1:")).matches("[A-Za-z0-9_-]+")
        assertThat((SafetyNumberText.read(text) as SafetyNumberReading.Scannable).bytes).isEqualTo(every)
    }

    @Test
    fun `every shared scan that the text alone settles gets its verdict without libsignal, in the order of the rules`() {
        val settledByText = vectors.rows("scans").filter { SafetyNumberText.read(it.text("scanned")) !is SafetyNumberReading.Scannable }

        settledByText.forEach { scan ->
            val verdict = SafetyNumberVerdict.of(scan.text("scanned"), neverCompared)
            assertWithMessage(scan.text("name")).that(verdict.wire).isEqualTo(scan.text("expected"))
        }
        assertThat(settledByText.map { it.text("name") }).containsExactly(
            "un-code-d-appairage-de-mes-appareils", "une-version-de-texte-inconnue", "un-lien", "vide", "base64-invalide",
            "corps-vide", "base64-standard-avec-remplissage",
        )
    }

    @Test
    fun `every other shared scan reaches the comparison with non empty bytes, and its verdict is the comparison's`() {
        val compared = vectors.rows("scans").filter { SafetyNumberText.read(it.text("scanned")) is SafetyNumberReading.Scannable }

        compared.forEach { scan ->
            val expected = SafetyNumberVerdict.entries.single { it.wire == scan.text("expected") }
            var seen: ByteArray? = null
            val verdict = SafetyNumberVerdict.of(scan.text("scanned")) { bytes -> seen = bytes; expected }
            assertWithMessage(scan.text("name")).that(verdict).isEqualTo(expected)
            assertWithMessage(scan.text("name")).that(seen).isNotEmpty()
        }
        assertThat(compared).hasSize(10)
    }

    @Test
    fun `the family is read before the version, and the version before the body`() {
        assertThat(SafetyNumberText.read("meeshy-safety-number")).isEqualTo(SafetyNumberReading.Unreadable)
        assertThat(SafetyNumberText.read("meeshy-safety-number:")).isEqualTo(SafetyNumberReading.UnsupportedVersion)
        assertThat(SafetyNumberText.read("meeshy-safety-number:v10:AAAA")).isEqualTo(SafetyNumberReading.UnsupportedVersion)
        assertThat(SafetyNumberText.read("meeshy-safety-number:v2:!!!")).isEqualTo(SafetyNumberReading.UnsupportedVersion)
        assertThat(SafetyNumberText.read("MEESHY-SAFETY-NUMBER:v1:AAAA")).isEqualTo(SafetyNumberReading.Unreadable)
        assertThat(SafetyNumberText.read(" meeshy-safety-number:v1:AAAA")).isEqualTo(SafetyNumberReading.Unreadable)
    }

    @Test
    fun `a body outside the url alphabet, padded, or that cannot be base64 is unreadable`() {
        listOf("AAAA=", "AA+A", "AA/A", "AAAA\n", "AAAA ", "AAAé", "A").forEach { body ->
            assertWithMessage(body).that(SafetyNumberText.read("meeshy-safety-number:v1:$body")).isEqualTo(SafetyNumberReading.Unreadable)
        }
    }

    @Test
    fun `one matching device is enough, and no device at all never matches`() {
        val (match, mismatch) = SafetyNumberVerdict.MATCH to SafetyNumberVerdict.MISMATCH
        val (version, unreadable) = SafetyNumberVerdict.UNSUPPORTED_VERSION to SafetyNumberVerdict.UNREADABLE

        assertThat(SafetyNumberVerdict.strongest(listOf(mismatch, match))).isEqualTo(match)
        assertThat(SafetyNumberVerdict.strongest(listOf(unreadable, mismatch))).isEqualTo(mismatch)
        assertThat(SafetyNumberVerdict.strongest(listOf(unreadable, version))).isEqualTo(version)
        assertThat(SafetyNumberVerdict.strongest(listOf(unreadable))).isEqualTo(unreadable)
        assertThat(SafetyNumberVerdict.strongest(emptyList())).isEqualTo(mismatch)
    }

    @Test
    fun `the verdicts are written as the shared file writes them`() {
        val shared = vectors.getValue("verdicts").jsonArray.map { it.jsonPrimitive.content }

        assertThat(SafetyNumberVerdict.entries.map { it.wire }).containsExactlyElementsIn(shared).inOrder()
    }

    @Test
    fun `the sixty digits are shown in twelve groups of five`() {
        val displayable = vectors.rows("pairs").first().text("displayable")

        val groups = number(1, digits = displayable).groups

        assertThat(groups).hasSize(12)
        assertThat(groups.all { it.length == 5 }).isTrue()
        assertThat(groups.joinToString("")).isEqualTo(displayable)
        assertThat(groups.first()).isEqualTo("32033")
        assertThat(number(1, digits = "12345 67890").groups).containsExactly("12345", "67890").inOrder()
    }

    @Test
    fun `a number is verified only while it carries the date of its comparison`() {
        assertThat(number(1).isVerified).isFalse()
        assertThat(number(1, verifiedAt = 42L).isVerified).isTrue()
    }

    @Test
    fun `the standing of a contact reads all its devices`() {
        assertThat(PeerVerificationStanding.of(emptyList())).isEqualTo(PeerVerificationStanding.UNAVAILABLE)
        assertThat(PeerVerificationStanding.of(listOf(number(1), number(2)))).isEqualTo(PeerVerificationStanding.UNVERIFIED)
        assertThat(PeerVerificationStanding.of(listOf(number(1, 7L), number(2)))).isEqualTo(PeerVerificationStanding.PARTIALLY_VERIFIED)
        assertThat(PeerVerificationStanding.of(listOf(number(1, 7L), number(2, 8L)))).isEqualTo(PeerVerificationStanding.VERIFIED)
    }

    @Test
    fun `only a matching scan says verified, and a vault that did not answer says nothing was compared`() {
        fun notice(verdict: SafetyNumberVerdict) = SafetyNumberScanNotice.of(SafetyNumberScan(verdict, deviceId = null))

        assertThat(SafetyNumberScanNotice.of(SafetyNumberScan(SafetyNumberVerdict.MATCH, deviceId = 2))).isEqualTo(SafetyNumberScanNotice.VERIFIED)
        assertThat(notice(SafetyNumberVerdict.MISMATCH)).isEqualTo(SafetyNumberScanNotice.DIFFERENT)
        assertThat(notice(SafetyNumberVerdict.UNSUPPORTED_VERSION)).isEqualTo(SafetyNumberScanNotice.UNSUPPORTED_VERSION)
        assertThat(notice(SafetyNumberVerdict.UNREADABLE)).isEqualTo(SafetyNumberScanNotice.UNREADABLE)
        assertThat(SafetyNumberScanNotice.of(null)).isEqualTo(SafetyNumberScanNotice.FAILED)
    }

    @Test
    fun `the safety number is offered in an end to end direct conversation whose contact is known, and there only`() {
        val endToEnd = ConversationEncryptionRegime.END_TO_END

        assertThat(ConversationSecurityRow.safetyNumberPeer(isDirect = true, regime = endToEnd, peerUserId = "peer")).isEqualTo("peer")
        assertThat(ConversationSecurityRow.safetyNumberPeer(isDirect = true, regime = endToEnd, peerUserId = null)).isNull()
        assertThat(ConversationSecurityRow.safetyNumberPeer(isDirect = true, regime = endToEnd, peerUserId = "")).isNull()
        assertThat(ConversationSecurityRow.safetyNumberPeer(isDirect = false, regime = endToEnd, peerUserId = "peer")).isNull()
        assertThat(ConversationSecurityRow.safetyNumberPeer(isDirect = true, regime = ConversationEncryptionRegime.SERVER, peerUserId = "peer")).isNull()
        assertThat(ConversationSecurityRow.safetyNumberPeer(isDirect = true, regime = ConversationEncryptionRegime.NONE, peerUserId = "peer")).isNull()
    }
}
