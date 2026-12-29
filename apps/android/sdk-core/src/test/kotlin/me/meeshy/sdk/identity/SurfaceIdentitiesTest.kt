package me.meeshy.sdk.identity

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.decodeFromString
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MessagesApiResponse
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.model.identityRef
import me.meeshy.sdk.model.sync.SyncResponse
import me.meeshy.sdk.model.sync.SyncThreadWindow
import me.meeshy.sdk.net.ConditionalResult
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.net.api.listConditionalResult
import org.junit.Test

/**
 * #26651 — une page de messages, du fil ou de commentaires lue avec ses personnes réduites rend EXACTEMENT ce que la passerelle
 * sert entier, quoi qu'il arrive à la route d'identités. Sur les pages que la passerelle sérialise, à travers l'assemblage HTTP
 * de production.
 */
class SurfaceIdentitiesTest {

    private inline fun <reified T> recorded(page: String): T =
        MeeshyApi.json.decodeFromString<T>(ReducedIdentitiesGateway.recorded(page))

    private val wholeMessages = recorded<ApiResponse<List<ApiMessage>>>("messages.whole")
    private val wholeFeed = recorded<ApiResponse<List<ApiPost>>>("feed.whole")
    private val wholeComments = recorded<ApiResponse<List<ApiPostComment>>>("comments.whole")

    private fun bench(gateway: ReducedIdentitiesGateway, announce: Boolean = true, block: suspend (ReducedIdentitiesBench) -> Unit) = runTest {
        ReducedIdentitiesBench(gateway, announce).use { block(it) }
    }

    private suspend fun ReducedIdentitiesBench.messages() =
        identities.messages { api.service(MessageApi::class.java).list(CONVERSATION, limit = 20) }

    private suspend fun ReducedIdentitiesBench.feed() = identities.posts { api.service(PostApi::class.java).getFeed(null, 30) }

    private suspend fun ReducedIdentitiesBench.comments() =
        identities.comments { api.service(PostApi::class.java).getComments(POST, null, 20, 2) }

    private fun ReducedIdentitiesGateway.announced(): List<List<String>> = pages.map { it.surfaces }

    @Test
    fun `des auteurs inconnus se demandent en une requete, une seule fois, et la page est celle que la passerelle sert entiere`() =
        bench(ReducedIdentitiesGateway()) { bench ->
            val first = bench.messages()
            val second = bench.messages()

            assertThat(first).isEqualTo(wholeMessages)
            assertThat(second).isEqualTo(wholeMessages)
            assertThat(bench.gateway.identityLookups).containsExactly(listOf(ReducedIdentitiesGateway.AWA, ReducedIdentitiesGateway.BOB))
            assertThat(bench.gateway.announced()).containsExactly(listOf("identity-ref-messages"), listOf("identity-ref-messages"))
        }

    @Test
    fun `le fil et les commentaires se completent de meme, source republiee et reponses en apercu comprises`() =
        bench(ReducedIdentitiesGateway()) { bench ->
            assertThat(bench.feed().data).isEqualTo(wholeFeed.data)
            assertThat(bench.comments()).isEqualTo(wholeComments)

            assertThat(bench.gateway.announced()).containsExactly(listOf("identity-ref-feed"), listOf("identity-ref-comments")).inOrder()
        }

    @Test
    fun `quelqu'un deja vu dans le fil ne se redemande pas dans une conversation`() =
        bench(ReducedIdentitiesGateway()) { bench ->
            bench.feed()

            assertThat(bench.messages()).isEqualTo(wholeMessages)
            assertThat(bench.gateway.identityLookups).hasSize(1)
        }

    @Test
    fun `une page de messages a curseurs garde ses curseurs, une fenetre validee son validateur`() =
        bench(ReducedIdentitiesGateway()) { bench ->
            val api = bench.api.service(MessageApi::class.java)

            val page = bench.identities.messagePage { api.listAfter(CONVERSATION, "2026-12-27T09:00:00.000Z", 50) }
            val window = bench.identities.messageWindow { api.listConditionalResult(CONVERSATION, null) } as ConditionalResult.Fresh
            val again = bench.identities.messageWindow { api.listConditionalResult(CONVERSATION, window.etag) }

            assertThat(page).isEqualTo(recorded<MessagesApiResponse>("messages.whole"))
            assertThat(window.data).isEqualTo(wholeMessages.data)
            assertThat(window.etag).isNotEmpty()
            assertThat(again).isEqualTo(ConditionalResult.NotModified)
        }

    @Test
    fun `une fenetre completee garde la question a laquelle la passerelle a repondu`() =
        bench(ReducedIdentitiesGateway()) { bench ->
            val asked = mapOf("languages" to "fr,en")
            val served = recorded<ApiResponse<List<ApiMessage>>>("messages.reduced").data.orEmpty()

            val window = bench.identities.messageWindow {
                ConditionalResult.Fresh(data = served, pagination = null, etag = "\"page\"", asked = asked)
            } as ConditionalResult.Fresh

            assertThat(window.data).isEqualTo(wholeMessages.data)
            assertThat(window.asked).isEqualTo(asked)
        }

    @Test
    fun `une passerelle qui ignore l'annonce sert la page entiere, lue telle quelle en une requete`() =
        bench(ReducedIdentitiesGateway(olderServer = true)) { bench ->
            assertThat(bench.messages()).isEqualTo(wholeMessages)
            assertThat(bench.feed().data).isEqualTo(wholeFeed.data)
            assertThat(bench.comments()).isEqualTo(wholeComments)

            assertThat(bench.gateway.pages).hasSize(3)
            assertThat(bench.gateway.identityLookups).isEmpty()
        }

    @Test
    fun `un budget d'identites epuise ou indisponible fait relire la meme page sans l'annonce, jamais un nom vide`() {
        listOf(429 to "IDENTITY_LOOKUP_BUDGET_EXCEEDED", 503 to "IDENTITY_LOOKUP_BUDGET_UNAVAILABLE").forEach { (status, code) ->
            bench(ReducedIdentitiesGateway { ReducedIdentitiesGateway.refusal(status, code) }) { bench ->
                assertThat(bench.messages()).isEqualTo(wholeMessages)
                assertThat(bench.comments()).isEqualTo(wholeComments)

                assertThat(bench.gateway.announced())
                    .containsExactly(listOf("identity-ref-messages"), emptyList<String>(), listOf("identity-ref-comments"), emptyList<String>())
                    .inOrder()
                assertThat(bench.gateway.pages.map { it.path }.distinct()).hasSize(2)
            }
        }
    }

    @Test
    fun `une personne absente de la reponse d'identites fait relire la page entiere`() =
        bench(ReducedIdentitiesGateway { ids -> ReducedIdentitiesGateway.identitiesOf(ids - ReducedIdentitiesGateway.BOB) }) { bench ->
            assertThat(bench.feed().data).isEqualTo(wholeFeed.data)

            assertThat(bench.gateway.announced()).containsExactly(listOf("identity-ref-feed"), emptyList<String>()).inOrder()
        }

    @Test
    fun `un ancien nom ne remplace jamais celui que la page entiere sert`() {
        val renamed = KnownPerson.of(ReducedIdentitiesGateway.AWA, "Ancien nom", "ancien", null, null, "version-d-avant")
        val unchanged = KnownPerson.of(ReducedIdentitiesGateway.BOB, "Bob", "bob", null, null, "4119324dc53f551e")

        bench(ReducedIdentitiesGateway()) { bench ->
            bench.store.remember(listOf(renamed, unchanged))
            assertThat(bench.messages()).isEqualTo(wholeMessages)
            assertThat(bench.gateway.identityLookups).containsExactly(listOf(ReducedIdentitiesGateway.AWA))
        }
        bench(ReducedIdentitiesGateway { ReducedIdentitiesGateway.refusal(429, "IDENTITY_LOOKUP_BUDGET_EXCEEDED") }) { bench ->
            bench.store.remember(listOf(renamed, unchanged))
            assertThat(bench.messages()).isEqualTo(wholeMessages)
            assertThat(bench.gateway.announced()).containsExactly(listOf("identity-ref-messages"), emptyList<String>()).inOrder()
        }
    }

    @Test
    fun `quelqu'un dont l'appareil n'a qu'un ancien nom et que la reponse d'identites omet fait relire la page entiere`() {
        val renamed = KnownPerson.of(ReducedIdentitiesGateway.AWA, "Ancien nom", "ancien", null, null, "version-d-avant")

        bench(ReducedIdentitiesGateway { ids -> ReducedIdentitiesGateway.identitiesOf(ids - ReducedIdentitiesGateway.AWA) }) { bench ->
            bench.store.remember(listOf(renamed))

            assertThat(bench.messages()).isEqualTo(wholeMessages)
            assertThat(bench.gateway.announced()).containsExactly(listOf("identity-ref-messages"), emptyList<String>()).inOrder()
        }
    }

    @Test
    fun `une photo et un contour retires ne reviennent pas d'une entree gardee sans version`() {
        val ring = ServedProfileDecorItem(pack = "ember", item = "aurora")
        val beforeVersions = KnownPerson.of(ReducedIdentitiesGateway.BOB, "Bob", "bob", "https://cdn.example/retiree.jpg", ring, null)

        bench(ReducedIdentitiesGateway()) { bench ->
            bench.store.remember(listOf(beforeVersions))

            assertThat(bench.messages()).isEqualTo(wholeMessages)
            assertThat(bench.feed().data).isEqualTo(wholeFeed.data)
        }
    }

    @Test
    fun `un surnom de conversation n'apprend rien au cache, l'auteur d'une publication si`() =
        bench(ReducedIdentitiesGateway(olderServer = true)) { bench ->
            bench.messages()
            assertThat(bench.store.person(ReducedIdentitiesGateway.BOB)).isNull()

            bench.feed()
            assertThat(bench.store.person(ReducedIdentitiesGateway.BOB)?.name).isEqualTo("Bob")
        }

    @Test
    fun `l'annonce coupee rend les requetes d'avant`() =
        bench(ReducedIdentitiesGateway(), announce = false) { bench ->
            assertThat(bench.messages()).isEqualTo(wholeMessages)
            assertThat(bench.feed().data).isEqualTo(wholeFeed.data)

            assertThat(bench.gateway.announced()).containsExactly(emptyList<String>(), emptyList<String>())
        }

    @Test
    fun `une page reduite sans avoir ete demandee est un echec, jamais une liste sans noms`() =
        bench(ReducedIdentitiesGateway { ReducedIdentitiesGateway.refusal(429, "IDENTITY_LOOKUP_BUDGET_EXCEEDED") }) { bench ->
            val reduced = recorded<ApiResponse<List<ApiPost>>>("feed.reduced")

            val failure = runCatching { bench.identities.posts { reduced } }.exceptionOrNull()

            assertThat(failure).isInstanceOf(IOException::class.java)
        }

    private fun joined(vararg authors: Pair<String, ApiMessage>) = ConditionalResult.Fresh(
        data = SyncResponse(windows = authors.associate { (id, message) -> id to SyncThreadWindow(listOf(message), etag = "w-$id") }),
        pagination = null,
        etag = "\"sync\"",
        asked = mapOf("languages" to "fr"),
    )

    private fun reducedMessage(account: String) = recorded<ApiResponse<List<ApiMessage>>>("messages.reduced").data.orEmpty()
        .first { it.sender?.userId == account && it.sender?.identityRef != null }

    @Test
    fun `les fenetres jointes a la liste se completent ensemble, validateurs et langues gardes`() =
        bench(ReducedIdentitiesGateway()) { bench ->
            val served = bench.identities.joinedWindows {
                joined("c1" to reducedMessage(ReducedIdentitiesGateway.AWA), "c2" to reducedMessage(ReducedIdentitiesGateway.BOB))
            } as ConditionalResult.Fresh

            assertThat(served.data.windows.mapValues { it.value.messages.single().sender?.displayName }).containsExactly("c1", "Awa", "c2", "Bob")
            assertThat(served.data.windows.getValue("c1").etag).isEqualTo("w-c1")
            assertThat(served.asked).containsExactly("languages", "fr")
            assertThat(bench.gateway.identityLookups).containsExactly(listOf(ReducedIdentitiesGateway.AWA, ReducedIdentitiesGateway.BOB))
        }

    @Test
    fun `une fenetre dont un auteur manque est ecartee, les autres restent et la liste n'est pas redemandee`() =
        bench(ReducedIdentitiesGateway { ids -> ReducedIdentitiesGateway.identitiesOf(ids - ReducedIdentitiesGateway.AWA) }) { bench ->
            var reads = 0
            val served = bench.identities.joinedWindows {
                reads += 1
                joined("c1" to reducedMessage(ReducedIdentitiesGateway.AWA), "c2" to reducedMessage(ReducedIdentitiesGateway.BOB))
            } as ConditionalResult.Fresh

            assertThat(served.data.windows.keys).containsExactly("c2")
            assertThat(reads).isEqualTo(1)
        }

    private companion object {
        const val CONVERSATION = "507f1f77bcf86cd799439101"
        const val POST = "000000000000000000000a01"
    }
}
