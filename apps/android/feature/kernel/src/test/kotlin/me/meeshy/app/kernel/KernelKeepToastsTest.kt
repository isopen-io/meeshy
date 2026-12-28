package me.meeshy.app.kernel

import android.content.Context
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.feature.kernel.R
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Relecture 2 de la PR #24615 (#24445) : ce que la garde DIT, sur le vrai présentateur de toasts — sa déduplication de
 * 2 s comprise, qu'un annonceur de test ne voit pas.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class KernelKeepToastsTest {

    private val context: Context = RuntimeEnvironment.getApplication()
    private val center = FeedbackToastCenter()
    private val toasts = KernelKeepToasts(context, center, KernelKeepNavigator(), CoroutineScope(Dispatchers.Unconfined))

    @Test
    fun `un ajout sans code se dit en cours, sans rien proposer`() {
        toasts.adding()

        val said = checkNotNull(center.current.value)
        assertThat(said.message).isEqualTo(context.getString(R.string.kernel_keep_adding))
        assertThat(said.kind).isEqualTo(FeedbackToastKind.INFO)
        assertThat(said.isTappable).isFalse()
    }

    private fun saidKept(vararg items: KernelIncoming, withoutCode: Boolean): String {
        toasts.kept(items.toList(), withoutCode)
        return checkNotNull(center.current.value).also { assertThat(it.isTappable).isTrue() }.message
    }

    /** #26551 : sans code, aucune feuille ne s'ouvre ; le toast dit que le message n'est pas gardé avec sa pièce. */
    @Test
    fun `sans code, la piece d'un message se dit gardee sans lui`() {
        val piece = keptMedia("plage.jpg", source = KernelKeepSource.CONVERSATION)
        val fromThePhone = keptMedia("du-telephone.jpg")
        val images = context.getString(R.string.kernel_keep_done, context.getString(R.string.kernel_category_image))
        val open = context.getString(R.string.kernel_keep_open)
        val pieceOnly = context.getString(R.string.kernel_kept_goes_pieceOnly)

        assertThat(saidKept(piece, withoutCode = true)).isEqualTo("$images. $pieceOnly · $open")
        assertThat(saidKept(fromThePhone, piece, withoutCode = true))
            .isEqualTo("${context.getString(R.string.kernel_keep_done_many, 2)}. $pieceOnly · $open")
        assertThat(saidKept(fromThePhone, withoutCode = true)).isEqualTo("$images · $open")
    }

    @Test
    fun `avec le code, la feuille l'a deja dit`() {
        assertThat(saidKept(keptMedia("plage.jpg", source = KernelKeepSource.CONVERSATION), withoutCode = false))
            .doesNotContain(context.getString(R.string.kernel_kept_goes_pieceOnly))
    }

    @Test
    fun `a file this phone cannot hold right now is said short of memory, never too large for the Kernel`() {
        toasts.refused(KernelKeepRefusal.DEVICE_MEMORY, name = null, forget = {}) {}

        val said = center.current.value?.message
        assertThat(said).isEqualTo(context.getString(R.string.kernel_keep_device_memory))
        assertThat(said).isNotEqualTo(context.getString(R.string.kernel_keep_tooLarge))
    }

    @Test
    fun `a stopped keep names what failed, above its reason and what is already kept`() {
        toasts.stopped(null, kept = 1, total = 3, failed = listOf("b.jpg", "c.mp4")) {}

        val lines = center.current.value!!.message.lines()
        assertThat(lines[0]).isEqualTo("b.jpg · c.mp4")
        assertThat(lines[1]).isEqualTo(context.getString(R.string.kernel_keep_interrupted))
        assertThat(lines[2]).startsWith(context.getString(R.string.kernel_keep_partial, 1, 3))
        assertThat(lines[2]).endsWith(context.getString(R.string.kernel_retry))
    }

    @Test
    fun `a long list says its first names and how many follow, a long name keeps its extension`() {
        val long = "x".repeat(80) + ".pdf"
        toasts.stopped(null, kept = 0, total = 5, failed = listOf("a.jpg", "b.jpg", "c.jpg", "d.jpg", "e.jpg")) {}
        assertThat(center.current.value!!.message.lines()[0]).isEqualTo("a.jpg · b.jpg · c.jpg · +2")

        toasts.refused(KernelKeepRefusal.TOO_LARGE, name = long, forget = {}) {}
        val (name, reason) = center.current.value!!.message.lines()
        assertThat(name.length).isLessThan(40)
        assertThat(name).endsWith(".pdf")
        assertThat(reason).isEqualTo(context.getString(R.string.kernel_keep_tooLarge))
    }

    @Test
    fun `retry touched at once and refused again, still offline, says so again`() {
        var tries = 0
        fun refuse() {
            tries++
            toasts.refused(KernelKeepRefusal.UNREACHABLE, name = null, forget = {}) { refuse() }
        }
        refuse()
        val first = center.current.value!!

        center.tap(first.id)

        assertThat(tries).isEqualTo(2)
        val again = center.current.value
        assertThat(again?.id).isNotEqualTo(first.id)
        assertThat(again?.message).isEqualTo(first.message)
        assertThat(again?.isTappable).isTrue()
    }

    @Test
    fun `a withdrawn retry takes its own toast away, never the one shown since`() {
        var retried = 0
        toasts.stopped(null, kept = 0, total = 1, failed = listOf("a.jpg")) { retried++ }
        val offered = center.current.value!!

        toasts.retryWithdrawn()
        center.tap(offered.id)

        assertThat(center.current.value).isNull()
        assertThat(retried).isEqualTo(0)

        toasts.stopped(null, kept = 0, total = 2, failed = listOf("a.jpg", "b.jpg")) {}
        center.show("Autre chose")
        toasts.retryWithdrawn()

        assertThat(center.current.value?.message).isEqualTo("Autre chose")
    }

    @Test
    fun `a retry covered by another toast comes back after it, and is forgotten only once left alone`() {
        var forgotten = 0
        var retried = 0
        toasts.stopped(null, kept = 0, total = 1, failed = listOf("a.jpg"), forget = { forgotten++ }) { retried++ }
        val offered = center.current.value!!

        center.show("Autre chose")
        assertThat(forgotten).isEqualTo(0)
        center.dismiss(center.current.value!!.id)

        val back = center.current.value!!
        assertThat(back.message).isEqualTo(offered.message)
        center.dismiss(back.id)
        assertThat(center.current.value).isNull()
        assertThat(listOf(forgotten, retried)).containsExactly(1, 0).inOrder()
    }

    @Test
    fun `a media maybe kept says so, never that it is not kept`() {
        toasts.maybeKept(kept = 1, total = 3, doubtful = listOf("b.jpg")) {}

        assertThat(center.current.value!!.message.lines()).containsExactly(
            "b.jpg", context.getString(R.string.kernel_keep_maybeKept), context.getString(R.string.kernel_keep_partial, 1, 3),
        ).inOrder()
    }

    /** #22821 : ce que l'hôte a prêté attend la fin du nouvel essai offert, jamais plus longtemps que son toast. */
    @Test
    fun `un refus oublie ce qu'il tenait des que personne ne peut plus le reessayer`() {
        var forgotten = 0
        toasts.refused(KernelKeepRefusal.TOO_LARGE, name = "a.mp4", forget = { forgotten++ }) {}
        assertThat(forgotten).isEqualTo(1)

        toasts.refused(KernelKeepRefusal.UNREACHABLE, name = "b.mp4", forget = { forgotten++ }) {}
        assertThat(forgotten).isEqualTo(1)
        center.dismiss(checkNotNull(center.current.value).id)
        assertThat(forgotten).isEqualTo(2)

        toasts.refused(KernelKeepRefusal.UNREACHABLE, name = "c.mp4", forget = { forgotten++ }) {}
        center.tap(checkNotNull(center.current.value).id)
        assertThat(forgotten).isEqualTo(2)
    }

    /** Un message arrêté par une coupure se réessaie d'un toucher, comme un média ; ce qui ne se lira pas mieux se dit seulement. */
    @Test
    fun `a message a cut stopped tries again on a tap, one that cannot be read only says so`() {
        val kept = KernelKeptToasts(context, center, KernelKeepNavigator(), CoroutineScope(Dispatchers.Unconfined))
        var retried = 0
        kept.unread(KernelKeepRefusal.UNREACHABLE, forget = {}) { retried++ }
        val cut = center.current.value!!
        assertThat(cut.message).startsWith(context.getString(R.string.kernel_keep_offline))
        assertThat(cut.message).endsWith(context.getString(R.string.kernel_retry))
        center.tap(cut.id)
        assertThat(retried).isEqualTo(1)

        kept.unread(KernelKeepRefusal.UNREADABLE)
        assertThat(center.current.value?.message).isEqualTo(context.getString(R.string.kernel_keep_unreadable))
        assertThat(center.current.value?.isTappable).isFalse()
    }

    /** #26612 : un sondage qui ne vient pas se nomme, et se relit d'un toucher. */
    @Test
    fun `a poll that does not come is named, and read again on a tap`() {
        val kept = KernelKeptToasts(context, center, KernelKeepNavigator(), CoroutineScope(Dispatchers.Unconfined))
        var retried = 0
        kept.pollUnavailable(forget = {}) { retried++ }

        val said = center.current.value!!
        assertThat(said.message).startsWith(context.getString(R.string.kernel_kept_poll_unavailable))
        assertThat(said.message).endsWith(context.getString(R.string.kernel_retry))
        center.tap(said.id)
        assertThat(retried).isEqualTo(1)
    }
}
