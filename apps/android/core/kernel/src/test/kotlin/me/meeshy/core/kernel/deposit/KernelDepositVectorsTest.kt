package me.meeshy.core.kernel.deposit

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.hex
import me.meeshy.core.kernel.hexBytes
import me.meeshy.core.kernel.sharedFixture
import org.junit.Test

/** Les octets de l'ajout sans code (#25158, § 2.3), communs aux trois plateformes : chacune ouvre TOUTES les entrées. */
class KernelDepositVectorsTest {
    private val vectors = Json.parseToJsonElement(sharedFixture("kernel-deposit.vectors.json")).jsonObject

    private fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content
    private fun JsonObject.group(name: String): JsonObject = getValue(name).jsonObject
    private fun JsonObject.rows(name: String): List<JsonObject> = getValue(name).jsonArray.map { it.jsonObject }
    private fun JsonArray.texts(): List<String> = map { it.jsonPrimitive.content }

    private fun JsonObject.vault() = KernelDepositVault(text("vaultId"), text("epoch").toInt())
    private fun JsonObject.scope() = KernelDepositKeyScope(vault(), text("folder"), text("keyId"))
    private fun JsonObject.setting() = KernelDepositSetting(vault(), text("version").toInt(), KernelDepositMode.valueOf(text("mode")))

    private fun refused(why: String, block: () -> Any) =
        assertWithMessage(why).that(runCatching(block).exceptionOrNull()).isInstanceOf(KernelCryptoException::class.java)

    @Test
    fun `l'empreinte d'une cle est celle de ses 33 octets`() {
        val rows = vectors.rows("keyId")
        assertThat(rows).isNotEmpty()
        rows.forEach { row ->
            assertThat(KernelBase64Url.encode(row.text("publicKeyHex").hexBytes())).isEqualTo(row.text("publicKey"))
            assertThat(KernelDepositKeyScope.keyId(row.text("publicKeyHex").hexBytes())).isEqualTo(row.text("keyId"))
        }
    }

    @Test
    fun `chaque champ associe a son texte exact`() {
        val aad = vectors.group("aad")
        aad.rows("sealedPrivateKey").forEach { assertThat(it.scope().privateKeyAad).isEqualTo(it.text("text")) }
        aad.rows("depositSeal").forEach { assertThat(it.scope().sealAad(it.text("clientItemId"))).isEqualTo(it.text("text")) }
        aad.rows("convertedWrap").forEach { assertThat(KernelDepositKeyScope.convertedWrapAad(it.text("clientItemId"))).isEqualTo(it.text("text")) }
        aad.rows("setting").forEach {
            assertThat(it.setting().text).isEqualTo(it.text("text"))
            assertThat(KernelDepositSetting.parse(it.text("text"))).isEqualTo(it.setting())
        }
        assertThat(KernelDepositBox.INFO).isEqualTo(vectors.text("info"))
    }

    @Test
    fun `un champ mal forme leve, rien ne se scelle sous un coffre sans nom`() {
        val malformed = vectors.group("malformed")
        val good = vectors.group("sealedPrivateKey")
        val badVaults = malformed.getValue("vaultId").jsonArray.texts()
        val badEpochs = malformed.getValue("epoch").jsonArray.texts()
        val badItems = malformed.getValue("clientItemId").jsonArray.texts()
        val badKeys = malformed.getValue("keyId").jsonArray.texts()
        assertThat(listOf(badVaults, badEpochs, badItems, badKeys).none { it.isEmpty() }).isTrue()

        badVaults.forEach { refused("coffre « $it »") { KernelDepositVault(it, 3) } }
        badEpochs.forEach { refused("époque $it") { KernelDepositVault(good.text("vaultId"), it.toInt()) } }
        badKeys.forEach { refused("empreinte « $it »") { good.scope().copy(keyId = it) } }
        badItems.forEach {
            refused("élément « $it »") { good.scope().sealAad(it) }
            refused("élément « $it »") { KernelDepositKeyScope.convertedWrapAad(it) }
        }
        refused("dossier inconnu") { good.scope().copy(folder = "AUTRE") }
        refused("version nulle") { KernelDepositSetting(good.vault(), 0, KernelDepositMode.ALLOWED) }
    }

    @Test
    fun `la cle privee scellee sous la cle du dossier s'ouvre et rend sa cle publique`() {
        val row = vectors.group("sealedPrivateKey")
        val opened = KernelCrypto.openBound(row.text("sealed"), row.text("categoryKeyHex").hexBytes(), row.scope().privateKeyAad)
        assertThat(opened.hex()).isEqualTo(row.text("privateKeyHex"))
        assertThat(KernelBase64Url.encode(KernelDepositBox.publicKey(opened))).isEqualTo(row.text("publicKey"))
    }

    @Test
    fun `chaque sceau, d'ou qu'il vienne, rend la meme cle d'element`() {
        val rows = vectors.rows("depositSeal")
        assertThat(rows.map { it.text("sealedBy") }).containsAtLeast("node", "hpke-js", "ios", "android")
        rows.forEach { row ->
            assertWithMessage(row.text("sealedBy")).that(
                KernelDepositBox.open(row.text("sealed"), row.text("privateKeyHex").hexBytes(), row.scope().sealAad(row.text("clientItemId"))).hex(),
            ).isEqualTo(row.text("dekHex"))
        }
    }

    @Test
    fun `la cle convertie et le reglage s'ouvrent`() {
        val wrap = vectors.group("convertedWrap")
        val dek = KernelCrypto.openBound(wrap.text("sealed"), wrap.text("categoryKeyHex").hexBytes(), KernelDepositKeyScope.convertedWrapAad(wrap.text("clientItemId")))
        assertThat(dek.hex()).isEqualTo(wrap.text("dekHex"))

        val setting = vectors.group("settingSeal")
        assertThat(KernelDepositSetting.open(setting.text("sealed"), setting.text("masterKeyHex").hexBytes())).isEqualTo(setting.setting())
        assertThat(KernelDepositSetting.AAD).isEqualTo(vectors.text("settingAad"))
        assertThat(KernelDepositSetting.open(setting.text("sealed"), ByteArray(32) { 9 })).isNull()
    }

    @Test
    fun `chaque champ change fait echouer l'ouverture`() {
        val refusals = vectors.group("refused")
        val seals = refusals.rows("depositSeal")
        val wraps = refusals.rows("aesGcm")
        assertThat(seals.size).isAtLeast(11)
        assertThat(wraps.size).isAtLeast(5)
        seals.forEach { row ->
            refused(row.text("why")) {
                KernelDepositBox.openSealed(
                    KernelBase64Url.decode(row.text("sealed"))!!, row.text("privateKeyHex").hexBytes(), row.text("info").encodeToByteArray(), row.text("aad").encodeToByteArray(),
                )
            }
        }
        wraps.forEach { row -> refused(row.text("why")) { KernelCrypto.openBound(row.text("sealed"), row.text("keyHex").hexBytes(), row.text("aad")) } }
    }

    @Test
    fun `le vecteur officiel du CFRG s'ouvre, et son second chiffre jamais`() {
        val cfrg = vectors.group("cfrg")
        fun open(row: JsonObject) = KernelDepositBox.openSealed(
            byteArrayOf(1) + cfrg.text("encHex").hexBytes() + row.text("ctHex").hexBytes(),
            cfrg.text("privateKeyHex").hexBytes(), cfrg.text("infoHex").hexBytes(), row.text("aadHex").hexBytes(),
        )
        assertThat(open(cfrg.group("first")).hex()).isEqualTo(cfrg.group("first").text("ptHex"))
        refused("second chiffré") { open(cfrg.group("secondIsRefused")) }
    }

    @Test
    fun `ce que cet appareil scelle a la bonne taille et se rouvre`() {
        val pair = KernelDepositBox.generate()
        val scope = vectors.group("sealedPrivateKey").scope().copy(keyId = KernelDepositKeyScope.keyId(pair.publicKey))
        val dek = KernelCrypto.randomKey()
        val sealed = KernelDepositBox.seal(dek, pair.publicKey, scope.sealAad("item-1"))

        assertThat(pair.publicKey.size).isEqualTo(33)
        assertThat(pair.privateKey.size).isEqualTo(32)
        assertThat(sealed.length).isEqualTo(108)
        assertThat(KernelDepositBox.open(sealed, pair.privateKey, scope.sealAad("item-1"))).isEqualTo(dek)
        refused("autre élément") { KernelDepositBox.open(sealed, pair.privateKey, scope.sealAad("item-2")) }
        assertThat(KernelCrypto.sealBound(pair.privateKey, KernelCrypto.randomKey(), scope.privateKeyAad).length).isEqualTo(80)
    }

    @Test
    fun `ce que cet appareil scelle s'ouvre hors de libsignal, avec la cle, le texte et le contexte communs`() {
        val cfrg = vectors.group("cfrg")
        val official = byteArrayOf(1) + cfrg.text("encHex").hexBytes() + cfrg.group("first").text("ctHex").hexBytes()
        assertThat(HpkeReference.open(official, cfrg.text("privateKeyHex").hexBytes(), cfrg.text("infoHex").hexBytes(), cfrg.group("first").text("aadHex").hexBytes()).hex())
            .isEqualTo(cfrg.group("first").text("ptHex"))

        val row = vectors.rows("depositSeal").first()
        val privateKey = row.text("privateKeyHex").hexBytes()
        fun opens(sealed: String, aad: String = row.text("aad")) =
            HpkeReference.open(KernelBase64Url.decode(sealed)!!, privateKey, row.text("info").encodeToByteArray(), aad.encodeToByteArray()).hex()
        vectors.rows("depositSeal").forEach { assertWithMessage(it.text("sealedBy")).that(opens(it.text("sealed"))).isEqualTo(row.text("dekHex")) }

        val ours = KernelDepositBox.seal(row.text("dekHex").hexBytes(), KernelBase64Url.decode(row.text("publicKey"))!!, row.scope().sealAad(row.text("clientItemId")))
        val octets = KernelBase64Url.decode(ours)!!
        assertWithMessage("type, clé d'encapsulation, clé scellée et sa marque").that(octets.size).isEqualTo(1 + 32 + 32 + 16)
        assertThat(octets.first()).isEqualTo(1)
        assertThat(ours.length).isEqualTo(108)
        assertThat(opens(ours)).isEqualTo(row.text("dekHex"))
        assertThat(runCatching { opens(ours, aad = "autre") }.isFailure).isTrue()
    }
}
