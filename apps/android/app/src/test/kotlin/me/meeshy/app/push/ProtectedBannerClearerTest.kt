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
import me.meeshy.sdk.lock.InMemoryOpenAccount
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

    private fun post(id: Int, about: String, tag: String? = null, isSealed: Boolean = false, to: String? = null) {
        val banner: Notification = NotificationCompat.Builder(context, "meeshy_messages_v2")
            .setSmallIcon(R.drawable.ic_stat_meeshy)
            .addExtras(
                Bundle().apply {
                    putString(ConversationBannerExtra.ABOUT_KEY, about)
                    putBoolean(ConversationBannerExtra.SEALED_KEY, isSealed)
                    to?.let { putString(ConversationBannerExtra.ACCOUNT_KEY, it) }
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

    @Test
    fun `le code d'un compte ne retire que ses bannieres a lui, et celles qui ne disent pas a qui elles sont`() =
        runTest(UnconfinedTestDispatcher()) {
            val account = InMemoryOpenAccount("ada")
            val locks = InMemoryConversationLockStore(account = account).apply { setMasterPin("123456") }
            post(id = 1, about = "c1", to = "ada")
            post(id = 2, about = "c1", to = "bob")
            post(id = 3, about = "c1")
            ProtectedBannerClearer(locks, context).start(backgroundScope)

            locks.setLock("c1", "1234")

            assertThat(remaining()).containsExactly(2)
        }

    private fun postBeforeTheUpdate(id: Int, tag: String? = null, group: String? = null, isSummary: Boolean = false) = manager.notify(
        tag,
        id,
        NotificationCompat.Builder(context, "meeshy_messages_v2")
            .setSmallIcon(R.drawable.ic_stat_meeshy)
            .setGroup(group)
            .setGroupSummary(isSummary)
            .build(),
    )

    /** Avant #26800, seul le groupe d'une réaction ou d'un appel manqué dit de quel chat ils parlent ; FCM, lui, met une étiquette. */
    @Test
    fun `une banniere posee avant la mise a jour part aussi, reconnue a son groupe ou a son etiquette`() =
        runTest(UnconfinedTestDispatcher()) {
            val locks = InMemoryConversationLockStore().apply { setMasterPin("123456") }
            postBeforeTheUpdate(id = 1, group = "conversation:c1")
            postBeforeTheUpdate(id = 2, group = "conversation:c1:bob")
            postBeforeTheUpdate(id = 3, tag = "c1")
            postBeforeTheUpdate(id = 4, group = "conversation:c2")
            postBeforeTheUpdate(id = 5, group = "post:c1")
            postBeforeTheUpdate(id = 6, group = "conversation:c1", isSummary = true)
            ProtectedBannerClearer(locks, context).start(backgroundScope)

            locks.setLock("c1", "1234")

            assertThat(remaining()).containsExactly(4, 5, 6)
        }
}
