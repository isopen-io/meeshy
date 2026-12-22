package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.speech.TranscriptionPermission
import me.meeshy.sdk.model.speech.TranscriptionPermission.AUTHORIZED
import me.meeshy.sdk.model.speech.TranscriptionPermission.DENIED
import me.meeshy.sdk.model.speech.TranscriptionPermission.NOT_DETERMINED
import me.meeshy.sdk.model.speech.TranscriptionPermission.RESTRICTED
import me.meeshy.sdk.model.call.TranscriptionPermissionRoute.AskInPlaque
import me.meeshy.sdk.model.call.TranscriptionPermissionRoute.AskSystem
import me.meeshy.sdk.model.call.TranscriptionPermissionRoute.Capture
import me.meeshy.sdk.model.call.TranscriptionPermissionRoute.None
import me.meeshy.sdk.model.call.TranscriptionPermissionRoute.Unsupported
import org.junit.Test

class TranscriptionPermissionRouteTest {
    private fun route(permission: TranscriptionPermission, panel: Boolean, supported: Boolean = true) =
        TranscriptionPermissionRoute.route(permission, localPanelOpen = panel, onDeviceSupported = supported)

    @Test fun `authorized captures whoever listens`() {
        assertThat(route(AUTHORIZED, panel = true)).isEqualTo(Capture)
        assertThat(route(AUTHORIZED, panel = false)).isEqualTo(Capture)
    }

    @Test fun `undetermined with my panel open asks the system directly`() {
        assertThat(route(NOT_DETERMINED, panel = true)).isEqualTo(AskSystem)
    }

    @Test fun `undetermined when only the peer reads asks in the plaque`() {
        assertThat(route(NOT_DETERMINED, panel = false)).isEqualTo(AskInPlaque)
    }

    @Test fun `denied asks nothing`() {
        assertThat(route(DENIED, panel = true)).isEqualTo(None)
        assertThat(route(DENIED, panel = false)).isEqualTo(None)
    }

    @Test fun `restricted asks nothing`() {
        assertThat(route(RESTRICTED, panel = true)).isEqualTo(None)
        assertThat(route(RESTRICTED, panel = false)).isEqualTo(None)
    }

    @Test fun `a device that cannot transcribe says so only to the one who opened the panel`() {
        assertThat(route(NOT_DETERMINED, panel = true, supported = false)).isEqualTo(Unsupported)
        assertThat(route(AUTHORIZED, panel = true, supported = false)).isEqualTo(Unsupported)
        assertThat(route(NOT_DETERMINED, panel = false, supported = false)).isEqualTo(None)
        assertThat(route(AUTHORIZED, panel = false, supported = false)).isEqualTo(None)
    }

    @Test fun `the plaque id is the one of iOS`() {
        assertThat(TranscriptionPermissionRoute.PLAQUE_ID).isEqualTo("transcription.permission")
    }
}
