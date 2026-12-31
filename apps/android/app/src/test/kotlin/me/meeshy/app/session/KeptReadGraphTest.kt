package me.meeshy.app.session

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.net.HttpClientContributor
import me.meeshy.sdk.net.KeptReadMemory
import me.meeshy.sdk.session.PerAccountCache
import org.junit.Test
import javax.inject.Singleton

/**
 * Les lectures gardées (#26655) dans le graphe que Hilt a RÉELLEMENT généré pour l'application : le client HTTP partagé
 * s'assemble avec elles, la déconnexion les vide, et c'est la même mémoire des deux côtés. Retirer un module, un `@IntoSet`
 * ou le `@Singleton` fait tomber ces témoins.
 */
class KeptReadGraphTest {

    private val mounting = "me.meeshy.sdk.net.KeptReadModule"
    private val emptying = "me.meeshy.sdk.session.KeptReadAccountCacheModule"

    @Test
    fun `the application singleton graph installs the kept reads and their wipe`() {
        assertThat(SingletonGraph.installedModules()).containsAtLeast(mounting, emptying)
    }

    @Test
    fun `the shared http client is assembled with the kept reads`() {
        val assemblers = SingletonGraph.assemblersOf(HttpClientContributor::class.java)

        assertThat(assemblers).isNotEmpty()
        assertThat(
            assemblers.filter { SingletonGraph.references(it, "me/meeshy/sdk/net/KeptReadModule_ProvidesKeptReadContributorFactory") },
        ).isNotEmpty()
    }

    @Test
    fun `the session teardown empties the kept reads`() {
        val assemblers = SingletonGraph.assemblersOf(PerAccountCache::class.java)

        assertThat(assemblers).isNotEmpty()
        assertThat(
            assemblers.filter {
                SingletonGraph.references(it, "me/meeshy/sdk/session/KeptReadAccountCacheModule_ProvideKeptReadAccountCacheFactory")
            },
        ).isNotEmpty()
    }

    @Test
    fun `the memory the client fills is the one the teardown empties`() {
        val providers = Class.forName(mounting).declaredMethods.filter { it.returnType == KeptReadMemory::class.java }

        assertThat(providers.map { it.isAnnotationPresent(Singleton::class.java) }).containsExactly(true)
    }
}
