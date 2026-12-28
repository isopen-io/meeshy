package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.identity.ReducedIdentitiesBench
import me.meeshy.sdk.identity.ReducedIdentitiesGateway
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.net.api.MessageApi
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #26651 — un fil lu avec ses auteurs réduits s'écrit dans Room avec leurs noms, photos et contours : de l'assemblage HTTP de
 * production jusqu'à la base, sur la page que la passerelle sérialise (deux comptes, un surnom de groupe, un invité).
 */
@RunWith(RobolectricTestRunner::class)
class MessageIdentityRefReadsTest {

    private fun onThread(gateway: ReducedIdentitiesGateway, block: suspend (MessageHistoryReader, ReducedIdentitiesBench) -> Unit) =
        runHarnessTest { harness ->
            ReducedIdentitiesBench(gateway).use { bench ->
                val history = MessageHistoryReader(
                    bench.api.service(MessageApi::class.java),
                    harness.database, harness.database.messageDao(), harness.database.syncMetaDao(), harness.clock,
                    identities = bench.identities,
                )
                block(history, bench)
            }
        }

    private suspend fun MessageHistoryReader.cachedSenders(): List<Triple<String?, String?, String?>> =
        recentMessages(CONVERSATION).map { it.message.named() }

    private fun ApiMessage.named() = Triple(id, sender?.displayName, sender?.avatar)

    private fun ReducedIdentitiesGateway.surfaces(): List<List<String>> = pages.map { it.surfaces }

    @Test
    fun `ouvrir un fil ecrit ses auteurs complets, le rouvrir ne coute qu'un 304`() = onThread(ReducedIdentitiesGateway()) { history, bench ->
        history.refresh(CONVERSATION)
        val opened = history.cachedSenders()
        history.refresh(CONVERSATION)

        assertThat(opened).containsExactlyElementsIn(SENDERS).inOrder()
        assertThat(history.cachedSenders()).isEqualTo(opened)
        assertThat(bench.gateway.identityLookups).hasSize(1)
        assertThat(bench.gateway.surfaces()).containsExactly(listOf("identity-ref-messages"), listOf("identity-ref-messages"))
        assertThat(bench.gateway.pages.map { it.validator != null }).containsExactly(false, true).inOrder()
    }

    @Test
    fun `l'historique, l'ancrage, l'apercu et la relecture d'un message annoncent la meme surface`() =
        onThread(ReducedIdentitiesGateway()) { history, bench ->
            history.refresh(CONVERSATION)
            history.loadOlder(CONVERSATION)
            history.readBack(CONVERSATION, FIRST_MESSAGE)
            val preview = history.recentMessagesFromNetwork(CONVERSATION)
            history.loadAround(CONVERSATION, "507f1f77bcf86cd799439999")

            assertThat(bench.gateway.pages).hasSize(5)
            assertThat(bench.gateway.surfaces().distinct()).containsExactly(listOf("identity-ref-messages"))
            assertThat(bench.gateway.identityLookups).hasSize(1)
            assertThat(preview?.map { it.named() }).isEqualTo(SENDERS)
            assertThat(history.cachedSenders()).isEqualTo(SENDERS)
        }

    @Test
    fun `quand les identites se refusent, la page entiere est relue et Room ne recoit jamais un nom vide`() =
        onThread(ReducedIdentitiesGateway { ReducedIdentitiesGateway.refusal(429, "IDENTITY_LOOKUP_BUDGET_EXCEEDED") }) { history, bench ->
            history.refresh(CONVERSATION)

            assertThat(history.cachedSenders()).isEqualTo(SENDERS)
            assertThat(bench.gateway.surfaces()).containsExactly(listOf("identity-ref-messages"), emptyList<String>()).inOrder()
        }

    @Test
    fun `une passerelle plus ancienne remplit le meme fil en une requete`() =
        onThread(ReducedIdentitiesGateway(olderServer = true)) { history, bench ->
            history.refresh(CONVERSATION)

            assertThat(history.cachedSenders()).isEqualTo(SENDERS)
            assertThat(bench.gateway.pages).hasSize(1)
            assertThat(bench.gateway.identityLookups).isEmpty()
        }

    @Test
    fun `les messages manques pendant une absence s'ecrivent avec leurs auteurs complets`() {
        var tens = 0
        val gateway = ReducedIdentitiesGateway(
            turned = { url, body -> if (url.queryParameter("after") != null) body.later(1).last() else body.later(tens) },
        )
        onThread(gateway) { history, bench ->
            history.refresh(CONVERSATION)
            tens = 2
            history.refresh(CONVERSATION)

            assertThat(history.cachedNames()).isEqualTo(NAMES + NAMES + NAMES)
            assertThat(bench.gateway.surfaces()).isEqualTo(List(3) { listOf("identity-ref-messages") })
            assertThat(bench.gateway.identityLookups).hasSize(1)
        }
    }

    @Test
    fun `redescendre d'un message ancien vers le present ecrit la suite avec ses auteurs complets`() {
        val gateway = ReducedIdentitiesGateway(
            turned = { url, body -> if (url.queryParameter("after") != null) body.later(1).last() else body.replaceFirst("{", "{\"hasNewer\":true,") },
        )
        onThread(gateway) { history, bench ->
            history.loadAround(CONVERSATION, FIRST_MESSAGE)
            val more = history.loadNewer(CONVERSATION)

            assertThat(more).isFalse()
            assertThat(history.cachedNames()).isEqualTo(NAMES + NAMES)
            assertThat(bench.gateway.surfaces()).isEqualTo(List(2) { listOf("identity-ref-messages") })
        }
    }

    private suspend fun MessageHistoryReader.cachedNames(): List<Pair<String?, String?>> =
        recentMessages(CONVERSATION, limit = 50).map { it.message.sender?.displayName to it.message.sender?.avatar }

    /** Les mêmes auteurs, [tens] fois dix minutes plus tard : d'autres messages du même fil. */
    private fun String.later(tens: Int): String =
        replace("507f1f77bcf86cd7994393", "507f1f77bcf86cd799439${3 + tens}").replace("T10:3", "T10:${3 + tens}")

    private fun String.last(): String = replace("\"hasMore\": true", "\"hasMore\": false")

    private companion object {
        const val CONVERSATION = "507f1f77bcf86cd799439101"
        const val FIRST_MESSAGE = "507f1f77bcf86cd799439301"
        const val AWA_PHOTO = "https://cdn.example/awa.jpg"

        /** Du plus ancien au plus récent, tels que la page entière les sert. */
        val SENDERS = listOf(
            Triple("507f1f77bcf86cd799439301", "Invite", null),
            Triple("507f1f77bcf86cd799439302", "Bobby", null),
            Triple("507f1f77bcf86cd799439303", "Awa", AWA_PHOTO),
            Triple("507f1f77bcf86cd799439304", "Bob", null),
            Triple("507f1f77bcf86cd799439305", "Awa", AWA_PHOTO),
        )
        val NAMES = SENDERS.map { (_, name, photo) -> name to photo }
    }
}
