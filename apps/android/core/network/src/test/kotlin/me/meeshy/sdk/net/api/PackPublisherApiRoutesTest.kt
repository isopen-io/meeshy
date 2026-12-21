package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.packs.PublisherShop
import me.meeshy.sdk.net.JsonConverterFactory
import me.meeshy.sdk.net.MeeshyApi
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.Retrofit

/** Les adresses du créateur, CAPTURÉES au dernier maillon, et la réponse des boutiques décodée telle que la passerelle la sert. */
class PackPublisherApiRoutesTest {
    private val requests = mutableListOf<Request>()

    private fun api(body: String) = Retrofit.Builder()
        .baseUrl("https://gate.staging.meeshy.me/api/v1/")
        .client(
            OkHttpClient.Builder()
                .addInterceptor { chain ->
                    requests += chain.request()
                    Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                        .body(body.toResponseBody("application/json".toMediaType())).build()
                }
                .build(),
        )
        .addConverterFactory(JsonConverterFactory(MeeshyApi.json, "application/json".toMediaType()))
        .build()
        .create(PackPublisherApi::class.java)

    private val shopsBody = """{"success":true,"data":{"publisher":{"slug":"meeshy","name":"Meeshy","verified":true,"official":true},
        "shops":[{"shop":"stickers","packs":[{"domain":"sticker","slug":"amour","name":"Amour","installed":true,"removable":true,
        "version":3,"status":"published","examples":[{"key":"coeur","image":"/api/v1/pack-assets/0123456789abcdef.webp"}]}]}]}}"""

    @Test
    fun `the shops of a creator are read at their address, filtered or not`() = runTest {
        val api = api(shopsBody)

        val served = api.shops("meeshy").data!!
        assertThat(requests.last().url.toString()).isEqualTo("https://gate.staging.meeshy.me/api/v1/publishers/meeshy/shops")
        assertThat(served.offered).containsExactly(PublisherShop.STICKERS)
        assertThat(served.packs(PublisherShop.STICKERS).single().examples.single().key).isEqualTo("coeur")

        api.shops("meeshy", shops = "stickers,achievements")
        assertThat(requests.last().url.queryParameter("shops")).isEqualTo("stickers,achievements")
    }

    @Test
    fun `the page of a creator is read at its address`() = runTest {
        val api = api("""{"success":true,"data":{"publisher":{"slug":"atelier","name":"Atelier","verified":false,"official":false},"owner":null,"website":"https://atelier.example"}}""")

        val page = api.page("atelier").data!!

        assertThat("${requests.last().method} ${requests.last().url.encodedPath}").isEqualTo("GET /api/v1/publishers/atelier/page")
        assertThat(page.safeWebsite).isEqualTo("https://atelier.example")
        assertThat(page.owner).isNull()
    }
}
