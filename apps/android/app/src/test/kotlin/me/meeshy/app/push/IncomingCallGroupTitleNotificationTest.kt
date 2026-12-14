package me.meeshy.app.push

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.IncomingCallPush
import me.meeshy.sdk.model.call.IncomingCallPushParser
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

    private fun posted(push: IncomingCallPush): Notification {
        IncomingCallNotificationPresenter(context, LaunchIntentProof(context)).show(push)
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
        assertThat(named.text(Notification.EXTRA_TITLE)).isEqualTo("Alice vous appelle")
        assertThat(distinct.text(Notification.EXTRA_SUB_TEXT)).isEqualTo("Design Team")
    }
}
