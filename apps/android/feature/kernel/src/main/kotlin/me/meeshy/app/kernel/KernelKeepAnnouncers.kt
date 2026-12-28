package me.meeshy.app.kernel

import android.content.Context
import android.text.BidiFormatter
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.format.ResolverStyle
import java.util.Locale
import java.util.concurrent.atomic.AtomicReference
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.isPieceOnly
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.feature.kernel.R
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.feedback.FeedbackToastEnd
import me.meeshy.sdk.model.feedback.FeedbackToastKind

/** Les mots d'une garde finie : ce qui a échoué, par son nom, le message, puis le geste qu'un toucher rend (« Gardé dans Images · Ouvrir »). */
internal object KernelKeepCopy {
    fun withAction(message: String, action: String): String = "$message · $action"

    /** Sans code, aucune feuille ne s'ouvre : le toast dit que le message n'est pas gardé avec sa pièce (#26551). */
    fun sayingPieceOnly(message: String, pieceOnly: String): String = "$message. $pieceOnly"

    /**
     * Ce qui a échoué, au-dessus de la raison : les premiers noms, puis combien suivent. Un nom vient parfois d'une autre
     * app : il tient sur une ligne, garde son extension, et ne change pas le sens de lecture du reste.
     */
    fun named(names: List<String>, message: String): String {
        if (names.isEmpty()) return message
        val bidi = BidiFormatter.getInstance()
        val said = names.take(NAMES).map { bidi.unicodeWrap(shortened(it)) }
        val more = listOfNotNull((names.size - NAMES).takeIf { it > 0 }?.let { "+$it" })
        return "${(said + more).joinToString(" · ")}\n$message"
    }

    private fun shortened(name: String): String {
        val line = name.replace(BLANKS, " ").trim()
        val length = line.codePointCount(0, line.length)
        if (length <= HEAD + TAIL + 1) return line
        return line.substring(0, line.offsetByCodePoints(0, HEAD)) + "…" + line.substring(line.offsetByCodePoints(0, length - TAIL))
    }

    private const val NAMES = 3
    private const val HEAD = 18
    private const val TAIL = 9
    private val BLANKS = Regex("\\s+")

    /** L'échec d'un lot dit aussi ce qui est déjà gardé. */
    fun failure(reason: String, partial: String?): String = partial?.let { "$reason\n$it" } ?: reason
}

/** Un nouvel essai proposé par un toast, un seul à la fois : touché, il repart ; parti sans l'être, il s'oublie. */
internal class KernelRetryToast(private val toasts: FeedbackToastCenter, private val appScope: CoroutineScope) {
    private class Offer(val message: String, val forget: () -> Unit, val retry: () -> Unit)

    private val offered = AtomicReference<Offer?>(null)

    fun offer(message: String, forget: () -> Unit, retry: () -> Unit) = offer(Offer(message, forget, retry))

    private fun offer(made: Offer) {
        offered.set(made)
        toasts.show(made.message, FeedbackToastKind.ERROR, onTap = { offered.getAndSet(null)?.retry?.invoke() }, onEnd = ::ended)
        if (toasts.current.value == null) ended(FeedbackToastEnd.DISMISSED)
    }

    /** Parti sans être touché, le nouvel essai s'oublie ; couvert par un AUTRE toast, il revient après lui. */
    private fun ended(end: FeedbackToastEnd) {
        val waiting = offered.get() ?: return
        when (end) {
            FeedbackToastEnd.DISMISSED -> if (offered.compareAndSet(waiting, null)) waiting.forget()
            FeedbackToastEnd.REPLACED -> appScope.launch {
                val left = toasts.current.first { it == null || it.message == waiting.message } == null
                if (left && offered.get() === waiting) offer(waiting)
            }
        }
    }

    /** Seulement le sien : un autre toast montré depuis reste. */
    fun withdraw() {
        val waiting = offered.getAndSet(null) ?: return
        toasts.current.value?.takeIf { it.message == waiting.message }?.let { toasts.dismiss(it.id) }
        waiting.forget()
    }
}

/**
 * Les toasts de la garde (miroir de `KernelKeepToasts`, iOS) : le succès est VERT et ouvre le Kernel, l'échec rouge
 * rouvre la feuille sur ce qui reste, un refus d'avant le Kernel se dit sans geste.
 */
@Singleton
class KernelKeepToasts @Inject constructor(
    @ApplicationContext private val context: Context,
    private val toasts: FeedbackToastCenter,
    private val navigator: KernelKeepNavigator,
    @KernelAppScope appScope: CoroutineScope,
) : KernelKeepAnnouncing {

    private val offered = KernelRetryToast(toasts, appScope)

    override fun adding() = toasts.show(context.getString(R.string.kernel_keep_adding), FeedbackToastKind.INFO)

    override fun kept(items: List<KernelIncoming>, withoutCode: Boolean) {
        val done = items.singleOrNull()
            ?.let { context.getString(R.string.kernel_keep_done, context.getString(categoryTitleRes(it.category))) }
            ?: context.getString(R.string.kernel_keep_done_many, items.size)
        val saysPieceOnly = withoutCode && items.any { it.isPieceOnly }
        val message = if (saysPieceOnly) KernelKeepCopy.sayingPieceOnly(done, context.getString(R.string.kernel_kept_goes_pieceOnly)) else done
        toasts.show(
            KernelKeepCopy.withAction(message, context.getString(R.string.kernel_keep_open)),
            FeedbackToastKind.SUCCESS,
            onTap = navigator::kernel,
        )
    }

    override fun stopped(problem: KernelProblem?, kept: Int, total: Int, failed: List<String>, forget: () -> Unit, retry: () -> Unit) {
        val reason = context.getString(problem?.let(::problemRes) ?: R.string.kernel_keep_interrupted)
        val said = KernelKeepCopy.withAction(KernelKeepCopy.failure(reason, partial(kept, total)), context.getString(R.string.kernel_retry))
        offered.offer(KernelKeepCopy.named(failed, said), forget, retry)
    }

    override fun maybeKept(kept: Int, total: Int, doubtful: List<String>, forget: () -> Unit, retry: () -> Unit) {
        val said = KernelKeepCopy.failure(context.getString(R.string.kernel_keep_maybeKept), partial(kept, total))
        offered.offer(KernelKeepCopy.named(doubtful, said), forget, retry)
    }

    override fun unconfirmed() = toasts.show(context.getString(R.string.kernel_keep_unconfirmed), FeedbackToastKind.ERROR)

    private fun partial(kept: Int, total: Int): String? = context.getString(R.string.kernel_keep_partial, kept, total).takeIf { kept > 0 }

    override fun retryWithdrawn() = offered.withdraw()

    /**
     * Trop lourd (pour le Kernel, ou pour la mémoire libre de ce téléphone) ou introuvable se disent sans geste ; une
     * coupure réseau se réessaie d'un toucher.
     */
    override fun refused(reason: KernelKeepRefusal, name: String?, forget: () -> Unit, retry: () -> Unit) {
        fun said(message: String) = KernelKeepCopy.named(listOfNotNull(name), message)
        if (reason == KernelKeepRefusal.UNREACHABLE) {
            val message = said(KernelKeepCopy.withAction(context.getString(R.string.kernel_keep_offline), context.getString(R.string.kernel_retry)))
            val before = toasts.current.value?.id
            toasts.show(message, FeedbackToastKind.ERROR, onTap = retry, onEnd = { forget() })
            if (toasts.current.value?.id.let { it == null || it == before }) forget()
            return
        }
        val why = when (reason) {
            KernelKeepRefusal.TOO_LARGE -> R.string.kernel_keep_tooLarge
            KernelKeepRefusal.DEVICE_MEMORY -> R.string.kernel_keep_device_memory
            else -> R.string.kernel_keep_unreadable
        }
        toasts.show(said(context.getString(why)), FeedbackToastKind.ERROR)
        forget()
    }
}

/** Les toasts d'un message (#26055) ou d'un lien (#26059) gardé, mêmes gestes que ceux d'un média. */
@Singleton
class KernelKeptToasts @Inject constructor(
    @ApplicationContext private val context: Context,
    private val toasts: FeedbackToastCenter,
    private val navigator: KernelKeepNavigator,
    @KernelAppScope appScope: CoroutineScope,
) : KernelKeptAnnouncing {

    private val offered = KernelRetryToast(toasts, appScope)

    override fun kept(thing: KernelKeptThing) = inKernel(thing.said(R.string.kernel_kept_done, R.string.kernel_bookmark_done))

    override fun alreadyKept() = inKernel(R.string.kernel_kept_already)

    private fun inKernel(message: Int) = toasts.show(
        KernelKeepCopy.withAction(context.getString(message), context.getString(R.string.kernel_keep_open)),
        FeedbackToastKind.SUCCESS,
        onTap = navigator::kernel,
    )

    private fun KernelKeptThing.said(message: Int, link: Int): Int = if (this == KernelKeptThing.MESSAGE) message else link

    override fun inProgress(thing: KernelKeptThing) = refuse(thing.said(R.string.kernel_kept_inProgress, R.string.kernel_bookmark_inProgress))

    override fun notKept(thing: KernelKeptThing) = refuse(
        when (thing) {
            KernelKeptThing.MESSAGE -> R.string.kernel_kept_notKept
            KernelKeptThing.PUBLICATION -> R.string.kernel_bookmark_notKept
            KernelKeptThing.COMMUNITY -> R.string.kernel_bookmark_community_notKept
        },
    )

    override fun refused(refusal: KernelKeptRefusal) = refuse(
        when (refusal) {
            KernelKeptRefusal.GONE -> R.string.kernel_kept_refusal_gone
            KernelKeptRefusal.PROTECTED -> R.string.kernel_kept_refusal_protected
            KernelKeptRefusal.LIVE_PLACE -> R.string.kernel_kept_refusal_livePlace
            KernelKeptRefusal.NOT_A_PERSON -> R.string.kernel_kept_refusal_notAPerson
            KernelKeptRefusal.NOT_SENT -> R.string.kernel_kept_refusal_notSent
            KernelKeptRefusal.UNDECRYPTED -> R.string.kernel_kept_refusal_undecrypted
            KernelKeptRefusal.UNKNOWN_TYPE -> R.string.kernel_kept_refusal_unknownType
        },
    )

    /** Une coupure se réessaie d'un toucher ; le reste se dit sans geste. */
    override fun unread(reason: KernelKeepRefusal, forget: () -> Unit, retry: (() -> Unit)?) {
        val message = when (reason) {
            KernelKeepRefusal.TOO_LARGE -> R.string.kernel_kept_tooLarge
            KernelKeepRefusal.DEVICE_MEMORY -> R.string.kernel_keep_device_memory
            KernelKeepRefusal.UNREADABLE -> R.string.kernel_keep_unreadable
            KernelKeepRefusal.UNREACHABLE -> R.string.kernel_keep_offline
        }
        if (retry == null) refuse(message) else offered.offer(again(context.getString(message)), forget, retry)
    }

    override fun pollUnavailable(forget: () -> Unit, retry: () -> Unit) =
        offered.offer(again(context.getString(R.string.kernel_kept_poll_unavailable)), forget, retry)

    override fun tooLarge() = refuse(R.string.kernel_kept_tooLarge)

    override fun unconfirmed(thing: KernelKeptThing) = refuse(thing.said(R.string.kernel_kept_unconfirmed, R.string.kernel_bookmark_unconfirmed))

    private fun refuse(message: Int) = toasts.show(context.getString(message), FeedbackToastKind.ERROR)

    override fun stopped(problem: KernelProblem?, forget: () -> Unit, retry: () -> Unit) {
        val reason = context.getString(problem?.let(::problemRes) ?: R.string.kernel_keep_interrupted)
        offered.offer(again(reason), forget, retry)
    }

    private fun again(reason: String): String = KernelKeepCopy.withAction(reason, context.getString(R.string.kernel_retry))

    override fun maybeKept(thing: KernelKeptThing, forget: () -> Unit, retry: () -> Unit) =
        offered.offer(context.getString(thing.said(R.string.kernel_kept_maybeKept, R.string.kernel_bookmark_maybeKept)), forget, retry)

    override fun retryWithdrawn() = offered.withdraw()
}

/** Le nom d'un média sans nom, comme une pièce rangée depuis l'appareil : « Photo 2026-12-18 09.41.07 ». */
class ContextKernelKeepLabels @Inject constructor(@ApplicationContext private val context: Context) : KernelKeepLabels {
    override fun untitled(category: KernelCategory): String = context.getString(
        when (category) {
            KernelCategory.IMAGE -> R.string.kernel_add_name_photo
            KernelCategory.VIDEO -> R.string.kernel_add_name_video
            KernelCategory.AUDIO -> R.string.kernel_add_name_audio
            KernelCategory.DOCUMENT -> R.string.kernel_add_name_document
        },
    )

    override fun stamp(epochMs: Long): String = KernelKeepStamp.format(epochMs, ZoneId.systemDefault())
}

/** L'instant d'un nom de média, à l'heure de l'appareil : sans deux-points, qu'aucun système de fichiers ne refuse. */
internal object KernelKeepStamp {
    private val PATTERN = DateTimeFormatter.ofPattern("yyyy-MM-dd HH.mm.ss", Locale.ROOT)
    private val CAPTURED = DateTimeFormatter.ofPattern("uuuu:MM:dd HH:mm:ss", Locale.ROOT).withResolverStyle(ResolverStyle.STRICT)

    fun format(epochMs: Long, zone: ZoneId): String = PATTERN.format(Instant.ofEpochMilli(epochMs).atZone(zone))

    /** L'heure de l'EXIF (« 2024:07:14 18:32:05 »), celle du lieu de la prise ; `null` si elle n'en est pas une. */
    fun ofCapture(exif: String): String? = try {
        PATTERN.format(LocalDateTime.parse(exif.trim(), CAPTURED))
    } catch (_: DateTimeParseException) {
        null
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelKeepModule {
    @Binds
    fun bindFetching(impl: KernelKeepMediaFetcher): KernelKeepFetching

    @Binds
    fun bindAccount(impl: SessionKernelKeepAccount): KernelKeepAccount

    @Binds
    fun bindAnnouncing(impl: KernelKeepToasts): KernelKeepAnnouncing

    @Binds
    fun bindKeptAnnouncing(impl: KernelKeptToasts): KernelKeptAnnouncing

    @Binds
    fun bindLabels(impl: ContextKernelKeepLabels): KernelKeepLabels

    @Binds
    fun bindThumbnails(impl: DeviceKernelKeepThumbnails): KernelKeepThumbnails
}
