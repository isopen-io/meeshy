package me.meeshy.app.calls

import android.content.Context
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.test.runTest
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallVideoFallback
import org.junit.Test

class CallVideoFallbackAnnouncerTest {

    private class Rig {
        val context: Context = mockk(relaxed = true) { every { getString(any()) } returns "Camera: access denied" }
        val haptics: CallHaptics = mockk(relaxed = true)
        val toasts = CallToastBus(object : CallClock {
            override fun nowMs(): Long = 0L
        })
        val announcer = AndroidCallVideoFallbackAnnouncer(context, toasts, haptics)
    }

    @Test
    fun `a refused camera tells the user with a tappable error toast`() = runTest {
        val rig = Rig()

        rig.announcer.announce(CallVideoFallback.CameraPermissionDenied)

        val plaque = rig.toasts.plaques.value.current
        assertThat(plaque?.text).isEqualTo("Camera: access denied")
        assertThat(plaque?.urgent).isTrue()
        assertThat(rig.toasts.activate(plaque!!.id)).isTrue()
        verify { rig.haptics.play(CallHapticKind.Warning) }
    }

    @Test
    fun `a missing camera is not the user's to fix and says nothing`() {
        val rig = Rig()

        rig.announcer.announce(CallVideoFallback.NoCamera)

        verify(exactly = 0) { rig.haptics.play(any()) }
        assertThat(rig.toasts.post(CallToast("Camera: access denied"))).isTrue()
    }

    @Test
    fun `a device too hot warns without offering the settings`() = runTest {
        val rig = Rig()

        rig.announcer.announce(CallVideoFallback.DeviceTooHot)

        val plaque = rig.toasts.plaques.value.current
        assertThat(rig.toasts.activate(plaque!!.id)).isFalse()
        verify { rig.haptics.play(CallHapticKind.Warning) }
    }

    @Test
    fun `a camera the system took away says so in its own words, without offering the settings`() = runTest {
        val rig = Rig()

        rig.announcer.announce(CallVideoFallback.CameraLost)

        val plaque = rig.toasts.plaques.value.current
        assertThat(rig.toasts.activate(plaque!!.id)).isFalse()
        verify { rig.context.getString(R.string.call_video_camera_lost_audio_only) }
        verify { rig.haptics.play(CallHapticKind.Warning) }
    }
}
