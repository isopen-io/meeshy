package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.auth.ServerEnvironment
import me.meeshy.sdk.model.auth.ServerEnvironmentResolver
import me.meeshy.sdk.model.security.InMemorySecureStore
import org.junit.Test

/** #21245 — endormir le compte actif garde sa session ; la reprendre ne demande aucun mot de passe. */
class DormantSessionTokenStoreTest {

    private fun stores(): List<TokenStore> = listOf(InMemoryTokenStore(), EncryptedTokenStore(InMemorySecureStore()))

    @Test
    fun `endormir puis reprendre un compte rend ses jetons, sans melange avec l'autre`() = stores().forEach { store ->
        store.userId = "A"
        store.jwt = "ja"
        store.sessionToken = "sa"
        store.detach()
        assertThat(store.isAuthenticated).isFalse()
        assertThat(store.tokensOf("A")).isEqualTo(AccountTokens("ja", "sa"))

        store.userId = "B"
        store.jwt = "jb"
        store.detach()

        assertThat(store.activate("A")).isTrue()
        assertThat(store.userId).isEqualTo("A")
        assertThat(store.jwt).isEqualTo("ja")
        assertThat(store.tokensOf("B")).isEqualTo(AccountTokens("jb", null))
    }

    @Test
    fun `un compte sans session ne s'active pas`() = stores().forEach { store ->
        assertThat(store.activate("ghost")).isFalse()
        assertThat(store.userId).isNull()
    }

    @Test
    fun `fermer une session endormie ne touche jamais le compte actif`() = stores().forEach { store ->
        store.userId = "A"
        store.jwt = "ja"
        store.detach()
        store.userId = "B"
        store.jwt = "jb"

        store.forgetDormant("B")
        store.forgetDormant("A")

        assertThat(store.jwt).isEqualTo("jb")
        assertThat(store.tokensOf("A")).isNull()
    }

    @Test
    fun `appliquer l'origine d'un compte choisit son environnement`() {
        val env = InMemoryServerEnvironmentStore()
        env.applyServerOrigin(ServerEnvironment.STAGING.origin)
        assertThat(env.selectedEnvironment).isEqualTo(ServerEnvironment.STAGING)

        env.applyServerOrigin("https://gate.exemple.org")
        assertThat(env.selectedEnvironment).isEqualTo(ServerEnvironment.CUSTOM)
        assertThat(ServerEnvironmentResolver.apiBaseUrl(env.selectedEnvironment, env.customHost))
            .isEqualTo("https://gate.exemple.org/api/v1")
    }

    @Test
    fun `la configuration dit l'origine du serveur qu'elle joint`() {
        assertThat(MeeshyConfig.STAGING.serverOrigin).isEqualTo(ServerEnvironment.STAGING.origin)
        assertThat(MeeshyConfig().serverOrigin).isEqualTo(ServerEnvironment.PRODUCTION.origin)
    }
}
