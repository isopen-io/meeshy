package me.meeshy.app.push

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.IncomingCallFullScreenOutcome
import me.meeshy.sdk.model.call.IncomingCallPush
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [34])
class FullScreenCallInvitationTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun invitation(granted: Boolean, sdkInt: Int = 34) = FullScreenCallInvitation(context, sdkInt) { granted }

    private fun invitationPosted(): Notification? = shadowOf(manager).getNotification(FullScreenCallInvitation.NOTIFICATION_ID)

    private fun ring(callId: String, invitation: FullScreenCallInvitation = FullScreenCallInvitation(context)): Notification? {
        IncomingCallNotificationPresenter(context, LaunchIntentProof(context), invitation)
            .show(IncomingCallPush(callId = callId, conversationId = "c-25753", callerName = "Alice", isVideo = false))
        return shadowOf(manager).getNotification(callId.hashCode())
    }

    @Test
    fun `API 33 aucune invitation`() {
        val outcome = invitation(granted = false, sdkInt = 33).offerIfDue(manager)
        assertThat(outcome).isEqualTo(IncomingCallFullScreenOutcome.FullScreen)
        assertThat(invitationPosted()).isNull()
    }

    @Test
    fun `API 34 droit accorde aucune invitation`() {
        invitation(granted = true).offerIfDue(manager)
        assertThat(invitationPosted()).isNull()
    }

    @Test
    fun `API 34 droit refuse invite une fois et touche l ecran du droit`() {
        val outcome = invitation(granted = false).offerIfDue(manager)
        assertThat(outcome).isEqualTo(IncomingCallFullScreenOutcome.NotificationAndInvite)
        val tap = shadowOf(invitationPosted()!!.contentIntent).savedIntent
        assertThat(tap.action).isEqualTo(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT)
        assertThat(tap.data.toString()).isEqualTo("package:${context.packageName}")
    }

    @Test
    fun `l invitation ne sonne ni ne surgit par-dessus l appel qui sonne`() {
        invitation(granted = false).offerIfDue(manager)
        assertThat(invitationPosted()!!.groupAlertBehavior).isEqualTo(Notification.GROUP_ALERT_SUMMARY)
    }

    @Test
    fun `seconde fois pas de seconde invitation, meme apres redemarrage du registre`() {
        invitation(granted = false).offerIfDue(manager)
        manager.cancel(FullScreenCallInvitation.NOTIFICATION_ID)
        val again = invitation(granted = false).offerIfDue(manager)
        assertThat(again).isEqualTo(IncomingCallFullScreenOutcome.NotificationOnly)
        assertThat(invitationPosted()).isNull()
    }

    @Test
    fun `sans droit, chaque appel sonne en notification d appel et l invitation ne part qu au premier`() {
        val first = ring("call-25753-a", invitation(granted = false))
        assertThat(first!!.category).isEqualTo(Notification.CATEGORY_CALL)
        assertThat(first.fullScreenIntent).isNotNull()
        assertThat(invitationPosted()).isNotNull()

        manager.cancel(FullScreenCallInvitation.NOTIFICATION_ID)
        val second = ring("call-25753-b", invitation(granted = false))
        assertThat(second!!.category).isEqualTo(Notification.CATEGORY_CALL)
        assertThat(invitationPosted()).isNull()
    }

    @Test
    fun `avec droit, l appel ne s accompagne d aucune invitation`() {
        assertThat(ring("call-25753-c", invitation(granted = true))).isNotNull()
        assertThat(invitationPosted()).isNull()
    }

    @Test
    @Config(sdk = [28])
    fun `avant Android 14 l appel ne change pas et rien n invite`() {
        assertThat(ring("call-25753-d")!!.fullScreenIntent).isNotNull()
        assertThat(invitationPosted()).isNull()
    }
}
