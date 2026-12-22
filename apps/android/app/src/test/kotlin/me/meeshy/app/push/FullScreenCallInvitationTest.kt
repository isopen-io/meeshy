package me.meeshy.app.push

import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.IncomingCallFullScreenOutcome
import org.junit.Before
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
    private lateinit var invitation: FullScreenCallInvitation

    @Before
    fun fresh() {
        context.getSharedPreferences("meeshy_call_full_screen_invitation", Context.MODE_PRIVATE).edit().clear().commit()
        invitation = FullScreenCallInvitation(context)
    }

    private fun invited() = shadowOf(manager).getNotification(FullScreenCallInvitation.NOTIFICATION_ID) != null

    @Test
    fun `API 33 aucune invitation`() {
        val outcome = invitation.offerIfDue(manager, sdkInt = 33, canUseFullScreenIntent = false)
        assertThat(outcome).isEqualTo(IncomingCallFullScreenOutcome.FullScreen)
        assertThat(invited()).isFalse()
    }

    @Test
    fun `API 34 droit accorde aucune invitation`() {
        invitation.offerIfDue(manager, sdkInt = 34, canUseFullScreenIntent = true)
        assertThat(invited()).isFalse()
    }

    @Test
    fun `API 34 droit refuse invite une fois et touche l ecran du droit`() {
        val outcome = invitation.offerIfDue(manager, sdkInt = 34, canUseFullScreenIntent = false)
        assertThat(outcome).isEqualTo(IncomingCallFullScreenOutcome.NotificationAndInvite)
        assertThat(invited()).isTrue()
        val tap = shadowOf(shadowOf(manager).getNotification(FullScreenCallInvitation.NOTIFICATION_ID).contentIntent).savedIntent
        assertThat(tap.action).isEqualTo(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT)
        assertThat(tap.data.toString()).isEqualTo("package:${context.packageName}")
    }

    @Test
    fun `seconde fois pas de seconde invitation, meme apres redemarrage du registre`() {
        invitation.offerIfDue(manager, sdkInt = 34, canUseFullScreenIntent = false)
        manager.cancel(FullScreenCallInvitation.NOTIFICATION_ID)
        val again = FullScreenCallInvitation(context).offerIfDue(manager, sdkInt = 34, canUseFullScreenIntent = false)
        assertThat(again).isEqualTo(IncomingCallFullScreenOutcome.NotificationOnly)
        assertThat(invited()).isFalse()
    }
}
