package me.meeshy.sdk.link

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.api.LinkPreviewApi
import me.meeshy.sdk.net.api.ServedLinkPreview
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

/** #26656 — l'aperçu d'un lien vient de la passerelle ; l'appareil n'ouvre le site que là où elle ne le peut pas. */
@OptIn(ExperimentalCoroutinesApi::class)
class GatewayLinkPreviewFetcherTest {

    private val url = "https://example.com/article"
    private val api = mockk<LinkPreviewApi>()
    private val site = mutableListOf<String>()
    private var siteAnswer: LinkPreviewOutcome = LinkPreviewOutcome.Resolved(LinkMetadata(id = url, title = "Lu par l'appareil"))
    private var account: String? = "me"
    private var now = 0L

    private val direct = object : LinkPreviewFetcher {
        override suspend fun fetch(url: String): LinkPreviewOutcome = siteAnswer.also { site += url }
    }

    private fun fetcher() = GatewayLinkPreviewFetcher(api, direct, { account }, { now })

    private fun served(title: String? = "Titre", image: String? = "AAAA") =
        ApiResponse(success = true, data = ServedLinkPreview(title = title, image = image?.let { ServedLinkPreview.Image(it, 320, 180) }))

    private fun refusal(status: Int, body: String = "{}"): HttpException =
        HttpException(Response.error<Any>(status, body.toResponseBody("application/json".toMediaType())))

    @Test
    fun `the gateway reads the site, its image comes in the same answer`() = runTest {
        coEvery { api.preview(url) } returns served()

        val outcome = fetcher().fetch("$url?utm_source=x") as LinkPreviewOutcome.Resolved

        assertThat(outcome.metadata.title).isEqualTo("Titre")
        assertThat(outcome.metadata.siteName).isEqualTo("example.com")
        assertThat(outcome.metadata.renderableImageUrl).isEqualTo("data:image/jpeg;base64,AAAA")
        assertThat(site).isEmpty()
    }

    @Test
    fun `reopening a conversation asks nothing again, another account does`() = runTest {
        coEvery { api.preview(url) } returns served()
        val fetcher = fetcher()

        repeat(3) { fetcher.fetch(url) }
        coVerify(exactly = 1) { api.preview(url) }

        account = "someone-else"
        fetcher.fetch(url)
        coVerify(exactly = 2) { api.preview(url) }
    }

    @Test
    fun `signing out forgets every preview`() = runTest {
        coEvery { api.preview(url) } returns served()
        val fetcher = fetcher().also { it.fetch(url) }

        fetcher.clear()
        fetcher.fetch(url)

        coVerify(exactly = 2) { api.preview(url) }
    }

    @Test
    fun `nothing readable is an answer and never sends the device to the site`() = runTest {
        coEvery { api.preview(url) } returns ApiResponse(success = true, data = null)
        val fetcher = fetcher()

        assertThat(fetcher.fetch(url)).isEqualTo(LinkPreviewOutcome.Empty)
        assertThat(fetcher.fetch(url)).isEqualTo(LinkPreviewOutcome.Empty)

        assertThat(site).isEmpty()
        coVerify(exactly = 1) { api.preview(url) }
    }

    @Test
    fun `a gateway without the route leaves the site to the device`() = runTest {
        coEvery { api.preview(url) } throws refusal(404)

        assertThat(fetcher().fetch(url)).isEqualTo(siteAnswer)

        assertThat(site).containsExactly(url)
    }

    @Test
    fun `a guest, whom the route refuses, keeps the reading of its device`() = runTest {
        coEvery { api.preview(url) } throws refusal(403, """{"success":false,"error":"Registered user required","code":"REGISTERED_USER_REQUIRED"}""")

        assertThat(fetcher().fetch(url)).isEqualTo(siteAnswer)
    }

    @Test
    fun `a throttled request waits for its turn and is not a failure`() = runTest {
        coEvery { api.preview(url) } throws refusal(429) andThen served()

        val outcome = fetcher().fetch(url)

        assertThat(outcome).isInstanceOf(LinkPreviewOutcome.Resolved::class.java)
        assertThat(currentTime).isEqualTo(60_000L)
        assertThat(site).isEmpty()
    }

    @Test
    fun `a broken gateway shows the bare link and is asked again later`() = runTest {
        coEvery { api.preview(url) } throws refusal(503) andThen served()
        val fetcher = fetcher()

        assertThat(fetcher.fetch(url)).isEqualTo(LinkPreviewOutcome.Empty)
        assertThat(fetcher.fetch(url)).isInstanceOf(LinkPreviewOutcome.Resolved::class.java)

        assertThat(site).isEmpty()
    }

    @Test
    fun `the oldest previews leave once their images weigh too much`() = runTest {
        val heavy = "A".repeat(3 * 1024 * 1024)
        coEvery { api.preview(any()) } returns served(image = heavy)
        val fetcher = fetcher()

        fetcher.fetch(url)
        now = 1L
        fetcher.fetch("$url/2")
        fetcher.fetch("$url/2")
        fetcher.fetch(url)

        coVerify(exactly = 2) { api.preview(url) }
        coVerify(exactly = 1) { api.preview("$url/2") }
    }
}
