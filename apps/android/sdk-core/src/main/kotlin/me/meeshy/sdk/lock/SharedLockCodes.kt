package me.meeshy.sdk.lock

import me.meeshy.sdk.model.security.SecureRead
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.model.security.VaultCondition

/**
 * Les codes d'avant #20764, communs à tous les comptes de l'appareil, et leur partage : chaque compte passé par l'appareil
 * AVANT ([SharedLockHeirs]) en reçoit une copie, puis ils s'effacent. Un compte arrivé après n'en lit rien et n'en reçoit rien.
 * Sans aucun héritier, ils restent où ils sont, à personne.
 *
 * Tout se fait clé par clé, et une clé commune ne part qu'une fois TOUS les héritiers servis. Tant qu'elle est là, chacun d'eux
 * la lit encore ([AccountLockVault]) et aucun ne l'a levée : une reprise ne ressuscite donc rien, sans marque à tenir. Rien
 * n'écrit plus jamais de code commun.
 */
internal class SharedLockCodes(
    private val store: SecureStore,
    private val heirs: SharedLockHeirs,
) {
    private val moving = Any()

    @Volatile
    private var isGone = false

    @Volatile
    private var named: Set<String>? = null

    /** Ce qui reste de commun ; `null` : on ne sait pas. */
    fun keys(): Set<String>? {
        if (isGone) return emptySet()
        val listed = if (isRecreated(null)) store.keys().takeIf { store.accounts() != null } else store.readableKeys()
        if (listed?.isEmpty() == true) isGone = true
        return listed
    }

    fun keysFor(accountId: String): Set<String>? =
        if (!inherits(accountId)) emptySet()
        else keys()?.filterTo(mutableSetOf()) { !LockKeys.isKernel(it) || accountId in keepersOf(it) }

    fun read(key: String, accountId: String): SecureRead = when {
        isGone || !inherits(accountId) -> SecureRead.Absent
        LockKeys.isKernel(key) && accountId !in keepersOf(key) -> SecureRead.Absent
        else -> held(key, null)
    }

    /** Pas encore comptés, chacun hérite, sauf un compte qu'on sait arrivé après : mieux vaut un verrou de trop. */
    private fun inherits(accountId: String): Boolean =
        heirs.counted()?.let { accountId in it.accounts } ?: !heirs.isLate(accountId) || accountId in kernelNames()

    /** À appeler avant d'ouvrir une session : [arriving] ne doit pas en être. */
    fun countHeirs(arriving: String) {
        if (!isGone && heirs.count() == null) heirs.turnAway(arriving)
    }

    fun countedHeirs(): Set<String> = heirs.counted()?.accounts.orEmpty()

    /** Reste-t-il un code commun que quelqu'un attend ? Sans aucun héritier, plus personne ne l'attend ; dans le doute, oui. */
    fun isAwaited(): Boolean {
        val left = keys() ?: return true
        return left.isNotEmpty() && (heirs.counted()?.accounts?.isEmpty() != true || kernelNames().isNotEmpty())
    }

    /** Écrire chez un compte et lui remettre une copie : jamais entrelacés. */
    fun <T> writing(block: () -> T): T = synchronized(moving, block)

    /** Avant que [accountId] ne retire [key] : les autres gardent la leur. `false` : elle est encore commune, rien ne doit partir. */
    fun settle(key: String, accountId: String): Boolean {
        if (isGone || !inherits(accountId) || held(key, null) == SecureRead.Absent) return true
        return share(key, recipients() ?: return false)
    }

    /** Remet à chaque compte ce qui reste de commun. `false` : il en reste, on réessaiera ; personne à servir, on attend. */
    fun handOver(): Boolean {
        if (isOver()) return true
        heirs.count()
        val recipients = recipients() ?: return false
        FIXED_KEYS.forEach { share(it, recipients) }
        keys()?.sortedBy(LockKeys::isKernel)?.forEach { share(it, recipients) }
        return isOver()
    }

    private fun isOver(): Boolean = (keys()?.isEmpty() == true).also { if (it) heirs.forget() }

    private fun recipients(): Set<String>? {
        if (store.condition() == VaultCondition.SHUT || store.condition() == VaultCondition.DOUBTFUL) return null
        return heirs.including(kernelNames())?.takeIf { it.isNotEmpty() }
    }

    /** Les comptes que le Kernel d'avant nomme. Il n'en gagne plus : une lecture entière suffit. */
    private fun kernelNames(): Set<String> =
        named ?: keys()?.filter(LockKeys::isKernel)?.flatMapTo(mutableSetOf(), ::namesOn)?.also { named = it }.orEmpty()

    private fun share(key: String, recipients: Set<String>): Boolean = writing {
        val copy = when (val read = held(key, null)) {
            SecureRead.Absent -> return@writing true
            is SecureRead.Present -> if (LockKeys.isKernel(key)) LockKeys.KEPT else read.value
            SecureRead.Unreadable -> UNREADABLE_CODE.takeIf { LockKeys.isCode(key) }
        }
        val heirs = if (LockKeys.isKernel(key)) keepersOf(key) else recipients
        val served = copy == null || heirs.all { held(key, it) != SecureRead.Absent || store.put(key, copy, it) }
        if (served) store.remove(key)
        served && held(key, null) == SecureRead.Absent
    }

    /**
     * Les comptes qui rangent ce chat. Rangé avant que le compte ne se retienne, il va au compte ouvert quand les héritiers se
     * comptent, sinon au seul compte de l'appareil. Une valeur qui ne se lit pas ne nomme personne : le chat reste protégé par
     * son code.
     */
    private fun keepersOf(kernelKey: String): Set<String> {
        if (held(kernelKey, null) !is SecureRead.Present) return emptySet()
        return namesOn(kernelKey).ifEmpty { setOfNotNull(heirs.kernelOwner()) }
    }

    private fun namesOn(kernelKey: String): Set<String> =
        (held(kernelKey, null) as? SecureRead.Present)?.value.orEmpty().split(KEEPER_SEPARATOR)
            .filterTo(mutableSetOf()) { it.isNotBlank() && it != LockKeys.KEPT }

    /** Dans un coffre recréé, ce qu'on lit a été écrit depuis. */
    private fun held(key: String, accountId: String?): SecureRead =
        if (isRecreated(accountId)) store.get(key, accountId)?.let(SecureRead::Present) ?: SecureRead.Absent
        else store.read(key, accountId)

    private fun isRecreated(accountId: String?): Boolean =
        store.condition(accountId).let { it == VaultCondition.LOST || it == VaultCondition.DOUBTFUL }

    private companion object {
        const val KEEPER_SEPARATOR = ","

        /** Un code posé que rien ne vérifie plus : le chat reste fermé, comme avant le partage. */
        const val UNREADABLE_CODE = "unreadable"

        /** Ce qui se partage même quand le coffre ne s'énumère plus. */
        val FIXED_KEYS = listOf(LockKeys.MASTER_PIN, LockKeys.attempts(LockKeys.MASTER_PIN), LockKeys.PROTECTED_CODE)
    }
}
