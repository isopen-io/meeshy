package me.meeshy.sdk.integrations

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.IOException
import java.util.Locale
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import me.meeshy.sdk.model.integrations.KlipyDecoding
import me.meeshy.sdk.model.integrations.KlipyKind
import me.meeshy.sdk.model.integrations.KlipyMedia
import me.meeshy.sdk.model.integrations.KlipyPage
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl

/** KLIPY a refusé ([status]), ou sa réponse ne se lit pas (`null`). Jamais l'adresse : elle porte la clé. */
public class KlipyException(public val status: Int?) : IOException("KLIPY ${status ?: "illisible"}")

/** Chercher, parcourir les tendances, retrouver des médias par leur slug, signaler un envoi. */
public interface KlipySearching {
    public suspend fun trending(kind: KlipyKind, page: Int): KlipyPage

    /** Une recherche vide rend les tendances. */
    public suspend fun search(kind: KlipyKind, query: String, page: Int): KlipyPage

    /** Les médias encore servis pour ces slugs ; un slug absent n'est plus servi. */
    public suspend fun items(kind: KlipyKind, slugs: List<String>): List<KlipyMedia>

    /** Le signalement que KLIPY exige à chaque envoi : il ne bloque rien et n'échoue pas. */
    public suspend fun share(kind: KlipyKind, slug: String, query: String?)
}

/** L'accès à KLIPY quand la passerelle en sert la clé ; `null` ⇒ la fonction est absente. */
public interface KlipyProviding {
    public suspend fun client(): KlipySearching?
}

@Singleton
public class KlipyAccess @Inject internal constructor(
    private val integrations: ClientIntegrationsProviding,
    private val customerId: KlipyCustomerId,
    private val transport: KlipyTransport,
) : KlipyProviding {
    override suspend fun client(): KlipySearching? = integrations.integrations().klipyKey?.let { KlipyClient(it, customerId.stable(), transport) }
}

/**
 * **Le client KLIPY d'Android** (#22993, miroir de `KlipyClient` d'iOS). La recherche et les médias partent de l'appareil, comme
 * le demandent ses conditions : la passerelle ne relaie rien et Meeshy ne réhéberge rien.
 */
internal class KlipyClient(
    private val key: String,
    private val customerId: String,
    private val transport: KlipyTransport,
    private val language: () -> String = { Locale.getDefault().language },
) : KlipySearching {

    override suspend fun trending(kind: KlipyKind, page: Int): KlipyPage = load(kind, "trending", null, page)

    override suspend fun search(kind: KlipyKind, query: String, page: Int): KlipyPage {
        val wanted = query.trim()
        return if (wanted.isEmpty()) trending(kind, page) else load(kind, "search", wanted, page)
    }

    override suspend fun share(kind: KlipyKind, slug: String, query: String?) {
        if (!KlipyDecoding.isServableSlug(slug)) return
        val body = buildJsonObject {
            put("customer_id", JsonPrimitive(customerId))
            query?.trim()?.takeIf { it.isNotEmpty() }?.let { put("q", it) }
        }
        try {
            transport.send(KlipyRequest(endpoint(kind, "share", slug).build().toString(), body.toString()))
        } catch (_: IOException) {
            return
        }
    }

    /** Un lot qui échoue ne perd pas les autres ; l'erreur ne remonte que si aucun n'a rien rendu. */
    override suspend fun items(kind: KlipyKind, slugs: List<String>): List<KlipyMedia> {
        var failure: IOException? = null
        val served = slugs.filter(KlipyDecoding::isServableSlug).distinct().chunked(ITEMS_BATCH).flatMap { batch ->
            try {
                loadItems(kind, batch)
            } catch (error: IOException) {
                failure = error
                emptyList()
            }
        }
        failure?.let { if (served.isEmpty()) throw it }
        return served
    }

    private suspend fun loadItems(kind: KlipyKind, slugs: List<String>): List<KlipyMedia> {
        val url = endpoint(kind, "items").addQueryParameter("slugs", slugs.joinToString(",")).identified()
        return KlipyDecoding.items(read(url), kind) ?: throw KlipyException(null)
    }

    private suspend fun load(kind: KlipyKind, path: String, query: String?, page: Int): KlipyPage {
        val url = endpoint(kind, path)
            .addQueryParameter("page", maxOf(1, page).toString())
            .addQueryParameter("per_page", PAGE_SIZE.toString())
            .apply {
                query?.let { addQueryParameter("q", it) }
                language().takeIf { it.isNotEmpty() }?.let { addQueryParameter("locale", it) }
            }
            .identified()
        return KlipyDecoding.page(read(url), kind, page) ?: throw KlipyException(null)
    }

    private fun HttpUrl.Builder.identified(): HttpUrl =
        addQueryParameter("customer_id", customerId).addQueryParameter("rating", CONTENT_RATING).build()

    private suspend fun read(url: HttpUrl): String {
        val reply = transport.send(KlipyRequest(url.toString()))
        if (reply.status !in 200..299) throw KlipyException(reply.status)
        return reply.body.decodeToString()
    }

    private fun endpoint(kind: KlipyKind, vararg path: String): HttpUrl.Builder =
        (listOf(key, kind.path) + path).fold(BASE.toHttpUrl().newBuilder()) { url, segment -> url.addPathSegment(segment) }

    internal companion object {
        const val BASE = "https://api.klipy.com/api/v1"
        const val PAGE_SIZE = 24
        const val ITEMS_BATCH = 50
        const val CONTENT_RATING = "pg"
    }
}

/** L'identifiant d'installation que KLIPY demande : tiré au hasard, sans lien avec le compte ni l'appareil. */
public interface KlipyCustomerId {
    public fun stable(): String
}

@Singleton
public class StoredKlipyCustomerId @Inject constructor(@ApplicationContext private val context: Context) : KlipyCustomerId {

    @Synchronized
    override fun stable(): String {
        val store = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        store.getString(NAME, null)?.takeIf(::isDrawn)?.let { return it }
        return UUID.randomUUID().toString().also { store.edit().putString(NAME, it).apply() }
    }

    private fun isDrawn(value: String): Boolean = runCatching { UUID.fromString(value) }.isSuccess

    private companion object {
        const val FILE = "klipy"
        const val NAME = "customerId"
    }
}
