package me.meeshy.sdk.lock

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.onboarding.OnboardingSettledStore

/** À qui vont les codes communs d'avant #20764 ; [kernelOwner] reçoit les chats du Kernel rangés sans nom. */
data class LockHeirs(val accounts: Set<String>, val kernelOwner: String?)

/** Ce que l'appareil retient d'un lancement à l'autre. */
interface LockHeirsMemory {
    fun read(): LockHeirs?
    fun keep(heirs: LockHeirs)
    fun forget()
}

/** Les comptes passés par l'appareil, retirés depuis compris. */
fun interface AccountTraces {
    fun ids(): Set<String>
}

/**
 * Deux registres rangés par identifiant de compte, qu'aucune déconnexion ni aucun retrait n'efface : l'accueil déjà réglé, et
 * les conversations dont le mode de chiffrement est connu (écrit dès que la liste se charge).
 */
class DeviceAccountTraces @Inject constructor(
    private val onboarding: OnboardingSettledStore,
    private val regimes: EndToEndRegimeLedger,
) : AccountTraces {
    override fun ids(): Set<String> = onboarding.accounts() + regimes.accounts()
}

/**
 * Les héritiers des codes communs, comptés UNE fois, avant qu'un compte puisse s'ouvrir, et retenus : un compte arrivé après
 * n'en est jamais (#20764). Tant que la liste des comptes ne se lit pas, ils ne sont pas comptés.
 */
internal class SharedLockHeirs(
    private val memory: LockHeirsMemory,
    private val account: OpenAccount,
    private val known: KnownAccounts,
    private val traces: AccountTraces,
) {
    @Volatile
    private var kept: LockHeirs? = null

    fun counted(): LockHeirs? = kept ?: memory.read()?.also { kept = it }

    @Synchronized
    fun count(): LockHeirs? = counted() ?: known.ids()?.let { listed ->
        val open = account.id
        val ids = listed + traces.ids() + listOfNotNull(open)
        keep(LockHeirs(ids, kernelOwner = open ?: ids.singleOrNull()))
    }

    /** Un compte que le Kernel d'avant nomme était là avant : il s'ajoute, même lu après le comptage. */
    @Synchronized
    fun including(named: Set<String>): Set<String>? {
        val heirs = count() ?: return null
        if (heirs.accounts.containsAll(named)) return heirs.accounts
        return keep(heirs.copy(accounts = heirs.accounts + named)).accounts
    }

    @Synchronized
    fun forget() = memory.forget()

    private fun keep(heirs: LockHeirs): LockHeirs = heirs.also {
        memory.keep(it)
        kept = it
    }
}

/** Volatile, pour les témoins et les aperçus. */
class InMemoryLockHeirs : LockHeirsMemory {
    private var heirs: LockHeirs? = null
    override fun read(): LockHeirs? = heirs
    override fun keep(heirs: LockHeirs) {
        this.heirs = heirs
    }

    override fun forget() {
        heirs = null
    }
}

class SharedPrefsLockHeirs @Inject constructor(@ApplicationContext context: Context) : LockHeirsMemory {
    private val prefs = context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)

    override fun read(): LockHeirs? =
        prefs.getStringSet(ACCOUNTS, null)?.let { LockHeirs(it.toSet(), prefs.getString(KERNEL_OWNER, null)) }

    /** Écrit avant de rendre la main : un compte qui s'ouvre ensuite ne doit jamais y entrer. */
    override fun keep(heirs: LockHeirs) {
        prefs.edit().putStringSet(ACCOUNTS, heirs.accounts).putString(KERNEL_OWNER, heirs.kernelOwner).commit()
    }

    override fun forget() {
        if (prefs.contains(ACCOUNTS)) prefs.edit().clear().apply()
    }

    private companion object {
        const val FILE_NAME = "meeshy_shared_lock_heirs"
        const val ACCOUNTS = "accounts"
        const val KERNEL_OWNER = "kernel_owner"
    }
}
