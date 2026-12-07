package me.meeshy.app.settings

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.app.settings.SettingsResourceTree as Tree
import me.meeshy.sdk.model.PrivacyCatalog
import me.meeshy.sdk.model.PrivacyToggle
import org.junit.Test

/**
 * Les Réglages Android repassent sous leur budget d'explications (#22520) en montrant ce qu'iOS montre, rien de plus :
 * la ville jointe aux publications dit sa règle au repos sans (i), et l'export de données s'ouvre sur son format.
 */
class EpureVilleEtExportCommeIosStringsTest {

    private val allLocales: List<String?> = listOf<String?>(null) + Tree.locales

    private fun fr(name: String): String = Tree.entriesOf("fr").getValue(name).text.replace("\\'", "'")

    private fun source(file: String): String = Tree.kotlinSources().first { it.name == file }.readText()

    @Test
    fun `the city attached to publications says its rule at rest in the words of iOS`() {
        val rule = fr("settings_privacy_attach_city_to_publications_subtitle")
        assertThat(rule).isEqualTo("Seule la ville, jamais votre position précise, si l'accès est déjà accordé.")
        assertThat(rule.length).isAtMost(80)
    }

    @Test
    fun `the city attached to publications opens no info button, like iOS`() {
        assertThat(PrivacyCatalog.infoTopic(PrivacyToggle.ATTACH_CITY_TO_PUBLICATIONS)).isNull()
        val gone = setOf("settings_privacy_attach_city_to_publications_info", "settings_privacy_attach_city_to_publications_question")
        allLocales.forEach { locale ->
            assertWithMessage("note (i) de la ville encore présente en ${locale ?: "en"}")
                .that(Tree.entriesOf(locale).keys.intersect(gone)).isEmpty()
        }
    }

    @Test
    fun `the data export opens on its format, like iOS, without the GDPR card`() {
        assertThat(source("DataExportScreen.kt")).doesNotContain("InfoCard")
        allLocales.forEach { locale ->
            assertWithMessage("data_export_info_body en ${locale ?: "en"}")
                .that(Tree.entriesOf(locale).keys).doesNotContain("data_export_info_body")
        }
    }
}
