package me.meeshy.sdk.identity

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.model.identity.PersonIdentity
import org.junit.Test

class ConversationIdentitiesTest {

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    private fun row(id: String, vararg people: Pair<String, String>) = json.decodeFromString(
        ApiConversation.serializer(),
        """{"id":"$id","participants":[${people.joinToString(",") { (u, v) ->
            """{"id":"p$u","userId":"$u","user":{"id":"$u","identityVersion":"$v"}}"""
        }}]}""",
    )

    private fun identity(id: String, version: String) =
        PersonIdentity(id = id, username = "user$id", displayName = "Nom $id", avatar = null, identityVersion = version)

    private class Gateway(private val answer: suspend (List<String>) -> List<PersonIdentity>?) {
        val calls = mutableListOf<List<String>>()
        suspend fun fetch(ids: List<String>): List<PersonIdentity>? { calls += ids; return answer(ids) }
    }

    private fun TestScope.subject(gateway: Gateway, store: KnownPeopleStore = KnownPeopleStore(null, backgroundScope)) =
        store to KnownPeopleConversationIdentities(
            store = store,
            resolver = IdentityRefResolver(gateway::fetch, store, backgroundScope),
            taggedListApi = null,
            announce = { true },
        )

    @Test
    fun `les personnes reduites se completent depuis la route d'identites, puis depuis le cache sans requete`() = runTest {
        val gateway = Gateway { ids -> ids.map { identity(it, "v-$it") } }
        val (_, identities) = subject(gateway)
        val page = listOf(row("c1", "u1" to "v-u1", "u2" to "v-u2"), row("c2", "u1" to "v-u1"))

        val first = identities.hydrate(page)
        val second = identities.hydrate(page)

        assertThat(first?.flatMap { c -> c.participants.map { it.displayName } }).containsExactly("Nom u1", "Nom u2", "Nom u1").inOrder()
        assertThat(second).isEqualTo(first)
        assertThat(gateway.calls).containsExactly(listOf("u1", "u2"))
    }

    @Test
    fun `les identites se demandent par lots de cent`() = runTest {
        val gateway = Gateway { ids -> ids.map { identity(it, "v") } }
        val (_, identities) = subject(gateway)
        val people = (1..250).map { "u$it" to "v" }.toTypedArray()

        identities.hydrate(listOf(row("c1", *people)))

        assertThat(gateway.calls.map { it.size }).containsExactly(100, 100, 50)
    }

    @Test
    fun `deux demandes concurrentes pour une meme personne ne font qu'une requete`() = runTest(StandardTestDispatcher()) {
        val release = CompletableDeferred<Unit>()
        val gateway = Gateway { ids -> release.await(); ids.map { identity(it, "v") } }
        val (_, identities) = subject(gateway)

        val a = async { identities.hydrate(listOf(row("c1", "u1" to "v"))) }
        val b = async { identities.hydrate(listOf(row("c2", "u1" to "v"))) }
        runCurrent()
        release.complete(Unit)

        assertThat(a.await()?.single()?.participants?.single()?.displayName).isEqualTo("Nom u1")
        assertThat(b.await()?.single()?.participants?.single()?.displayName).isEqualTo("Nom u1")
        assertThat(gateway.calls).hasSize(1)
    }

    @Test
    fun `un echec de la route laisse le cache intact et dit que la page ne se complete pas`() = runTest {
        val gateway = Gateway { null }
        val store = KnownPeopleStore(null, backgroundScope)
        store.remember(listOf(KnownPerson.of("u1", "Ada", "ada", null, null, "v-old")))
        val (_, identities) = subject(gateway, store)

        val result = identities.hydrate(listOf(row("c1", "u1" to "v-new", "u2" to "v")))

        assertThat(result).isNull()
        assertThat(store.person("u1")?.name).isEqualTo("Ada")
        assertThat(store.person("u1")?.identityVersion).isEqualTo("v-old")
    }

    @Test
    fun `une page servie entiere apprend ses personnes au cache sans rien demander`() = runTest {
        val gateway = Gateway { error("aucune requete attendue") }
        val (store, identities) = subject(gateway)
        val whole = json.decodeFromString(
            ApiConversation.serializer(),
            """{"id":"c1","participants":[{"id":"p1","userId":"u1","displayName":"Ada",
                "user":{"id":"u1","username":"ada","displayName":"Ada","avatar":"https://a/1.jpg","identityVersion":"v1"}}]}""",
        )

        val result = identities.hydrate(listOf(whole))

        assertThat(result).containsExactly(whole)
        assertThat(store.person("u1")?.identityVersion).isEqualTo("v1")
        assertThat(gateway.calls).isEmpty()
    }
}
