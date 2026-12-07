package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.Test

/** Les trois routes du relais de la confirmation d'un appareil, telles qu'elles partent (#19189, spec 2026-11-17 § 5.2). */
class E2eeDeviceVerificationApiRoutesTest {

    private fun api(http: RecordingHttp) = http.serve(E2eeDeviceVerificationApi::class.java)
    private val json = "application/json; charset=utf-8".toMediaType()

    @Test
    fun `depositing a message posts to the self verifications route`() = runTest {
        val http = RecordingHttp(status = 201, responseBody = """{"success":true,"data":{"ids":[],"recipients":[]}}""")

        val response = api(http).send("""{"to":"others"}""".toRequestBody(json))

        assertThat(response.isSuccessful).isTrue()
        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/e2ee/devices/self/verifications")
    }

    @Test
    fun `reading my messages carries the cursor and keeps the raw body`() = runTest {
        val http = RecordingHttp(responseBody = """{"success":true,"data":{"verifications":[],"nextCursor":null}}""")

        val response = api(http).list(after = "6745a1b2c3d4e5f601234999")

        assertThat(http.only.method).isEqualTo("GET")
        assertThat(http.only.path).isEqualTo("/api/v1/e2ee/devices/self/verifications")
        assertThat(http.only.queryParameter("after")).isEqualTo("6745a1b2c3d4e5f601234999")
        assertThat(response.body()!!.string()).contains("nextCursor")
    }

    @Test
    fun `acknowledging posts the ids to the ack route`() = runTest {
        val http = RecordingHttp(responseBody = """{"success":true,"data":{"acknowledged":1}}""")

        api(http).acknowledge("""{"ids":["a"]}""".toRequestBody(json))

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/e2ee/devices/self/verifications/ack")
    }
}
