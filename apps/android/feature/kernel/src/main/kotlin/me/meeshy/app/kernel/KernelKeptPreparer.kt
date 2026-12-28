package me.meeshy.app.kernel

import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.kept.KernelKeptComposed
import me.meeshy.core.kernel.kept.KernelKeptComposer
import me.meeshy.core.kernel.kept.KernelKeptComposition
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.KernelKeptImage
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptParcel
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.kept.KernelKeptSource
import me.meeshy.core.kernel.kept.KernelKeptSubject
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.sdk.model.poll.PollReading

/** Un message prêt à être gardé, ou ce qui l'en empêche. */
sealed interface KernelKeptPrepared {
    class Ready(val parcel: KernelKeptParcel) : KernelKeptPrepared
    data class Refused(val refusal: KernelKeptRefusal) : KernelKeptPrepared
    data class Unread(val reason: KernelKeepRefusal) : KernelKeptPrepared

    /** Un sondage dont les options ne viennent pas (#26612). */
    data object PollRefused : KernelKeptPrepared
    data object TooLarge : KernelKeptPrepared
    data object Invalid : KernelKeptPrepared

    fun discard() {
        (this as? Ready)?.parcel?.draft?.discard()
    }
}

/**
 * Fige un message entier (#26055, miroir de `KernelKeptPreparer` d'iOS) : tous ses fichiers lus EN MÉMOIRE, ou aucun. Le
 * portillon se relit d'abord, sur l'état local. Des réponses d'un sondage que l'écran n'a pas, on demande ce que sa carte
 * demanderait ; rien d'autre ne dit au serveur quel message on garde.
 */
internal class KernelKeptPreparer(
    private val fetcher: KernelKeepFetching,
    private val thumbnails: KernelKeepThumbnails,
    private val clock: KernelClock,
) {
    suspend fun prepare(source: KernelKeptSource, account: String): KernelKeptPrepared {
        source.recheck()?.let { return KernelKeptPrepared.Refused(it) }
        if (!source.lacksPoll) return frozen(source, account)
        return when (val read = source.readPoll()) {
            is PollReading.Served -> source.copy(poll = read.poll).let { if (it.lacksPoll) KernelKeptPrepared.PollRefused else frozen(it, account) }
            PollReading.Offline -> KernelKeptPrepared.Unread(KernelKeepRefusal.UNREACHABLE)
            PollReading.Refused -> KernelKeptPrepared.PollRefused
        }
    }

    private suspend fun frozen(source: KernelKeptSource, account: String): KernelKeptPrepared {
        val now = clock.now()
        val composed = KernelKeptComposer.compose(source, now)
        val files = composed.files.map { file ->
            when (val read = fetcher.fetch(file)) {
                is KernelKeepFetch.Read -> read.source
                is KernelKeepFetch.Refused -> return KernelKeptPrepared.Unread(read.reason)
            }
        }
        val portrait = portrait(composed)
        return withContext(Dispatchers.Default) {
            try {
                parcel(source, described(composed.message, composed.files, files).signedBy(portrait), files, account, now)
            } catch (_: IOException) {
                KernelKeptPrepared.Unread(KernelKeepRefusal.UNREADABLE)
            }
        }
    }

    /** Le visage que l'écran a déjà montré, en petit ; son absence n'empêche jamais de garder (#26550). */
    private suspend fun portrait(composed: KernelKeptComposed): KernelKeptImage? {
        val asked = composed.portrait ?: return null
        val shown = fetcher.onDevice(asked) ?: return null
        return withContext(Dispatchers.Default) {
            try {
                thumbnails.portrait(shown, shown.mimeType(asked))?.let(KernelKeptImage::of)
            } catch (_: IOException) {
                null
            }
        }
    }

    private fun KernelKeptMessage.signedBy(portrait: KernelKeptImage?): KernelKeptMessage = copy(author = author.copy(avatar = portrait))

    /** Le type que les octets disent, et la petite image des pièces d'origine. */
    private fun described(message: KernelKeptMessage, requests: List<KernelKeepRequest>, files: List<KernelPlainSource>): KernelKeptMessage =
        message.copy(
            pieces = message.pieces.mapIndexed { rank, piece ->
                val mime = files[rank].mimeType(requests[rank])
                val preview = if (piece.role == KernelKeptPiece.ORIGINAL) thumbnails.make(files[rank], mime) else null
                piece.copy(mimeType = mime, preview = preview?.let(KernelKeptImage::of))
            },
        )

    private fun parcel(source: KernelKeptSource, message: KernelKeptMessage, files: List<KernelPlainSource>, account: String, now: Long): KernelKeptPrepared {
        val originals = message.pieces.filter { it.role == KernelKeptPiece.ORIGINAL }
        val subject = KernelKeptSubject.Message(
            id = source.message.id,
            author = message.author.displayName,
            excerpt = message.text?.served(source.preferredLanguages),
            messageType = message.messageType,
            categories = originals.map { KernelCategory.inferred(it.mimeType) },
            thumbnail = originals.firstNotNullOfOrNull { it.preview }?.bytes(),
        )
        return when (val composition = KernelKeptDraft.compose(message, files, account, now)) {
            is KernelKeptComposition.Ready -> KernelKeptPrepared.Ready(KernelKeptParcel.of(subject, composition.draft, source.recheck))
            KernelKeptComposition.TooLarge -> KernelKeptPrepared.TooLarge
            KernelKeptComposition.Invalid -> KernelKeptPrepared.Invalid
        }
    }
}
