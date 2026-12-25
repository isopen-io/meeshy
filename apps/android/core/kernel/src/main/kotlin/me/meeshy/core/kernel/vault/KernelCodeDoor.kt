package me.meeshy.core.kernel.vault

import java.security.MessageDigest
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.opaque.KernelOpaqueClient
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.service.KernelCodeProof
import me.meeshy.core.kernel.service.KernelCodeTrial

/** Le code proposé n'a pas ouvert (#26067) : rien n'est posé, l'ancien code reste. */
public class KernelCodeNotProven : Exception("kernel code not proven")

/** Une création ne finit que si CHAQUE clé de dossier reçue s'ouvre avec la clé maîtresse (#26438). */
internal fun KernelCodeTrial.proveFolders(keys: Map<KernelCategory, ByteArray>, masterKey: ByteArray) {
    val received = categories.orEmpty().associate { it.category to it.wrappedKey }
    keys.forEach { (category, key) -> if (received[category]?.opensTo(key, category, masterKey) != true) throw KernelCodeNotProven() }
}

/** Un dossier rend son code propre : sa clé reçue doit s'ouvrir avec la clé maîtresse seule (#26438). */
internal fun KernelCodeTrial.proveReturned(category: KernelCategory, key: ByteArray, masterKey: ByteArray): KernelCodeProof {
    if (!wrappedKey.opensTo(key, category, masterKey)) throw KernelCodeNotProven()
    return KernelCodeProof(trialToken, finishLoginRequest = "")
}

private fun String.opensTo(key: ByteArray, category: KernelCategory, masterKey: ByteArray): Boolean =
    runCatching { KernelCrypto.unwrapCategoryKey(this, masterKey, category.name) }.getOrNull()?.use { MessageDigest.isEqual(it, key) } ?: false

/**
 * Ce qu'un code protège : la clé maîtresse du coffre, ou celle d'un dossier à code propre. Miroir de `KernelCodeDoor`
 * (MeeshySDK). Les clés sont celles de l'appelant, qui les efface.
 */
internal class KernelCodeDoor private constructor(private val category: KernelCategory?, private val key: ByteArray, private val masterKey: ByteArray) {

    val target: String get() = category?.name ?: VAULT
    val mode: KernelCategoryMode get() = if (category == null) KernelCategoryMode.INHERITED else KernelCategoryMode.OWN_CODE

    fun wrap(exportKey: ByteArray): String = wrapping(exportKey).use {
        if (category == null) KernelCrypto.wrapMasterKey(key, it) else KernelCrypto.wrapCategoryKey(key, it, category.name)
    }

    /** La clé enveloppée rend-elle bien celle que ce code protège ? */
    fun isOpenedBy(exportKey: ByteArray, wrapped: String): Boolean = wrapping(exportKey).use { wrapping ->
        runCatching { if (category == null) KernelCrypto.unwrapMasterKey(wrapped, wrapping) else KernelCrypto.unwrapCategoryKey(wrapped, wrapping, category.name) }
            .getOrNull()?.use { MessageDigest.isEqual(it, key) } ?: false
    }

    /** Rejoue l'ouverture avec le code proposé, sur la clé que la passerelle a REÇUE. */
    suspend fun prove(trial: KernelCodeTrial, code: String, state: String, opaque: KernelOpaqueClient): KernelCodeProof {
        val done = opaque.finishLogin(code, state, trial.loginResponse) ?: throw KernelCodeNotProven()
        val opened = KernelBase64Url.decode(done.exportKey)?.use { isOpenedBy(it, trial.wrappedKey) } ?: false
        if (!opened) throw KernelCodeNotProven()
        return KernelCodeProof(trial.trialToken, done.finishRequest)
    }

    private fun wrapping(exportKey: ByteArray): ByteArray =
        if (category == null) KernelCrypto.kek(exportKey, VAULT) else KernelCrypto.ownCategoryWrappingKey(masterKey, exportKey, category.name)

    companion object {
        private const val VAULT = "VAULT"

        fun vault(masterKey: ByteArray) = KernelCodeDoor(null, masterKey, masterKey)
        fun category(category: KernelCategory, key: ByteArray, masterKey: ByteArray) = KernelCodeDoor(category, key, masterKey)
    }
}
