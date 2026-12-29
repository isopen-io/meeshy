package me.meeshy.app.session

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.session.PerAccountCache
import org.junit.Test

/**
 * Le branchement de la carte de présence dans la déconnexion (#13774), lu dans le graphe que Hilt a
 * RÉELLEMENT généré pour l'application, pas dans le module seul : le composant racine installe le
 * module de la carte, et la classe qui assemble le `Set<PerAccountCache>` vidé par `SessionTeardown.wipe`
 * appelle la contribution de la carte. Retirer `@IntoSet`, `@InstallIn` ou le module fait tomber ce témoin.
 */
class PresenceTeardownGraphTest {

    private val presenceModule = "me.meeshy.sdk.socket.PresenceMapPersistenceModule"
    private val presenceContribution = "me/meeshy/sdk/socket/PresenceMapPersistenceModule_ProvidePresenceAccountCacheFactory"

    @Test
    fun `the application singleton graph installs the presence map module`() {
        assertThat(SingletonGraph.installedModules()).contains(presenceModule)
    }

    @Test
    fun `the set of per-account caches the session teardown empties is assembled with the presence map`() {
        val assemblers = SingletonGraph.assemblersOf(PerAccountCache::class.java)

        assertThat(assemblers).isNotEmpty()
        assertThat(assemblers.filter { SingletonGraph.references(it, presenceContribution) }).isNotEmpty()
    }
}
