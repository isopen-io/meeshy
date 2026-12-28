package me.meeshy.core.kernel.deposit

import java.security.MessageDigest
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.service.KernelDepositPair

/** La paire PROUVÉE d'un dossier, en mémoire seulement. [publicKey] est publique ; la clé privée s'efface avec celle du dossier. */
internal class KernelDepositKey(val scope: KernelDepositKeyScope, val publicKey: String, private val privateKey: ByteArray) {

    fun copy(): KernelDepositKey = KernelDepositKey(scope, publicKey, privateKey.copyOf())

    fun erase(): Unit = privateKey.fill(0)

    /** La clé d'un élément déposé dans ce dossier, à effacer après usage. */
    fun open(depositSeal: String, clientItemId: String): ByteArray = KernelDepositBox.open(depositSeal, privateKey, scope.sealAad(clientItemId))

    override fun toString(): String = "KernelDepositKey(${scope.folder})"

    companion object {
        /**
         * La preuve (§ 3) : la clé privée scellée s'ouvre sous la clé du dossier, donne la clé publique servie, et celle-ci
         * porte bien son empreinte. Seul qui connaît le code peut la fabriquer. `null` : la paire ne vaut rien.
         */
        fun proven(pair: KernelDepositPair, vault: KernelDepositVault, folderKey: ByteArray): KernelDepositKey? {
            var opened: ByteArray? = null
            val key = runCatching {
                val scope = KernelDepositKeyScope(vault, pair.folder, pair.keyId)
                val privateKey = KernelCrypto.openBound(pair.sealedPrivateKey, folderKey, scope.privateKeyAad).also { opened = it }
                val derived = KernelDepositBox.publicKey(privateKey)
                val served = KernelBase64Url.decode(pair.publicKey) ?: return@runCatching null
                val matches = MessageDigest.isEqual(derived, served) && KernelDepositKeyScope.keyId(derived) == pair.keyId
                if (matches) KernelDepositKey(scope, KernelBase64Url.encode(derived), privateKey) else null
            }.getOrNull()
            if (key == null) opened?.fill(0)
            return key
        }
    }
}

/** Une paire tirée ici pour un dossier qui n'en a pas, déjà passée par sa propre preuve : une paire fausse ne part jamais. */
internal class KernelDepositCandidate(val pair: KernelDepositPair, val key: KernelDepositKey) {
    companion object {
        fun drawn(folder: String, vault: KernelDepositVault, folderKey: ByteArray): KernelDepositCandidate? = runCatching {
            val drawn = KernelDepositBox.generate()
            try {
                val scope = KernelDepositKeyScope(vault, folder, KernelDepositKeyScope.keyId(drawn.publicKey))
                val sealed = KernelCrypto.sealBound(drawn.privateKey, folderKey, scope.privateKeyAad)
                val pair = KernelDepositPair(folder, scope.keyId, KernelBase64Url.encode(drawn.publicKey), sealed)
                KernelDepositKey.proven(pair, vault, folderKey)?.let { KernelDepositCandidate(pair, it) }
            } finally {
                drawn.privateKey.fill(0)
            }
        }.getOrNull()
    }
}
