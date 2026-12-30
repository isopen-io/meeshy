package me.meeshy.app.push

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.app.R
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Une bannière posée avant le code d'un chat le nomme encore, avec ses boutons : le code la retire (#26800). */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [28])
class ProtectedBannerClearerTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    @Before
    fun setUp() {
        manager.cancelAll()
    }

    private fun post(id: Int, about: String, tag: String? = null, isSealed: Boolean = false) {
        val banner: Notification = NotificationCompat.Builder(context, "meeshy_messages_v2")
            .setSmallIcon(R.drawable.ic_stat_meeshy)
            .addExtras(
                Bundle().apply {
                    putString(ConversationBannerExtra.ABOUT_KEY, about)
                    putBoolean(ConversationBannerExtra.SEALED_KEY, isSealed)
                },
            )
            .build()
        manager.notify(tag, id, banner)
    }

    private fun remaining(): List<Int> = manager.activeNotifications.map { it.id }

    @Test
    fun `un code pose retire toute banniere de ce chat, appel manque et reaction compris, et laisse les autres`() =
        runTest(UnconfinedTestDispatcher()) {
            val locks = InMemoryConversationLockStore().apply { setMasterPin("123456") }
            post(id = 1, about = "c1")
            post(id = 2, about = "c1", tag = "n2")
            post(id = 3, about = "c2")
            ProtectedBannerClearer(locks, context).start(backgroundScope)

            locks.setLock("c1", "1234")

            assertThat(remaining()).containsExactly(3)
        }

    @Test
    fun `au depart de l app une banniere neutre reste, et une banniere d avant le code part`() = runTest(UnconfinedTestDispatcher()) {
        val locks = InMemoryConversationLockStore().apply { setMasterPin("123456"); setLock("c1", "1234") }
        post(id = 1, about = "c1", isSealed = true)
        post(id = 2, about = "c1")
        ProtectedBannerClearer(locks, context).start(backgroundScope)

        locks.setLock("c2", "1234")

        assertThat(remaining()).containsExactly(1)
    }
}
