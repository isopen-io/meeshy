package me.meeshy.sdk.integrations

import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import me.meeshy.sdk.net.HttpClientContributor
import me.meeshy.sdk.net.MediaHttpClient
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/** Un appel à KLIPY : une lecture, ou un envoi quand [json] est là. Son adresse porte la clé et la recherche : elle ne s'imprime pas. */
public class KlipyRequest(public val url: String, public val json: String? = null) {
    override fun toString(): String = "KlipyRequest(${if (json == null) "GET" else "POST"})"
}

public class KlipyReply(public val status: Int, public val body: ByteArray)

/** Le fil vers KLIPY, que les témoins remplacent : aucun ne joint le fournisseur. */
public interface KlipyTransport {
    /** Lève une [IOException] sans réponse, ou au-delà de [MAX_BYTES]. */
    public suspend fun send(request: KlipyRequest): KlipyReply

    public companion object {
        /** Un GIF tiers reste borné en mémoire. */
        public const val MAX_BYTES: Int = 15 * 1024 * 1024
    }
}

/**
 * Le client des médias, sans identité Meeshy, sans cache ni journal : rien de ce qui part chez KLIPY ne s'écrit sur l'appareil.
 */
@Singleton
public class OkHttpKlipyTransport internal constructor(private val client: OkHttpClient) : KlipyTransport {

    @Inject
    public constructor(shared: OkHttpClient, contributors: Set<@JvmSuppressWildcards HttpClientContributor>) :
        this(MediaHttpClient.deriveForSignedMedia(shared, contributors) { emptyMap() })

    override suspend fun send(request: KlipyRequest): KlipyReply = suspendCancellableCoroutine { waiting ->
        val body = request.json?.toRequestBody(JSON)
        val call = client.newCall(Request.Builder().url(request.url).apply { if (body != null) post(body) }.build())
        waiting.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = waiting.resumeWithException(e)

            override fun onResponse(call: Call, response: Response) {
                try {
                    waiting.resume(response.use { KlipyReply(it.code, bounded(it)) })
                } catch (error: IOException) {
                    waiting.resumeWithException(error)
                }
            }
        })
    }

    private fun bounded(response: Response): ByteArray {
        val source = response.body?.source() ?: return ByteArray(0)
        if (source.request(KlipyTransport.MAX_BYTES + 1L)) throw IOException("KLIPY : média trop lourd")
        return source.readByteArray()
    }

    private companion object {
        val JSON = "application/json".toMediaType()
    }
}
