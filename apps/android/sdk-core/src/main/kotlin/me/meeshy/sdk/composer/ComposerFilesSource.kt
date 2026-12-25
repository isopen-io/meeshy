package me.meeshy.sdk.composer

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.File
import java.io.IOException
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.core.database.entity.MessageEntity
import me.meeshy.sdk.attachment.AttachmentAddress
import me.meeshy.sdk.attachment.AttachmentRepository
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.ConversationSeal
import me.meeshy.sdk.lock.sealOf
import me.meeshy.sdk.media.MediaFileDownloader
import me.meeshy.sdk.media.MediaGoneException
import me.meeshy.sdk.media.MediaHttpException
import me.meeshy.sdk.media.TypedMediaCache
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.composer.SharedMediaAsk
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.sdk.model.push.PushTrustedOrigin
import me.meeshy.sdk.net.MediaDownloadClient
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.api.MediaApi
import me.meeshy.sdk.net.pagedApiCall
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.util.resolveSafeMediaUrl
import okhttp3.OkHttpClient

/** Les fichiers déjà passés par Meeshy, que l'onglet Meeshy du panneau d'ajout propose de rejoindre (#23090). */
interface ComposerFilesSource : SharedMediaSearching {
    /** Le compte connecté : ce qu'il a envoyé se dit « Envoyé ». */
    val me: String?

    /** Un compte inscrit cherche dans ses conversations par le serveur ; un invité, non. */
    val searchesConversations: Boolean get() = me != null

    /** Les conversations verrouillées, suivies : ce qu'elles portent quitte une liste déjà montrée. */
    val lockedConversations: Flow<Set<String>>

    /** Lus sur l'appareil, jamais par le réseau ; `null` tant que les verrous ne se lisent pas : rien ne se montre avant de savoir. */
    suspend fun recent(): List<ShareableFile>?

    suspend fun copy(file: ShareableFile): ComposerFileCopy
}

/** Ce qu'a donné la copie d'un fichier choisi. */
sealed interface ComposerFileCopy {
    /** Dans un dossier à nous, sous son nom d'origine ; l'appelant en devient propriétaire. */
    data class Ready(val file: File) : ComposerFileCopy

    /** La pièce n'est plus servie : elle quitte la liste. */
    data object Gone : ComposerFileCopy

    /** Sa conversation est verrouillée : rien n'en sort. */
    data object Sealed : ComposerFileCopy

    /** Pas pour l'instant : la ligne reste. */
    data object Unreachable : ComposerFileCopy
}

/** Les fichiers du compte connecté : la base de l'appareil, le serveur, et ce que l'appareil garde déjà entier. */
@Singleton
class SessionComposerFiles @Inject constructor(
    @ApplicationContext context: Context,
    private val messages: MessageDao,
    attachments: AttachmentRepository,
    kept: ComposerFilesCache,
    media: MediaApi,
    private val cache: TypedMediaCache,
    @MediaDownloadClient client: OkHttpClient,
    private val config: MeeshyConfig,
    private val session: SessionRepository,
    private val locks: ConversationLockStore,
) : ComposerFilesSource {
    private val shared = SharedMediaSearch(
        fetch = { ask, cursor ->
            pagedApiCall { media.search(ask.text.ifEmpty { null }, ask.filter.family, cursor, SharedMediaSearch.LIMIT) }
        },
        shelf = kept.lists,
        owner = session::currentUserId,
        seal = locks::sealOf,
        withheld = ::withheld,
        lists = { addressOf(it.fileUrl) != null },
    )
    private val reader = ShareableFilesReader(messages::fileCandidates, locks::sealOf) { addressOf(it.fileUrl) != null }
    private val copier = ComposerFileCopier(
        root = File(context.cacheDir, "composer-files"),
        shelf = kept.copies,
        cached = { file -> addressOf(file.fileUrl)?.takeIf { file.kind == ConversationMediaKind.AUDIO }?.let { cache.file(MediaCacheCategory.AUDIO, it) } },
        address = attachments::address,
        resolve = ::addressOf,
        downloader = MediaFileDownloader(client),
        seal = locks::sealOf,
    )

    override val me: String? get() = session.currentUserId

    /** Le coffre s'ouvre à la première lecture : jamais sur le fil principal. */
    override val lockedConversations: Flow<Set<String>> = flow { emitAll(locks.lockedConversationIdsFlow) }.flowOn(Dispatchers.IO)

    override suspend fun recent(): List<ShareableFile>? = withContext(Dispatchers.IO) { reader.read() }

    override suspend fun kept(ask: SharedMediaAsk): KeptSharedMedia? = shared.kept(ask)

    override suspend fun search(ask: SharedMediaAsk): SharedMediaAnswer = shared.search(ask)

    override suspend fun copy(file: ShareableFile): ComposerFileCopy = copier.copy(file)

    private suspend fun withheld(messageIds: List<String>): Set<String> = withheldAmong(messages.findByServerIds(messageIds))

    /** `null` pour un fichier de l'appareil ou un hôte étranger : une pièce ne se cherche que chez nous. */
    private fun addressOf(served: String): String? = resolveSafeMediaUrl(served, config.apiBaseUrl)
        ?.takeIf { it.startsWith(config.serverOrigin.trimEnd('/') + "/") || PushTrustedOrigin.isTrustedMediaUrl(it) }
}

/** Parmi ces messages, ceux dont rien ne sort ; un message que l'appareil ne sait pas relire en fait partie. */
internal fun withheldAmong(rows: List<MessageEntity>): Set<String> = rows.filter { row ->
    row.deletedAt != null ||
        runCatching { ShareableFile.withholds(MeeshyApi.json.decodeFromString<ApiMessage>(row.payload)) }.getOrDefault(true)
}.mapNotNull { it.serverId }.toSet()

/**
 * La lecture de la base, page après page, jusqu'à [LIMIT] fichiers ou la fin (iOS `ShareableFileAttachments.read`). Une
 * conversation verrouillée s'écarte avant la limite (#26286) ; un verrou qui ne se lit pas rend `null`, jamais une liste courte.
 */
internal class ShareableFilesReader(
    private val page: suspend (limit: Int, offset: Int) -> List<MessageEntity>,
    private val seal: (conversationId: String) -> ConversationSeal,
    private val lists: (ShareableFile) -> Boolean,
) {
    suspend fun read(): List<ShareableFile>? {
        val seals = mutableMapOf<String, ConversationSeal>()
        var files = emptyList<ShareableFile>()
        var offset = 0
        while (files.size < LIMIT) {
            val rows = page(PAGE, offset)
            val served = rows.flatMap(::filesOf).filter { file ->
                lists(file) && seals.getOrPut(file.conversationId) { seal(file.conversationId) } == ConversationSeal.OPEN
            }
            if (ConversationSeal.UNKNOWN in seals.values) return null
            files = ShareableFile.distinct(files + served)
            if (rows.size < PAGE) break
            offset += PAGE
        }
        return files.take(LIMIT)
    }

    private fun filesOf(row: MessageEntity): List<ShareableFile> =
        runCatching { ShareableFile.of(MeeshyApi.json.decodeFromString<ApiMessage>(row.payload)) }.getOrDefault(emptyList())

    companion object {
        const val LIMIT = 60
        const val PAGE = 120
    }
}

/**
 * La copie locale d'un fichier choisi (iOS `ComposerFileCopier`). La passerelle dit d'abord si la pièce se sert encore ; puis
 * vient celle que l'appareil garde, sinon un téléchargement, gardé à son tour. Sans réponse, la copie gardée sert, ou l'adresse
 * gardée tant qu'elle vaut encore.
 */
internal class ComposerFileCopier(
    private val root: File,
    private val shelf: ComposerCopyShelf,
    private val cached: (ShareableFile) -> File?,
    private val address: suspend (attachmentId: String) -> AttachmentAddress,
    private val resolve: (String) -> String?,
    private val downloader: MediaFileDownloader,
    private val seal: (conversationId: String) -> ConversationSeal,
    private val now: () -> Long = System::currentTimeMillis,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun copy(file: ShareableFile): ComposerFileCopy = withContext(io) {
        if (isSealed(file)) return@withContext ComposerFileCopy.Sealed
        root.listFiles()?.forEach(File::delete)
        val folder = File(root, UUID.randomUUID().toString()).apply { mkdirs() }
        val outcome = try {
            fill(File(folder, file.leafName ?: UNNAMED), file).takeUnless { isSealed(file) } ?: ComposerFileCopy.Sealed
        } catch (gone: MediaGoneException) {
            ComposerFileCopy.Gone
        } catch (refused: MediaHttpException) {
            if (refused.statusCode in AttachmentRepository.GONE_STATUSES) ComposerFileCopy.Gone else ComposerFileCopy.Unreachable
        } catch (down: IOException) {
            ComposerFileCopy.Unreachable
        } catch (cancelled: CancellationException) {
            folder.deleteRecursively()
            throw cancelled
        }
        if (outcome !is ComposerFileCopy.Ready) folder.deleteRecursively()
        outcome
    }

    /** Relu avant et après la copie : la ligne touchée peut être ancienne, et un téléchargement dure. */
    private fun isSealed(file: ShareableFile): Boolean = !file.isPublished && seal(file.conversationId) != ConversationSeal.OPEN

    private suspend fun fill(target: File, file: ShareableFile): ComposerFileCopy {
        val held = shelf.file(file.attachmentId) ?: cached(file)
        val served = when (val answer = addressOf(file, waits = held == null)) {
            is AttachmentAddress.Fresh -> answer.url
            AttachmentAddress.Gone -> {
                shelf.remove(file.attachmentId)
                return ComposerFileCopy.Gone
            }
            AttachmentAddress.Unavailable -> file.fileUrl.takeUnless { file.isAddressExpired(now()) }
        }
        held?.let { return ComposerFileCopy.Ready(it.copyTo(target)) }
        val url = served?.let(resolve) ?: return ComposerFileCopy.Unreachable
        val staged = downloader.download(url, target.parentFile ?: root, file.fileSize) { _, _ -> }.file
        if (!staged.renameTo(target)) return ComposerFileCopy.Unreachable
        shelf.keep(file.attachmentId, target)
        return ComposerFileCopy.Ready(target)
    }

    /**
     * Une copie gardée n'attend pas un réseau lent : la question lui laisse [ASK_MILLIS]. Un média publié n'est pas une pièce
     * jointe : la passerelle répondrait « disparue » à son identifiant, et son adresse suffit (#24446).
     */
    private suspend fun addressOf(file: ShareableFile, waits: Boolean): AttachmentAddress = when {
        file.isPublished -> AttachmentAddress.Fresh(file.fileUrl)
        waits -> address(file.attachmentId)
        else -> withTimeoutOrNull(ASK_MILLIS) { address(file.attachmentId) } ?: AttachmentAddress.Unavailable
    }

    private companion object {
        const val UNNAMED = "file"
        const val ASK_MILLIS = 3_000L
    }
}
