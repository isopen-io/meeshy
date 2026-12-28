package me.meeshy.sdk.relation

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.friend.FriendRepository
import me.meeshy.sdk.friend.FriendshipCache
import me.meeshy.sdk.model.FriendRequestDirection
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.requestedLevel
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.api.FriendApi
import okhttp3.HttpUrl
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Test

/**
 * #26653 — les demandes en attente de « Mes cercles », de l'assemblage HTTP de production jusqu'à ce que l'écran lit. La
 * passerelle sert les deux lignes de `both-ways` (relevées sur la route réelle, une envoyée puis une reçue) autant de fois
 * que le compte en a, cent par page au plus. Sa route est la même sur `dev` et en production.
 */
class PendingRequestsOverGatewayTest {

    private val gateway = PendingRequestsGateway()
    private val server = MockWebServer().apply {
        dispatcher = gateway
        start()
    }
    private val api = MeeshyApi.create(
        MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
        InMemoryTokenStore(),
    )
    private val circles: CirclesGateway = RelationsRepository(
        api = mockk(),
        cache = mockk(),
        friends = FriendRepository(api.service(FriendApi::class.java), mockk()),
        friendList = mockk(),
        friendshipCache = FriendshipCache(),
        outbox = mockk(relaxed = true),
        users = mockk(),
        flush = mockk(),
    )

    @After
    fun tearDown() = server.shutdown()

    @Test
    fun `les deux sens tiennent dans une page, une seule lecture suffit`() = runTest {
        gateway.holds(sent = 60, thenReceived = 40)

        val page = requireNotNull(circles.pendingBothWays())

        assertThat(page.hasMore).isFalse()
        assertThat(page.requests).hasSize(100)
        assertThat(page.requests.count { it.senderId == READER }).isEqualTo(60)
        assertThat(page.requests.last().requestedLevel).isEqualTo(RelationLevel.CLOSE)
        assertThat(gateway.asked).containsExactly("any pending")
    }

    @Test
    fun `une page commune trop courte le dit, et chaque sens lu a part rend tout`() = runTest {
        gateway.holds(sent = 130, thenReceived = 1)

        val shared = requireNotNull(circles.pendingBothWays())
        val received = circles.pendingRequests(FriendRequestDirection.Received)
        val sent = circles.pendingRequests(FriendRequestDirection.Sent)

        assertThat(shared.hasMore).isTrue()
        assertThat(shared.requests.filter { it.receiverId == READER }).isEmpty()
        assertThat(received?.map { it.receiverId }).containsExactly(READER)
        assertThat(sent.orEmpty().map { it.id }.distinct()).hasSize(130)
        assertThat(gateway.asked)
            .containsExactly("any pending", "received pending", "sent pending", "sent pending, la suite").inOrder()
    }

    private companion object {
        const val READER = "64c0000000000000000000aa"
    }
}

/** `GET /directory/friend-requests` : la plus récente d'abord, `limit` lignes par page, la suite à son curseur opaque. */
private class PendingRequestsGateway : Dispatcher() {

    val asked = CopyOnWriteArrayList<String>()

    private val recorded: JsonObject = MeeshyApi.json.parseToJsonElement(
        requireNotNull(javaClass.classLoader?.getResourceAsStream("pending-requests/both-ways.json")).use { it.readBytes().decodeToString() },
    ).jsonObject
    private val sentRow: JsonObject = recorded.getValue("data").jsonArray[0].jsonObject
    private val receivedRow: JsonObject = recorded.getValue("data").jsonArray[1].jsonObject

    private var rows: List<Pair<FriendRequestDirection, JsonObject>> = emptyList()

    fun holds(sent: Int, thenReceived: Int) {
        val directions = List(sent) { FriendRequestDirection.Sent } + List(thenReceived) { FriendRequestDirection.Received }
        rows = directions.mapIndexed { index, direction ->
            val row = if (direction == FriendRequestDirection.Sent) sentRow else receivedRow
            direction to JsonObject(row + ("id" to JsonPrimitive("request-$index")))
        }
    }

    override fun dispatch(request: RecordedRequest): MockResponse {
        val url = requireNotNull(request.requestUrl)
        val direction = url.asked("direction")
        val cursor = url.queryParameter("cursor")
        asked += "$direction ${url.asked("status")}${if (cursor == null) "" else ", la suite"}"
        val limit = url.asked("limit").toInt()
        if (limit > MAX_PAGE) return MockResponse().setResponseCode(400)
        val waiting = rows.filter { (way, _) -> direction == FriendRequestDirection.Any.wire || direction == way.wire }.map { it.second }
        val page = waiting.drop(waiting.indexOfFirst { it.id() == cursor } + 1).take(limit)
        val hasMore = page.lastOrNull()?.id() != waiting.lastOrNull()?.id()
        val pagination = JsonObject(
            mapOf(
                "hasMore" to JsonPrimitive(hasMore),
                "nextCursor" to JsonPrimitive(page.lastOrNull()?.id().takeIf { hasMore }),
                "limit" to JsonPrimitive(limit),
            ),
        )
        return MockResponse()
            .setResponseCode(200)
            .setHeader("Content-Type", "application/json")
            .setBody(JsonObject(recorded + mapOf("data" to JsonArray(page), "pagination" to pagination)).toString())
    }

    private fun HttpUrl.asked(name: String): String = queryParameter(name).orEmpty()

    private fun JsonObject.id(): String = getValue("id").jsonPrimitive.content

    private companion object {
        const val MAX_PAGE = 100
    }
}
