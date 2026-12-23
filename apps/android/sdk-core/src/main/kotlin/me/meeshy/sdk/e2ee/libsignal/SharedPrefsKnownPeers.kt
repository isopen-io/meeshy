package me.meeshy.sdk.e2ee.libsignal

import android.content.Context
import android.content.SharedPreferences
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.core.e2ee.store.E2eeKnownPeers

/**
 * Le registre durable des contacts connus chiffrés (#20181), dans les préférences privées de l'application : UNE entrée par
 * couple compte/contact, donc aucune relecture-réécriture concurrente, et aucune ligne du coffre — vider le coffre, ou perdre
 * la clé Keystore qui le scelle, ne le touche pas. Des identifiants de comptes, rien d'autre. Une fermeture de session le garde.
 */
@Singleton
public class SharedPrefsKnownPeers @Inject constructor(@ApplicationContext context: Context) : E2eeKnownPeers {
    private val prefs: SharedPreferences = context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)

    /** `commit` : écrit AVANT de rendre la main — un processus tué juste après ne rouvre pas la redirection automatique. */
    override fun remember(accountUserId: String, peerUserId: String) {
        if (accountUserId.isBlank() || peerUserId.isBlank() || knows(accountUserId, peerUserId)) return
        prefs.edit().putBoolean(keyOf(accountUserId, peerUserId), true).commit()
    }

    override fun knows(accountUserId: String, peerUserId: String): Boolean = prefs.contains(keyOf(accountUserId, peerUserId))

    private fun keyOf(accountUserId: String, peerUserId: String): String = "${accountUserId.lowercase()}/${peerUserId.lowercase()}"

    private companion object {
        const val FILE_NAME = "meeshy_e2ee_known_peers"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KnownPeersModule {
    @Binds
    fun knownPeers(impl: SharedPrefsKnownPeers): E2eeKnownPeers
}
