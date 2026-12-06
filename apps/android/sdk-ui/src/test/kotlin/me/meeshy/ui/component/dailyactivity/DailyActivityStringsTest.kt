package me.meeshy.ui.component.dailyactivity

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Test
import org.w3c.dom.Element

/**
 * Les libellés de mes pas du jour (#18750) existent dans les sept langues, avec les mêmes clés et les mêmes arguments,
 * chaque clé est réservée android-only au manifeste i18n, et aucun libellé n'interprète les pas (ni santé, ni score).
 */
class DailyActivityStringsTest {
    private val folders = listOf("values", "values-fr", "values-es", "values-pt", "values-de", "values-it", "values-ar")
    private val placeholder = Regex("%\\d\\$[sd]")

    private fun strings(folder: String, file: String = "strings_mes_pas_du_jour.xml"): Map<String, String> {
        val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/$folder/$file")).getElementsByTagName("string")
        return (0 until nodes.length).map { nodes.item(it) as Element }.associate { it.getAttribute("name") to it.textContent.replace("\\'", "'") }
    }

    @Test
    fun `les sept langues portent les memes cles et les memes arguments`() {
        val reference = strings("values")
        assertThat(reference).isNotEmpty()
        folders.forEach { folder ->
            val localized = strings(folder)
            assertWithMessage(folder).that(localized.keys).isEqualTo(reference.keys)
            reference.forEach { (name, text) ->
                assertWithMessage("$folder $name").that(placeholder.findAll(localized.getValue(name)).map { it.value }.toSet())
                    .isEqualTo(placeholder.findAll(text).map { it.value }.toSet())
                assertWithMessage("$folder $name").that(localized.getValue(name).trim()).isNotEmpty()
            }
        }
    }

    @Test
    fun `le francais dit les mots du produit, sans genre`() {
        val fr = strings("values-fr")
        assertThat(fr.getValue("daily_activity_today")).isEqualTo("%1\$s pas aujourd'hui")
        assertThat(fr.getValue("daily_activity_today_distance")).isEqualTo("%1\$s pas · %2\$s km aujourd'hui")
        assertThat(fr.getValue("daily_activity_spoken_distance")).isEqualTo("%1\$s a fait %2\$s pas aujourd'hui, %3\$s")
        assertThat(fr.getValue("daily_activity_share_person")).isEqualTo("Partager mes pas du jour avec %1\$s")
        assertThat(fr.getValue("daily_activity_consent_title")).isEqualTo("Partager mes pas du jour")
        assertThat(fr.getValue("daily_activity_consent_who")).contains("tous tes Sangs, présents et à venir")
        assertThat(fr.values.joinToString(" ")).doesNotContainMatch("\\b(chacun|seul|prêt|connecté)\\b")
    }

    @Test
    fun `aucun libelle n'interprete les pas`() {
        folders.forEach { folder ->
            assertWithMessage(folder).that(strings(folder).values.joinToString(" ").lowercase())
                .doesNotContainMatch("santé|health|salud|gesundheit|salute|saúde|insuffisant|score|objectif|goal")
        }
    }

    @Test
    fun `l'explication de l'autorisation Activite physique existe dans les sept langues`() {
        folders.forEach { folder ->
            assertWithMessage(folder).that(strings(folder, "strings_media_permissions.xml")).containsKey("media_permission_activity_rationale_body")
        }
    }

    @Test
    fun `chaque cle est reservee android-only au manifeste`() {
        val manifest = File("../i18n/manifest/sdk-ui.d/mes-pas-du-jour-18750.json").readText()
        (strings("values").keys + "media_permission_activity_rationale_body").forEach { name ->
            assertWithMessage(name).that(manifest).contains("\"androidName\": \"$name\"")
        }
    }
}
