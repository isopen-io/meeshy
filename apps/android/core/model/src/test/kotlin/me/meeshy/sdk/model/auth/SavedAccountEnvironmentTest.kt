package me.meeshy.sdk.model.auth

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import org.junit.Test

/** #21245 — un compte enregistré retient son environnement (miroir de `SavedAccountEnvironmentTests`, iOS). */
class SavedAccountEnvironmentTest {

    private val json = Json { ignoreUnknownKeys = true }
    private val serializer = ListSerializer(SavedAccount.serializer())

    private fun account(id: String, origin: String? = ServerEnvironment.PRODUCTION.origin) =
        SavedAccount(id = id, username = id, displayName = null, avatarUrl = null, lastActiveAtMillis = 1L, serverOrigin = origin)

    @Test
    fun `une entree ecrite avant la migration n'a pas d'origine au decodage`() {
        val legacy = """[{"id":"a","username":"a","displayName":null,"avatarUrl":null,"lastActiveAtMillis":1}]"""
        assertThat(json.decodeFromString(serializer, legacy).single().serverOrigin).isNull()
    }

    @Test
    fun `la migration donne l'environnement courant de l'appareil aux comptes sans origine, une fois`() {
        val staging = ServerEnvironment.STAGING.origin
        val migration = SavedAccounts.adoptOrigins(listOf(account("a", origin = null), account("b")), fallbackOrigin = staging)

        assertThat(migration.rewritten).isTrue()
        assertThat(migration.accounts.map { it.serverOrigin }).containsExactly(staging, ServerEnvironment.PRODUCTION.origin).inOrder()
        assertThat(SavedAccounts.adoptOrigins(migration.accounts, fallbackOrigin = "https://ailleurs").rewritten).isFalse()
    }

    @Test
    fun `un repli de production est adopte`() {
        val migration = SavedAccounts.adoptOrigins(listOf(account("a", origin = null)), fallbackOrigin = ServerEnvironment.PRODUCTION.origin)
        assertThat(migration.accounts.single().serverOrigin).isEqualTo(ServerEnvironment.PRODUCTION.origin)
    }

    @Test
    fun `un repli personnalise ou local laisse l'origine inconnue`() {
        listOf("https://gate.exemple.org", ServerEnvironment.LOCALHOST.origin).forEach { fallback ->
            val migration = SavedAccounts.adoptOrigins(listOf(account("a", origin = null)), fallbackOrigin = fallback)
            assertThat(migration.accounts.single().serverOrigin).isNull()
        }
    }

    @Test
    fun `un compte d'origine inconnue n'est pas de production et ne porte aucune puce`() {
        assertThat(account("u", origin = null).isProduction).isFalse()
        assertThat(account("u", origin = null).environmentLabel).isNull()
    }

    @Test
    fun `l'origine survit a un aller-retour JSON`() {
        val encoded = json.encodeToString(serializer, listOf(account("a", ServerEnvironment.STAGING.origin)))
        assertThat(json.decodeFromString(serializer, encoded).single().serverOrigin).isEqualTo(ServerEnvironment.STAGING.origin)
    }

    @Test
    fun `une origine connue se resout vers son environnement, une autre vers un serveur personnalise`() {
        assertThat(ServerEnvironment.resolving(ServerEnvironment.STAGING.origin)).isEqualTo(ResolvedOrigin(ServerEnvironment.STAGING, null))
        assertThat(ServerEnvironment.resolving("https://gate.exemple.org")).isEqualTo(ResolvedOrigin(ServerEnvironment.CUSTOM, "https://gate.exemple.org"))
    }

    @Test
    fun `la production ne porte aucune puce, les autres disent leur environnement`() {
        assertThat(account("p").isProduction).isTrue()
        assertThat(account("p").environmentLabel).isNull()
        assertThat(account("s", ServerEnvironment.STAGING.origin).environmentLabel).isEqualTo("Staging")
        assertThat(account("l", ServerEnvironment.LOCALHOST.origin).environmentLabel).isEqualTo("Localhost")
        assertThat(account("c", "https://gate.exemple.org").environmentLabel).isEqualTo("gate.exemple.org")
        assertThat(account("s", ServerEnvironment.STAGING.origin).isProduction).isFalse()
    }

    @Test
    fun `un compte rafraichi a l'ouverture prend l'origine de la session ouverte`() {
        val refreshed = SavedAccounts.opened(
            accounts = listOf(account("a", ServerEnvironment.PRODUCTION.origin)),
            id = "a", username = "a", displayName = "A", avatarUrl = null,
            nowMillis = 9L, keepsSession = null, serverOrigin = ServerEnvironment.STAGING.origin,
        )
        assertThat(refreshed.single().serverOrigin).isEqualTo(ServerEnvironment.STAGING.origin)
        assertThat(refreshed.single().lastActiveAtMillis).isEqualTo(9L)
        assertThat(refreshed.single().keepsSession).isTrue()
    }
}
