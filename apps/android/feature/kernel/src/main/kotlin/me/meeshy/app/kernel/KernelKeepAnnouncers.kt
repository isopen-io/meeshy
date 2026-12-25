package me.meeshy.app.kernel

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.feature.kernel.R
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.feedback.FeedbackToastKind

/** Les mots d'une garde finie : le message, puis le geste qu'un toucher rend (« Gardé dans Images · Ouvrir »). */
internal object KernelKeepCopy {
    fun withAction(message: String, action: String): String = "$message · $action"

    /** L'échec d'un lot dit aussi ce qui est déjà gardé. */
    fun failure(reason: String, partial: String?): String = partial?.let { "$reason\n$it" } ?: reason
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
) : KernelKeepAnnouncing {

    @Volatile
    private var offered: Long? = null

    override fun kept(items: List<KernelIncoming>) {
        val message = items.singleOrNull()
            ?.let { context.getString(R.string.kernel_keep_done, context.getString(categoryTitleRes(it.category))) }
            ?: context.getString(R.string.kernel_keep_done_many, items.size)
        toasts.show(
            KernelKeepCopy.withAction(message, context.getString(R.string.kernel_keep_open)),
            FeedbackToastKind.SUCCESS,
            onTap = navigator::kernel,
        )
    }

    override fun stopped(problem: KernelProblem?, kept: Int, total: Int, retry: () -> Unit) {
        val reason = context.getString(problem?.let(::problemRes) ?: R.string.kernel_keep_interrupted)
        val partial = context.getString(R.string.kernel_keep_partial, kept, total).takeIf { kept > 0 }
        toasts.show(
            KernelKeepCopy.withAction(KernelKeepCopy.failure(reason, partial), context.getString(R.string.kernel_retry)),
            FeedbackToastKind.ERROR,
            onTap = retry,
        )
        offered = toasts.current.value?.id
    }

    /** Seulement le sien : un autre toast montré depuis reste. */
    override fun retryWithdrawn() {
        offered?.let(toasts::dismiss)
        offered = null
    }

    /**
     * Trop lourd (pour le Kernel, ou pour la mémoire libre de ce téléphone) ou introuvable se disent sans geste ; une
     * coupure réseau se réessaie d'un toucher.
     */
    override fun refused(reason: KernelKeepRefusal, retry: () -> Unit) {
        when (reason) {
            KernelKeepRefusal.TOO_LARGE -> toasts.show(context.getString(R.string.kernel_keep_tooLarge), FeedbackToastKind.ERROR)
            KernelKeepRefusal.DEVICE_MEMORY -> toasts.show(context.getString(R.string.kernel_keep_device_memory), FeedbackToastKind.ERROR)
            KernelKeepRefusal.UNREADABLE -> toasts.show(context.getString(R.string.kernel_keep_unreadable), FeedbackToastKind.ERROR)
            KernelKeepRefusal.UNREACHABLE -> toasts.show(
                KernelKeepCopy.withAction(context.getString(R.string.kernel_keep_offline), context.getString(R.string.kernel_retry)),
                FeedbackToastKind.ERROR,
                onTap = retry,
            )
        }
    }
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

    fun format(epochMs: Long, zone: ZoneId): String = PATTERN.format(Instant.ofEpochMilli(epochMs).atZone(zone))
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelKeepModule {
    @Binds
    fun bindFetching(impl: KernelKeepHttpFetcher): KernelKeepFetching

    @Binds
    fun bindAccount(impl: SessionKernelKeepAccount): KernelKeepAccount

    @Binds
    fun bindAnnouncing(impl: KernelKeepToasts): KernelKeepAnnouncing

    @Binds
    fun bindLabels(impl: ContextKernelKeepLabels): KernelKeepLabels
}
