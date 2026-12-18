package me.meeshy.core.e2ee.safety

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
import me.meeshy.core.e2ee.linking.E2eeFingerprint
import me.meeshy.sdk.model.e2ee.SafetyNumberReading
import me.meeshy.sdk.model.e2ee.SafetyNumberText
import me.meeshy.sdk.model.e2ee.SafetyNumberVerdict
import org.junit.Test
import org.signal.libsignal.protocol.IdentityKey
import org.signal.libsignal.protocol.fingerprint.Fingerprint

/**
 * #24451 — Android calcule le numéro de sécurité d'un appareil de contact EXACTEMENT comme les vecteurs communs
 * (`packages/shared/fixtures/e2ee-safety-number/safety-number-v1.vectors.json`, produits par libsignal et rejoués par iOS,
 * `E2EESafetyNumberVectorTests`) : le vecteur officiel de libsignal, chaque paire dans les deux sens, les propriétés, et les
 * verdicts des 17 codes lus, dans l'ordre des quatre règles. Le fichier est lu à sa place (aucune copie).
 */
class E2eeSafetyNumberVectorsTest {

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
    private fun JsonObject.number(key: String) = getValue(key).jsonPrimitive.int
    private fun JsonObject.obj(key: String) = getValue(key).jsonObject
    private fun JsonObject.rows(key: String) = getValue(key).jsonArray.map { it.jsonObject }
    private fun bytes(hex: String): ByteArray = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private fun b64(text: String): ByteArray = Base64.getDecoder().decode(text)
    private fun b64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)

    private val pairs = vectors.rows("pairs")
    private val scans = vectors.rows("scans")

    private fun device(name: String): E2eeSafetyNumberComputation.Device {
        val listed = vectors.obj("devices")[name]?.jsonObject ?: throw AssertionError("appareil inconnu des vecteurs : $name")
        return E2eeSafetyNumberComputation.Device(listed.text("userId"), listed.number("deviceId"), b64(listed.text("identityKey")))
    }

    private fun fingerprint(local: String, remote: String): Fingerprint = E2eeSafetyNumberComputation.fingerprint(device(local), device(remote))

    @Test
    fun theParameters_areTheOnesAndroidUses() {
        val parameters = vectors.obj("parameters")

        assertThat(parameters.number("fingerprintVersion")).isEqualTo(E2eeFingerprint.VERSION)
        assertThat(parameters.number("iterations")).isEqualTo(E2eeFingerprint.ITERATIONS)
    }

    @Test
    fun theOfficialLibsignalVector_replays() {
        val official = vectors.obj("officialLibsignalVector")

        val fingerprint = E2eeFingerprint.between(
            official.text("localIdentifier").toByteArray(), IdentityKey(bytes(official.text("localKeyHex"))),
            official.text("remoteIdentifier").toByteArray(), IdentityKey(bytes(official.text("remoteKeyHex"))),
        )

        assertThat(fingerprint.displayableFingerprint.displayText).isEqualTo(official.text("displayable"))
        assertThat(fingerprint.scannableFingerprint.serialized).isEqualTo(bytes(official.text("scannableHex")))
    }

    @Test
    fun everyPair_bothWays_givesTheSameDigits_andEachSideItsOwnCode() {
        assertThat(pairs).hasSize(6)
        pairs.forEach { pair ->
            val name = pair.text("name")
            val fromLocal = fingerprint(pair.text("local"), pair.text("remote"))
            val fromRemote = fingerprint(pair.text("remote"), pair.text("local"))
            val (localSide, remoteSide) = pair.obj("localSide") to pair.obj("remoteSide")

            assertWithMessage(name).that(fromLocal.displayableFingerprint.displayText).isEqualTo(pair.text("displayable"))
            assertWithMessage(name).that(fromRemote.displayableFingerprint.displayText).isEqualTo(pair.text("displayable"))
            assertWithMessage(name).that(b64(fromLocal.scannableFingerprint.serialized)).isEqualTo(localSide.text("scannableBase64"))
            assertWithMessage(name).that(b64(fromRemote.scannableFingerprint.serialized)).isEqualTo(remoteSide.text("scannableBase64"))
            assertWithMessage(name).that(SafetyNumberText.encode(fromLocal.scannableFingerprint.serialized)).isEqualTo(localSide.text("qrPayload"))
            assertWithMessage(name).that(SafetyNumberText.encode(fromRemote.scannableFingerprint.serialized)).isEqualTo(remoteSide.text("qrPayload"))
            val read = SafetyNumberText.read(remoteSide.text("qrPayload")) as SafetyNumberReading.Scannable
            assertWithMessage(name).that(read.bytes).isEqualTo(fromRemote.scannableFingerprint.serialized)
        }
    }

    @Test
    fun everyIdentifier_isTheOneOfTheFile_inUtf8() {
        pairs.forEach { pair ->
            listOf("local" to "localSide", "remote" to "remoteSide").forEach { (who, side) ->
                val device = device(pair.text(who))
                assertWithMessage("${pair.text("name")} $who")
                    .that(E2eeFingerprint.safetyNumberIdentifier(device.userId, device.deviceId))
                    .isEqualTo(pair.obj(side).text("identifier").toByteArray(Charsets.UTF_8))
            }
        }
    }

    /** Les propriétés se mesurent sur ce qu'Android CALCULE, pas sur les chiffres recopiés du fichier. */
    @Test
    fun theProperties_hold_theAccountCaseFolds_andEveryOtherChangeChangesTheNumber() {
        val computed = pairs.associate { pair ->
            val fingerprint = fingerprint(pair.text("local"), pair.text("remote"))
            pair.text("name") to (fingerprint.displayableFingerprint.displayText to b64(fingerprint.scannableFingerprint.serialized))
        }
        val properties = vectors.obj("properties")
        val same = properties.getValue("sameNumber").jsonArray.map { group -> group.jsonArray.map { it.jsonPrimitive.content } }
        val distinct = properties.getValue("distinctNumbers").jsonArray.map { it.jsonPrimitive.content }

        assertThat(same).isNotEmpty()
        same.forEach { group -> assertWithMessage("$group").that(group.map { computed.getValue(it) }.toSet()).hasSize(1) }
        assertThat(distinct.size).isGreaterThan(1)
        assertThat(distinct.map { computed.getValue(it).first }.toSet()).hasSize(distinct.size)
        assertThat(distinct.map { computed.getValue(it).second }.toSet()).hasSize(distinct.size)
    }

    @Test
    fun everyScan_givesTheExpectedVerdict() {
        val verdicts = scans.associate { scan ->
            val expected = fingerprint(scan.text("scanner"), scan.text("contactDevice"))
            scan.text("name") to E2eeSafetyNumberComputation.verdict(scan.text("scanned"), expected).wire
        }

        assertThat(verdicts).containsExactlyEntriesIn(scans.associate { it.text("name") to it.text("expected") })
        assertThat(scans).hasSize(17)
        assertThat(scans.map { it.text("expected") }.toSet()).containsExactlyElementsIn(SafetyNumberVerdict.entries.map { it.wire })
    }

    /** Seul un code que le texte laisse passer atteint libsignal, et libsignal seul dit « identique ». */
    @Test
    fun theOnlyMatches_areTheContactsOwnCodeForThisDevice() {
        val matches = scans.filter { it.text("expected") == "match" }.map { it.text("name") }

        assertThat(matches).containsExactly("le-qr-du-contact", "l-autre-sens")
    }

    /** La preuve du rouge : une AUTRE clé servie sous l'adresse du contact, et son vrai code ne correspond plus. */
    @Test
    fun aSubstitutedContactKey_turnsTheMatchIntoAMismatch() {
        val pair = pairs.first()
        val local = device(pair.text("local"))
        val remote = device(pair.text("remote"))
        val substituted = E2eeSafetyNumberComputation.Device(remote.userId, remote.deviceId, device("carol.1").identityKey)
        val shownByTheContact = pair.obj("remoteSide").text("qrPayload")

        val honest = E2eeSafetyNumberComputation.fingerprint(local, remote)
        val attacked = E2eeSafetyNumberComputation.fingerprint(local, substituted)

        assertThat(E2eeSafetyNumberComputation.verdict(shownByTheContact, honest)).isEqualTo(SafetyNumberVerdict.MATCH)
        assertThat(E2eeSafetyNumberComputation.verdict(shownByTheContact, attacked)).isEqualTo(SafetyNumberVerdict.MISMATCH)
        assertThat(attacked.displayableFingerprint.displayText).isNotEqualTo(pair.text("displayable"))
    }

    /** Un seul octet de la clé du contact altéré : d'autres chiffres, et le code du contact ne correspond plus. */
    @Test
    fun oneAlteredByteOfTheContactKey_changesTheNumber() {
        val pair = pairs.first()
        val local = device(pair.text("local"))
        val remote = device(pair.text("remote"))
        val altered = remote.identityKey.copyOf().also { it[it.lastIndex] = (it[it.lastIndex].toInt() xor 0x01).toByte() }

        val attacked = E2eeSafetyNumberComputation.fingerprint(local, E2eeSafetyNumberComputation.Device(remote.userId, remote.deviceId, altered))

        assertThat(attacked.displayableFingerprint.displayText).isNotEqualTo(pair.text("displayable"))
        assertThat(E2eeSafetyNumberComputation.verdict(pair.obj("remoteSide").text("qrPayload"), attacked)).isEqualTo(SafetyNumberVerdict.MISMATCH)
    }
}
