package me.meeshy.sdk.packs

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.cache.KeyedJsonCache
import me.meeshy.sdk.cache.store.FakeClock
import me.meeshy.sdk.cache.store.inMemoryDatabase
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.pack.PackDomain
import me.meeshy.sdk.model.packs.PackInstallationUpdatedEvent
import me.meeshy.sdk.model.packs.PackPurchaseRefusal
import me.meeshy.sdk.model.packs.PackShopResponse
import me.meeshy.sdk.model.packs.PublisherShop
import me.meeshy.sdk.model.packs.PublisherShopsResponse
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.PackApi
import me.meeshy.sdk.net.api.PackPublisherApi
import me.meeshy.sdk.pack.PackTransport
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import retrofit2.HttpException
import retrofit2.Response

@RunWith(RobolectricTestRunner::class)
class PublisherShopsRepositoryTest {

    private lateinit var db: MeeshyDatabase
    private val clock = FakeClock()
    private val api = mockk<PackPublisherApi>()
    private val packs = mockk<PackApi>()
    private val transport = mockk<PackTransport>()
    private val heard = mutableListOf<Triple<PackDomain, String, Boolean>>()
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    @Before fun setUp() { db = inMemoryDatabase() }

    @After fun tearDown() { db.close() }

    private fun repository() = PublisherShopsRepository(
        api, packs, transport, KeyedJsonCache(db.keyedJsonCacheDao(), clock), clock,
    ) { domain, slug, installed -> heard += Triple(domain, slug, installed) }

    private fun shops(installed: Boolean = false) = json.decodeFromString(
        PublisherShopsResponse.serializer(),
        """{"publisher":{"slug":"meeshy","name":"Meeshy","verified":true,"official":true},"shops":[
          {"shop":"stickers","packs":[{"domain":"sticker","slug":"amour","installed":$installed,"examples":[{"key":"a","image":"/api/v1/pack-assets/0123456789abcdef.webp"}]}]},
          {"shop":"achievements","packs":[{"domain":"glory-frame","slug":"gloire","installed":false,"examples":[]}]}
        ]}""",
    )

    private fun http(status: Int, code: String? = null): HttpException = HttpException(
        Response.error<Any>(
            status,
            (code?.let { """{"success":false,"error":"$it","code":"$it"}""" } ?: """{"message":"Route GET:/x not found","statusCode":404}""")
                .toResponseBody("application/json".toMediaType()),
        ),
    )

    @Test fun `cold, the shops are served as the gateway serves them`() = runTest {
        coEvery { api.shops("meeshy", null) } returns ApiResponse(success = true, data = shops())

        val served = repository().shops("meeshy").first { it.valueOrNull != null }.valueOrNull!!

        assertThat(served.offered).containsExactly(PublisherShop.STICKERS, PublisherShop.ACHIEVEMENTS).inOrder()
    }

    @Test fun `a failure on a non empty cache keeps what was painted`() = runTest {
        coEvery { api.shops("meeshy", null) } returns ApiResponse(success = true, data = shops())
        val repository = repository()
        repository.refresh("meeshy")
        coEvery { api.shops("meeshy", null) } throws http(503, "UNAVAILABLE")

        runCatching { repository.refresh("meeshy") }

        val kept = repository.shops("meeshy").first { it.valueOrNull != null }.valueOrNull!!
        assertThat(kept.offered).isNotEmpty()
    }

    @Test fun `an old server without the route is read through the single showcase, filtered by the publisher`() = runTest {
        coEvery { api.shops("meeshy", null) } throws http(404)
        coEvery { packs.shop("banner,banner-frame,avatar-ring") } returns ApiResponse(
            success = true,
            data = json.decodeFromString(
                PackShopResponse.serializer(),
                """{"domains":[{"domain":"banner","packs":[{"slug":"aurores","publisher":{"slug":"meeshy","name":"Meeshy","official":true}},{"slug":"autre","publisher":{"slug":"atelier","name":"Atelier"}}]}]}""",
            ),
        )
        val repository = repository()

        repository.refresh("meeshy")

        val served = repository.shops("meeshy").first { it.valueOrNull != null }.valueOrNull!!
        assertThat(served.packs(PublisherShop.DECORATIONS).map { it.slug }).containsExactly("aurores")
    }

    @Test fun `an unknown creator fabricates nothing, not even from the showcase`() = runTest {
        coEvery { api.shops("fantome", null) } throws http(404, PublisherShopsRepository.PUBLISHER_NOT_FOUND)

        val failure = runCatching { repository().refresh("fantome") }.exceptionOrNull()

        assertThat(failure).isInstanceOf(PublisherShopsRepository.PublisherShopsUnavailableException::class.java)
        coVerify(exactly = 0) { packs.shop(any()) }
    }

    @Test fun `download writes the server answer into the cache and tells the rest of the app`() = runTest {
        coEvery { api.shops("meeshy", null) } returns ApiResponse(success = true, data = shops())
        coEvery { transport.setInstalled(PackDomain.STICKER, "amour", true) } returns
            NetworkResult.Success(JsonObject(mapOf("slug" to JsonPrimitive("amour"), "installed" to JsonPrimitive(true))))
        val repository = repository()
        repository.refresh("meeshy")

        val outcome = repository.setInstalled("meeshy", PackDomain.STICKER, "amour", installed = true)

        assertThat(outcome).isEqualTo(PublisherInstallOutcome.Done(installed = true))
        val cached = repository.shops("meeshy").first { it.valueOrNull != null }.valueOrNull!!
        assertThat(cached.packs(PublisherShop.STICKERS).single().installed).isTrue()
        assertThat(heard).containsExactly(Triple(PackDomain.STICKER, "amour", true))
    }

    @Test fun `a refused delete changes nothing in the cache and says why`() = runTest {
        coEvery { api.shops("meeshy", null) } returns ApiResponse(success = true, data = shops(installed = true))
        coEvery { transport.setInstalled(PackDomain.STICKER, "amour", false) } returns
            NetworkResult.Failure(ApiError("not removable", code = "PACK_NOT_REMOVABLE", httpStatus = 409))
        val repository = repository()
        repository.refresh("meeshy")

        val outcome = repository.setInstalled("meeshy", PackDomain.STICKER, "amour", installed = false)

        assertThat(outcome).isInstanceOf(PublisherInstallOutcome.Refused::class.java)
        val cached = repository.shops("meeshy").first { it.valueOrNull != null }.valueOrNull!!
        assertThat(cached.packs(PublisherShop.STICKERS).single().installed).isTrue()
        assertThat(heard).isEmpty()
    }

    @Test fun `an unknown domain is never sent`() = runTest {
        val outcome = repository().setInstalled("meeshy", PackDomain.UNKNOWN, "x", installed = true)

        assertThat(outcome).isEqualTo(PublisherInstallOutcome.Refused(PackPurchaseRefusal.UNREAD))
        coVerify(exactly = 0) { transport.setInstalled(any(), any(), any()) }
    }

    @Test fun `an installation made elsewhere reaches every cached creator shop that shows the pack`() = runTest {
        coEvery { api.shops("meeshy", null) } returns ApiResponse(success = true, data = shops())
        val repository = repository()
        repository.refresh("meeshy")

        repository.onInstallationUpdated(PackInstallationUpdatedEvent("glory-frame", "gloire", installed = true))

        val cached = repository.shops("meeshy").first { it.valueOrNull != null }.valueOrNull!!
        assertThat(cached.packs(PublisherShop.ACHIEVEMENTS).single().installed).isTrue()
    }

    @Test fun `the page is read, and its absence is not an error`() = runTest {
        coEvery { api.page("atelier") } throws http(404, PublisherShopsRepository.PUBLISHER_NOT_FOUND)

        assertThat(repository().page("atelier")).isNull()
    }
}
