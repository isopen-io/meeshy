package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.ApiResponse
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Test
import retrofit2.Retrofit
import retrofit2.http.GET

/** OkHttp rend une [java.io.IOException] à un appel annulé : elle ne doit jamais se lire comme une panne du réseau. */
class ApiCallCancellationTest {
    private interface Slow {
        @GET("slow")
        suspend fun slow(): ApiResponse<JsonObject>
    }

    @Test
    fun `an abandoned call is a cancellation, never a failure of the network`() = runBlocking {
        MockWebServer().use { server ->
            repeat(20) {
                server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE))
                val api = Retrofit.Builder().baseUrl(server.url("/")).client(OkHttpClient())
                    .addConverterFactory(JsonConverterFactory(MeeshyApi.json, "application/json".toMediaType())).build().create(Slow::class.java)
                var answered: NetworkResult<JsonObject>? = null
                val call = launch(Dispatchers.IO) { answered = apiCall { api.slow() } }
                assertThat(server.takeRequest(5, TimeUnit.SECONDS)).isNotNull()

                call.cancelAndJoin()

                assertThat(answered).isNull()
                assertThat(call.isCancelled).isTrue()
            }
        }
    }
}
