package me.meeshy.core.kernel.deposit

import java.security.MessageDigest
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.service.KernelCategory

/*
 * Ajouter sans code (#25158) : les octets que l'appareil associe à ce qu'il scelle, miroir de
 * `packages/shared/types/kernel-deposit.ts` (vecteurs : `kernel-deposit.vectors.json`). Un champ hors format LÈVE : une
 * chaîne fausse scellerait un élément que personne ne rouvrirait.
 */

private val VAULT_ID = Regex("[a-f0-9]{24}")
private val KEY_ID = Regex("[A-Za-z0-9_-]{43}")
private val CLIENT_ITEM_ID = Regex("[A-Za-z0-9_-]{1,128}")
private val FOLDERS = KernelCategory.entries.mapTo(HashSet()) { it.name } + KernelKept.FOLDER

private fun required(valid: Boolean) {
    if (!valid) throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
}

/** Le coffre et son époque. Ils viennent TOUJOURS du bloc `deposit` d'un accord, ou de l'épingle ; jamais d'un état en mémoire. */
public data class KernelDepositVault(val vaultId: String, val epoch: Int) {
    init {
        required(VAULT_ID.matches(vaultId) && epoch >= 1)
    }

    public companion object {
        public fun of(vaultId: String, epoch: Int): KernelDepositVault? = runCatching { KernelDepositVault(vaultId, epoch) }.getOrNull()
    }
}

/** La clé de dépôt d'UN dossier : un seul par époque, partagé par tous les appareils du compte. */
public data class KernelDepositKeyScope(val vault: KernelDepositVault, val folder: String, val keyId: String) {
    init {
        required(folder in FOLDERS && KEY_ID.matches(keyId))
    }

    val privateKeyAad: String get() = "deposit-sk:v1|${vault.vaultId}|${vault.epoch}|$folder|$keyId"

    public fun sealAad(clientItemId: String): String {
        required(CLIENT_ITEM_ID.matches(clientItemId))
        return "deposit-dek:v1|${vault.vaultId}|${vault.epoch}|$folder|$clientItemId|$keyId"
    }

    public companion object {
        public fun keyId(publicKey: ByteArray): String =
            KernelBase64Url.encode(MessageDigest.getInstance("SHA-256").digest(publicKey))

        /** Distincte de `dek:` : un ajout sans code ne passe jamais pour un ajout fait avec le code. */
        public fun convertedWrapAad(clientItemId: String): String {
            required(CLIENT_ITEM_ID.matches(clientItemId))
            return "dek-deposited:$clientItemId:v1"
        }
    }
}

public enum class KernelDepositMode { ALLOWED, CODE_REQUIRED }

/** Le réglage « Demander le code à chaque ajout », tel qu'il se scelle sous la clé maîtresse. */
public data class KernelDepositSetting(val vault: KernelDepositVault, val version: Int, val mode: KernelDepositMode) {
    init {
        required(version >= 1)
    }

    val text: String get() = "deposit-setting:v1|${vault.vaultId}|${vault.epoch}|$version|$mode"

    internal fun seal(masterKey: ByteArray): String = KernelCrypto.sealBound(text.encodeToByteArray(), masterKey, AAD)

    public companion object {
        public const val AAD: String = "deposit-setting:v1"
        private val TEXT = Regex("deposit-setting:v1\\|([a-f0-9]{24})\\|([1-9][0-9]*)\\|([1-9][0-9]*)\\|(ALLOWED|CODE_REQUIRED)")

        public fun parse(text: String): KernelDepositSetting? {
            val (vaultId, epoch, version, mode) = TEXT.matchEntire(text)?.destructured ?: return null
            val vault = epoch.toIntOrNull()?.let { KernelDepositVault.of(vaultId, it) } ?: return null
            return version.toIntOrNull()?.let { KernelDepositSetting(vault, it, KernelDepositMode.valueOf(mode)) }
        }

        /** `null` : ce sceau n'est pas celui de cette clé maîtresse. */
        internal fun open(sealed: String, masterKey: ByteArray): KernelDepositSetting? =
            runCatching { parse(KernelCrypto.openBound(sealed, masterKey, AAD).decodeToString()) }.getOrNull()
    }
}
