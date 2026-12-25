package me.meeshy.app.kernel

import android.content.Context
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.feature.kernel.R
import me.meeshy.sdk.feedback.FeedbackToastCenter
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
    private val toasts = KernelKeepToasts(context, center, KernelKeepNavigator())

    @Test
    fun `a file this phone cannot hold right now is said short of memory, never too large for the Kernel`() {
        toasts.refused(KernelKeepRefusal.DEVICE_MEMORY) {}

        val said = center.current.value?.message
        assertThat(said).isEqualTo(context.getString(R.string.kernel_keep_device_memory))
        assertThat(said).isNotEqualTo(context.getString(R.string.kernel_keep_tooLarge))
    }

    @Test
    fun `retry touched at once and refused again, still offline, says so again`() {
        var tries = 0
        fun refuse() {
            tries++
            toasts.refused(KernelKeepRefusal.UNREACHABLE) { refuse() }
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
        toasts.stopped(null, kept = 0, total = 1) { retried++ }
        val offered = center.current.value!!

        toasts.retryWithdrawn()
        center.tap(offered.id)

        assertThat(center.current.value).isNull()
        assertThat(retried).isEqualTo(0)

        toasts.stopped(null, kept = 0, total = 2) {}
        center.show("Autre chose")
        toasts.retryWithdrawn()

        assertThat(center.current.value?.message).isEqualTo("Autre chose")
    }
}
