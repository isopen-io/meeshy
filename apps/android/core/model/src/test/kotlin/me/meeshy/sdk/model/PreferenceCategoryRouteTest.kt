package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class PreferenceCategoryRouteTest {

    @Test
    fun `route segments are the lowercase wire names`() {
        assertThat(PreferenceCategory.entries.map { it.routeSegment })
            .containsExactly("privacy", "audio", "message", "notification", "video", "document", "application")
            .inOrder()
    }
}
