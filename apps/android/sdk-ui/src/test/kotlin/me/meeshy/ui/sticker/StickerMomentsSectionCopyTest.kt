package me.meeshy.ui.sticker

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.R
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * La section des scènes de Mee et de Meo s'appelle « Moments » (#24042, iOS `sticker.sheet.instants.title`) :
 * le mot des packs « Moments de Mee » et « Moments de Meo » (#24015), jamais celui de la sorte instant (#23999).
 * Sa rubrique des heures du jour ne répète pas ce titre.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class StickerMomentsSectionCopyTest {

    private val moments = mapOf(
        "en" to "Moments",
        "fr" to "Moments",
        "es" to "Momentos",
        "pt" to "Momentos",
        "it" to "Momenti",
        "de" to "Momente",
        "ar" to "لحظات",
    )

    private fun application(language: String): Application {
        RuntimeEnvironment.setQualifiers("+$language")
        return ApplicationProvider.getApplicationContext()
    }

    @Test
    fun `la section des scenes s'appelle Moments dans les sept langues`() {
        val served = moments.keys.associateWith { application(it).getString(R.string.sticker_sheet_instants_title) }
        assertThat(served).containsExactlyEntriesIn(moments)
    }

    @Test
    fun `la rubrique des heures du jour ne repete pas le titre de la section`() {
        moments.forEach { (language, title) ->
            assertThat(application(language).getString(R.string.sticker_sheet_instants_moment)).isNotEqualTo(title)
        }
    }
}
