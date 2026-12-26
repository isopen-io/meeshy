package me.meeshy.app.kernel

import android.graphics.Bitmap
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.kept.KernelKeptCard
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.sdk.model.ApiCommunity
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.sdk.model.displayContent
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.CommunityApi
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.util.resolveMediaUrl

/** Ce que la carte montre, dans la langue du lecteur : l'auteur d'une publication, ou le nom d'une communauté. */
data class KernelBookmarkContent(val title: String, val text: String?, val imageAddress: String?)

/** La réponse du serveur pour un lien, sous les droits du lecteur. */
sealed interface KernelBookmarkReading {
    /** [post] `null` : une communauté, qui n'a pas d'échéance. */
    data class Served(val content: KernelBookmarkContent, val post: ApiPost? = null, val isMine: Boolean = false) : KernelBookmarkReading

    data class Refused(val card: KernelKeptCard) : KernelBookmarkReading

    /** Ce que dit la carte à [nowEpochMs] : l'échéance passe pendant qu'elle est à l'écran. */
    fun card(nowEpochMs: Long): KernelKeptCard = when (this) {
        is Served -> post?.let { KernelKeptCard.served(it.expiresAt, isMine, it.referenceAccess, nowEpochMs) } ?: KernelKeptCard.SHOWN
        is Refused -> card
    }

    /** Le contenu, seulement tant que la carte a le droit de le montrer. */
    fun shown(nowEpochMs: Long): KernelBookmarkContent? = (this as? Served)?.content?.takeIf { card(nowEpochMs) == KernelKeptCard.SHOWN }

    val expiresAtMs: Long? get() = isoToEpochMillisOrNull((this as? Served)?.post?.expiresAt)
}

/** La lecture d'un lien au serveur, sans rien écrire : ni base, ni cache d'images. */
interface KernelBookmarkSource {
    suspend fun read(target: KernelKeptLink.Target): KernelBookmarkReading

    suspend fun image(address: String): Bitmap?

    object None : KernelBookmarkSource {
        override suspend fun read(target: KernelKeptLink.Target): KernelBookmarkReading = KernelBookmarkReading.Refused(KernelKeptCard.UNREACHABLE)

        override suspend fun image(address: String): Bitmap? = null
    }
}

class KernelBookmarkReader @Inject constructor(
    private val posts: PostApi,
    private val communities: CommunityApi,
    private val session: SessionRepository,
    private val images: KernelKeepHttpFetcher,
    private val config: MeeshyConfig,
) : KernelBookmarkSource {
    override suspend fun read(target: KernelKeptLink.Target): KernelBookmarkReading {
        val viewer = session.currentUser.value ?: return KernelBookmarkReading.Refused(KernelKeptCard.SIGNED_OUT)
        return when (target) {
            is KernelKeptLink.Post -> when (val read = apiCall { posts.getPost(target.id) }) {
                is NetworkResult.Success -> KernelBookmarkReading.Served(contentOf(read.data, read.data.displayContent(viewer)), read.data, isMine = read.data.author?.id == viewer.id)
                is NetworkResult.Failure -> refused(read.error)
            }
            is KernelKeptLink.Community -> when (val read = apiCall { communities.get(target.id) }) {
                is NetworkResult.Success -> KernelBookmarkReading.Served(contentOf(read.data))
                is NetworkResult.Failure -> refused(read.error)
            }
        }
    }

    override suspend fun image(address: String): Bitmap? {
        val request = KernelKeepRequest(url = resolveMediaUrl(address, config.apiBaseUrl), source = KernelKeepSource.PUBLICATION)
        val bytes = (images.fetch(request) as? KernelKeepFetch.Read)?.source?.let { it.read(0, it.size.toInt()) } ?: return null
        return decodeErasingOnCancel(bytes, IMAGE_EDGE)
    }

    private fun refused(error: ApiError) = KernelBookmarkReading.Refused(KernelKeptCard.refused(error.httpStatus, error.code, error.reason))

    internal companion object {
        private const val IMAGE_EDGE = 192

        fun contentOf(post: ApiPost, text: String): KernelBookmarkContent {
            val media = post.media?.firstOrNull()
            return KernelBookmarkContent(
                title = KernelLinkMark.of(post)?.name.orEmpty(),
                text = text.trim().takeIf { it.isNotEmpty() },
                imageAddress = media?.thumbnailUrl ?: media?.fileUrl?.takeIf { media.mimeType?.startsWith("image/") == true },
            )
        }

        fun contentOf(community: ApiCommunity): KernelBookmarkContent = KernelBookmarkContent(
            title = community.name,
            text = community.description?.trim()?.takeIf { it.isNotEmpty() },
            imageAddress = listOf(community.avatar, community.banner).firstOrNull { !it.isNullOrBlank() },
        )
    }
}

/**
 * **Les publications et les communautés gardées, relues en direct** (#26059, miroir de `KernelLiveBookmarks` d'iOS). Ce qui
 * est servi ne vit qu'ici, en mémoire ; l'accueil du Kernel tient cet objet, et le Kernel fermé, tout part avec lui.
 */
class KernelLiveBookmarks internal constructor(private val source: KernelBookmarkSource, internal val now: () -> Long) {
    private val mutableReadings = MutableStateFlow<Map<String, KernelBookmarkReading>>(emptyMap())
    private val mutableImages = MutableStateFlow<Map<String, Bitmap>>(emptyMap())
    private val inFlight = mutableSetOf<String>()
    private val readAt = mutableMapOf<String, Long>()

    /** Par identifiant de publication ou de communauté ; absent : la première lecture n'est pas revenue. */
    val readings: StateFlow<Map<String, KernelBookmarkReading>> = mutableReadings.asStateFlow()
    val images: StateFlow<Map<String, Bitmap>> = mutableImages.asStateFlow()

    /** À l'affichage de la carte : ce qui est lu reste à l'écran pendant la relecture, et une panne ne le remplace pas. */
    suspend fun read(target: KernelKeptLink.Target) {
        val id = target.id
        readAt[id]?.let { if (now() - it in 0 until FRESH_MS) return }
        if (!inFlight.add(id)) return
        try {
            when (val answer = source.read(target)) {
                is KernelBookmarkReading.Refused -> refused(id, answer)
                is KernelBookmarkReading.Served -> served(id, answer)
            }
        } finally {
            inFlight -= id
        }
    }

    /** « Réessayer » : la panne s'efface, la carte se relit. */
    suspend fun retry(target: KernelKeptLink.Target) {
        mutableReadings.update { it - target.id }
        readAt -= target.id
        read(target)
    }

    private fun refused(id: String, answer: KernelBookmarkReading.Refused) {
        val isOutage = answer.card == KernelKeptCard.UNREACHABLE
        if (isOutage && id in mutableReadings.value) return
        mutableReadings.update { it + (id to answer) }
        mutableImages.update { it - id }
        if (!isOutage) readAt[id] = now()
    }

    private suspend fun served(id: String, answer: KernelBookmarkReading.Served) {
        mutableReadings.update { it + (id to answer) }
        val content = answer.shown(now())
        if (content == null) mutableImages.update { it - id }
        val address = content?.imageAddress
        if (address != null && id !in mutableImages.value) {
            // Sans son image, la carte se relit quand elle repasse.
            val image = source.image(address)?.takeIf { answer.shown(now()) != null } ?: return
            mutableImages.update { it + (id to image) }
        }
        readAt[id] = now()
    }

    internal companion object {
        /** Une carte qui repasse à l'écran ne redemande pas une réponse aussi récente. */
        const val FRESH_MS = 60_000L
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelBookmarkModule {
    @Binds
    fun bindSource(impl: KernelBookmarkReader): KernelBookmarkSource
}
