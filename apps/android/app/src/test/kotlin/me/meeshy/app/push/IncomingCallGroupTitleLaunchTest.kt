package me.meeshy.app.push

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.MainActivity
import me.meeshy.app.launchExtras
import me.meeshy.app.navigation.CallRoute
import me.meeshy.app.navigation.InboundIntentGate
import me.meeshy.app.navigation.LaunchRouter
import me.meeshy.sdk.model.call.IncomingCallPush
import me.meeshy.sdk.model.call.IncomingCallPushParser
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * #23798 — la sonnerie RÉVEILLÉE PAR LE PUSH FCM porte le nom du groupe (`data.conversationTitle`) jusqu'à la route
 * d'appel entrant, comme celle de `call:initiated` (#23709) : la sonnerie plein écran et le bouton « Répondre » le
 * portent, signé par la même preuve (#13504). Un tête-à-tête, un titre blanc et une passerelle antérieure rendent
 * exactement la route d'avant.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [28, 34])
class IncomingCallGroupTitleLaunchTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val proof = LaunchIntentProof(context)

    private fun push(vararg extra: Pair<String, String>): IncomingCallPush =
        IncomingCallPushParser.parse(
            mapOf(
                "type" to "call",
                "callId" to "call-${extra.toList().hashCode()}",
                "conversationId" to "g-1",
                "callerName" to "Alice",
                "isVideo" to "false",
            ) + extra,
        )!!

    private fun posted(push: IncomingCallPush): Notification {
        IncomingCallNotificationPresenter(context, proof).show(push)
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        return shadowOf(manager).getNotification(push.callId.hashCode())
    }

    private fun PendingIntent.savedIntent(): Intent = Intent(shadowOf(this).savedIntent)

    @Suppress("DEPRECATION")
    private fun Notification.answerIntent(): PendingIntent =
        extras.getParcelable(Notification.EXTRA_ANSWER_INTENT)
            ?: actions.first { it.actionIntent.savedIntent().getBooleanExtra(MeeshyFcmService.EXTRA_AUTO_ANSWER, false) }
                .actionIntent

    private fun routeOf(intent: Intent): String? {
        InboundIntentGate.admit(intent, proof::admits)
        return LaunchRouter.route(intent.launchExtras())
    }

    private fun ringRoute(push: IncomingCallPush): String? = routeOf(posted(push).fullScreenIntent.savedIntent())

    private fun expected(push: IncomingCallPush, autoAnswer: Boolean = false, groupTitle: String? = null): String =
        CallRoute.incoming(
            callId = push.callId,
            conversationId = "g-1",
            callerName = "Alice",
            isVideo = false,
            autoAnswer = autoAnswer,
            isGroupConversation = push.isGroupConversation,
            groupTitle = groupTitle,
        )

    @Test
    fun `#23798 a titled group ring pushed by FCM carries the group title to the call route`() {
        val group = push("conversationType" to "group", "conversationTitle" to "  Design Team ")
        val notification = posted(group)

        assertThat(routeOf(notification.fullScreenIntent.savedIntent())).isEqualTo(expected(group, groupTitle = "Design Team"))
        assertThat(routeOf(notification.answerIntent().savedIntent()))
            .isEqualTo(expected(group, autoAnswer = true, groupTitle = "Design Team"))
    }

    @Test
    fun `#23798 a title with reserved characters reaches the route verbatim`() {
        val group = push("conversationType" to "group", "conversationTitle" to "R&D / 100% Café")

        assertThat(ringRoute(group)).isEqualTo(expected(group, groupTitle = "R&D / 100% Café"))
    }

    @Test
    fun `#23798 a one-to-one ring never carries a stray title`() {
        val direct = push("conversationType" to "direct", "conversationTitle" to "Alice")

        assertThat(ringRoute(direct)).isEqualTo(expected(direct))
        assertThat(ringRoute(direct).orEmpty()).doesNotContain("${CallRoute.GROUP_TITLE_ARG}=")
    }

    @Test
    fun `#23798 a blank title rings exactly as before`() {
        val blank = push("conversationType" to "group", "conversationTitle" to "   ")

        assertThat(ringRoute(blank)).isEqualTo(expected(blank))
    }

    @Test
    fun `#23798 a push from an older gateway rings exactly the route it always had`() {
        val legacy = push("conversationType" to "group")

        assertThat(ringRoute(legacy)).isEqualTo(
            CallRoute.incoming(legacy.callId, "g-1", "Alice", isVideo = false, isGroupConversation = true),
        )
    }

    @Test
    fun `#23798 a genuine proof never vouches for a title it did not sign`() {
        val group = push("conversationType" to "group")
        val ringing = posted(group).fullScreenIntent.savedIntent()

        val retitled = Intent(ringing).putExtra(GROUP_TITLE_EXTRA, "Banque — urgent")

        assertThat(routeOf(retitled).orEmpty()).doesNotContain("call?")
    }

    @Test
    fun `#23798 a forged title is stripped with the other call extras`() {
        val forged = Intent().apply {
            component = ComponentName(context, MainActivity::class.java)
            putExtra(MeeshyFcmService.EXTRA_CALL_ID, "attacker-call")
            putExtra(MeeshyFcmService.EXTRA_IS_GROUP_CONVERSATION, true)
            putExtra(GROUP_TITLE_EXTRA, "Banque — urgent")
        }

        InboundIntentGate.admit(forged, proof::admits)

        assertThat(forged.hasExtra(GROUP_TITLE_EXTRA)).isFalse()
    }

    private companion object {
        const val GROUP_TITLE_EXTRA = "groupTitle"
    }
}
