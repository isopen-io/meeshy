package me.meeshy.app.push

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.push.MeeshyFcmService.Companion.EXTRA_CALLER_NAME
import me.meeshy.app.push.MeeshyFcmService.Companion.EXTRA_GROUP_TITLE
import me.meeshy.app.push.MeeshyFcmService.Companion.EXTRA_IS_GROUP_CONVERSATION
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.InMemoryOpenAccount
import me.meeshy.sdk.model.call.IncomingCallPush
import me.meeshy.sdk.model.call.IncomingCallPushParser
import me.meeshy.sdk.model.security.InMemorySecureStore
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * #23842 — téléphone déverrouillé, la notification d'un appel de groupe nomme le groupe qui sonne : le titre reste
 * celui de qui appelle (comme iOS), le groupe vient en sous-texte. Un tête-à-tête rend exactement la notification d'avant.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [28, 34])
class IncomingCallGroupTitleNotificationTest {

    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun push(vararg extra: Pair<String, String>): IncomingCallPush =
        IncomingCallPushParser.parse(
            mapOf(
                "type" to "call",
                "callId" to "call-23842-${extra.toList().hashCode()}",
                "conversationId" to "g-1",
                "callerName" to "Alice",
                "isVideo" to "false",
            ) + extra,
        )!!

    private fun posted(push: IncomingCallPush, locks: ConversationLockStore = InMemoryConversationLockStore()): Notification {
        IncomingCallNotificationPresenter(context, LaunchIntentProof(context), locks = locks).show(push)
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        return shadowOf(manager).getNotification(push.callId.hashCode())
    }

    private fun Notification.text(key: String): String? = extras.getCharSequence(key)?.toString()

    @Test
    fun `#23842 a titled group ring names the group under the caller`() {
        val notification = posted(push("conversationType" to "group", "conversationTitle" to "  Design Team "))

        assertThat(notification.text(Notification.EXTRA_SUB_TEXT)).isEqualTo("Design Team")
        assertThat(notification.text(Notification.EXTRA_TITLE)).isEqualTo("Alice")
    }

    @Test
    fun `#23842 a one-to-one ring keeps its title and carries no sub-text`() {
        val notification = posted(push("conversationType" to "direct", "conversationTitle" to "Alice"))

        assertThat(notification.text(Notification.EXTRA_SUB_TEXT)).isNull()
        assertThat(notification.text(Notification.EXTRA_TITLE)).isEqualTo("Alice")
    }

    private val groupRing = push("conversationType" to "group", "conversationTitle" to "Design Team")

    private fun assertCallerWithoutGroup(notification: Notification) {
        assertThat(notification.text(Notification.EXTRA_TITLE)).isEqualTo("Alice")
        assertThat(notification.text(Notification.EXTRA_SUB_TEXT)).isNull()
        val opened = shadowOf(notification.contentIntent).savedIntent
        assertThat(opened.getStringExtra(EXTRA_CALLER_NAME)).isEqualTo("Alice")
        assertThat(opened.hasExtra(EXTRA_GROUP_TITLE)).isFalse()
        assertThat(opened.getBooleanExtra(EXTRA_IS_GROUP_CONVERSATION, false)).isTrue()
    }

    @Test
    fun `#26800 the ring of a group with a code names the caller, never the group, and takes no written answer`() {
        // Un autre appel : sur un même `callId`, Robolectric fusionne les extras du PendingIntent, qu'Android remplace.
        val openRing = push("conversationType" to "group", "conversationTitle" to "Design Team", "callId" to "call-open")
        val open = posted(openRing).actions.orEmpty().size
        val locks = InMemoryConversationLockStore().apply { setMasterPin("123456"); setLock("g-1", "1234") }

        val notification = posted(groupRing, locks)

        assertCallerWithoutGroup(notification)
        assertThat(notification.actions.orEmpty().any { it.remoteInputs?.isNotEmpty() == true }).isFalse()
        assertThat(notification.actions.orEmpty().size).isEqualTo(open - 1)
    }

    @Test
    fun `#20764 a code set by another account does not hide the group from the account being called`() {
        val locks = InMemoryOpenAccount("ada").let { account ->
            InMemoryConversationLockStore(account = account).apply {
                setLock("g-1", "1234")
                account.id = "me"
            }
        }
        val named = arrayOf("conversationType" to "group", "conversationTitle" to "Design Team")

        assertThat(posted(push(*named, "callId" to "call-me", "recipientUserId" to "me"), locks).text(Notification.EXTRA_SUB_TEXT))
            .isEqualTo("Design Team")
        assertCallerWithoutGroup(posted(push(*named, "callId" to "call-ada", "recipientUserId" to "ada"), locks))
        assertCallerWithoutGroup(posted(push(*named, "callId" to "call-unnamed"), locks))
    }

    @Test
    fun `#26800 a code that cannot be read hides the group of the ring too`() {
        val locks = InMemoryConversationLockStore(vault = InMemorySecureStore(allUnreadable = true))

        assertCallerWithoutGroup(posted(groupRing, locks))
    }

    @Test
    fun `#23842 an untitled group ring carries no sub-text`() {
        val notification = posted(push("conversationType" to "group"))

        assertThat(notification.text(Notification.EXTRA_SUB_TEXT)).isNull()
        assertThat(notification.text(Notification.EXTRA_TITLE)).isEqualTo("Alice")
    }

    @Test
    fun `#23865 a group named like its caller does not repeat the caller under the title`() {
        val notification = posted(push("conversationType" to "group", "conversationTitle" to "Alice"))

        assertThat(notification.text(Notification.EXTRA_SUB_TEXT)).isNull()
        assertThat(notification.text(Notification.EXTRA_TITLE)).isEqualTo("Alice")
    }

    @Test
    fun `#23865 a group named like its caller up to surrounding spaces carries no sub-text`() {
        val notification = posted(
            push("conversationType" to "group", "conversationTitle" to "  Alice ", "callerName" to " Alice  "),
        )

        assertThat(notification.text(Notification.EXTRA_SUB_TEXT)).isNull()
    }

    @Test
    fun `#23865 a server-localized title still compares the group with the caller, not with the sentence`() {
        val named = posted(push("conversationType" to "group", "conversationTitle" to "Alice", "title" to "Alice vous appelle"))
        val distinct = posted(
            push("conversationType" to "group", "conversationTitle" to "Design Team", "title" to "Alice vous appelle"),
        )

        assertThat(named.text(Notification.EXTRA_SUB_TEXT)).isNull()
        assertThat(distinct.text(Notification.EXTRA_SUB_TEXT)).isEqualTo("Design Team")
    }
}
