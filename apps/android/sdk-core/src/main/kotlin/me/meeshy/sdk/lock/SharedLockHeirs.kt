package me.meeshy.sdk.lock

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import me.meeshy.sdk.auth.SavedAccountsStore
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.onboarding.OnboardingSettledStore

/** À qui vont les codes communs d'avant #20764 ; [kernelOwner] reçoit les chats du Kernel rangés sans nom. */
data class LockHeirs(val accounts: Set<String>, val kernelOwner: String?)

/** Ce que l'appareil retient d'un lancement à l'autre. */
interface LockHeirsMemory {
    fun read(): LockHeirs?

    /** `false` : rien n'est retenu, ils ne sont pas comptés. */
    fun keep(heirs: LockHeirs): Boolean

    /** Les comptes arrivés après, retenus quand le comptage n'a pas pu se faire avant eux. */
    fun latecomers(): Set<String>
    fun keepLatecomers(ids: Set<String>)
    fun forget()
}

/** Les comptes passés par l'appareil, retirés depuis compris. */
fun interface AccountTraces {
    fun ids(): Set<String>
}

/**
 * Deux registres rangés par identifiant de compte, qu'aucune déconnexion ni aucun retrait n'efface : l'accueil déjà réglé, et
 * les conversations dont le mode de chiffrement est connu (écrit dès que la liste se charge). Et ce qui se lit de la liste des
 * comptes, même quand elle ne suffit pas à compter ([KnownAccounts]).
 */
class DeviceAccountTraces @Inject constructor(
    private val onboarding: OnboardingSettledStore,
    private val regimes: EndToEndRegimeLedger,
    private val savedAccounts: SavedAccountsStore,
) : AccountTraces {
    override fun ids(): Set<String> =
        savedAccounts.accounts.value.mapTo(mutableSetOf()) { it.id } + onboarding.accounts() + regimes.accounts()
}

/**
 * Les héritiers des codes communs, comptés UNE fois, avant qu'un compte puisse s'ouvrir, et retenus : un compte arrivé après
 * n'en est jamais (#20764). Tant que la liste des comptes ne se lit pas, ou que leur nom ne s'écrit pas, ils ne sont pas comptés.
 */
internal class SharedLockHeirs(
    private val memory: LockHeirsMemory,
    private val account: OpenAccount,
    private val known: KnownAccounts,
    private val traces: AccountTraces,
) {
    private val atLaunch: LockHeirs? by lazy(memory::read)
    private val lateAtLaunch: Set<String> by lazy(memory::latecomers)

    @Volatile
    private var kept: LockHeirs? = null

    @Volatile
    private var late: Set<String>? = null

    fun counted(): LockHeirs? = kept ?: atLaunch

    fun isLate(accountId: String): Boolean = accountId in latecomers()

    private fun latecomers(): Set<String> = late ?: lateAtLaunch

    @Synchronized
    fun count(): LockHeirs? = counted() ?: known.ids()?.let { listed ->
        val open = account.id?.takeUnless(::isLate)
        val ids = listed + traces.ids() + listOfNotNull(open) - latecomers()
        keep(LockHeirs(ids, kernelOwner = open ?: ids.singleOrNull()))
    }

    /** [arriving] s'ouvre alors que le comptage échoue : si rien ne dit qu'il était déjà là, il n'en sera jamais. */
    @Synchronized
    fun turnAway(arriving: String) {
        if (arriving == account.id || isLate(arriving) || arriving in traces.ids()) return
        late = latecomers() + arriving
        memory.keepLatecomers(latecomers())
    }

    /** À qui vont les chats du Kernel rangés sans nom. */
    fun kernelOwner(): String? {
        val heirs = counted() ?: return account.id?.takeUnless(::isLate) ?: known.ids()?.singleOrNull()
        return heirs.kernelOwner
    }

    /** Un compte que le Kernel d'avant nomme était là avant : il s'ajoute, même lu après le comptage. */
    @Synchronized
    fun including(named: Set<String>): Set<String>? {
        val heirs = count() ?: return null
        if (heirs.accounts.containsAll(named)) return heirs.accounts
        return keep(heirs.copy(accounts = heirs.accounts + named))?.accounts
    }

    @Synchronized
    fun forget() = memory.forget()

    private fun keep(heirs: LockHeirs): LockHeirs? = heirs.takeIf(memory::keep)?.also { kept = it }
}

/** Volatile, pour les témoins et les aperçus. */
class InMemoryLockHeirs : LockHeirsMemory {
    private var heirs: LockHeirs? = null
    private var late: Set<String> = emptySet()

    override fun read(): LockHeirs? = heirs
    override fun keep(heirs: LockHeirs): Boolean = true.also { this.heirs = heirs }
    override fun latecomers(): Set<String> = late
    override fun keepLatecomers(ids: Set<String>) {
        late = ids
    }

    override fun forget() {
        heirs = null
        late = emptySet()
    }
}

class SharedPrefsLockHeirs @Inject constructor(@ApplicationContext context: Context) : LockHeirsMemory {
    private val prefs = context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)

    override fun read(): LockHeirs? =
        prefs.getStringSet(ACCOUNTS, null)?.let { LockHeirs(it.toSet(), prefs.getString(KERNEL_OWNER, null)) }

    /** Écrit avant de rendre la main : un compte qui s'ouvre ensuite ne doit jamais y entrer. */
    override fun keep(heirs: LockHeirs): Boolean =
        prefs.edit().putStringSet(ACCOUNTS, heirs.accounts).putString(KERNEL_OWNER, heirs.kernelOwner).commit()

    override fun latecomers(): Set<String> = prefs.getStringSet(LATECOMERS, null)?.toSet().orEmpty()

    override fun keepLatecomers(ids: Set<String>) {
        prefs.edit().putStringSet(LATECOMERS, ids).commit()
    }

    override fun forget() {
        if (prefs.contains(ACCOUNTS) || prefs.contains(LATECOMERS)) prefs.edit().clear().apply()
    }

    private companion object {
        const val FILE_NAME = "meeshy_shared_lock_heirs"
        const val ACCOUNTS = "accounts"
        const val KERNEL_OWNER = "kernel_owner"
        const val LATECOMERS = "latecomers"
    }
}
