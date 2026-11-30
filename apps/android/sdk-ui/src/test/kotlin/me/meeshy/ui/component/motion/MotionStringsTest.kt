package me.meeshy.ui.component.motion

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Test
import org.w3c.dom.Element

/**
 * Les libellés du mode de déplacement (#18742) et de « peut-être au volant » (#18754) existent dans les sept langues, avec
 * les mêmes clés et les mêmes arguments ; chaque clé est réservée android-only au manifeste i18n ; l'avertissement ne dit
 * jamais « conduit ».
 */
class MotionStringsTest {
    private val folders = listOf("values", "values-fr", "values-es", "values-pt", "values-de", "values-it", "values-ar")
    private val placeholder = Regex("%\\d\\$[sd]")

    private fun strings(folder: String): Map<String, String> {
        val file = File("src/main/res/$folder/strings_motion.xml")
        val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).getElementsByTagName("string")
        return (0 until nodes.length).map { nodes.item(it) as Element }.associate { it.getAttribute("name") to it.textContent }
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
    fun `le francais dit les mots du produit`() {
        val fr = strings("values-fr")
        assertThat(fr.getValue("motion_walking_for")).isEqualTo("À pied depuis %1\$s")
        assertThat(fr.getValue("motion_cycling_for")).isEqualTo("À vélo depuis %1\$s")
        assertThat(fr.getValue("motion_automotive_for")).isEqualTo("En voiture depuis %1\$s")
        assertThat(fr.getValue("motion_transit_for")).isEqualTo("En transport depuis %1\$s")
        assertThat(fr.getValue("motion_stationary_for")).isEqualTo("Immobile depuis %1\$s")
        assertThat(fr.getValue("motion_global_title")).isEqualTo("Partager mon mode de déplacement")
        assertThat(fr.getValue("motion_call_warning_title")).isEqualTo("%1\$s est peut-être au volant")
        assertThat(fr.getValue("motion_call_anyway")).isEqualTo("Appeler quand même")
    }

    @Test
    fun `l'avertissement ne dit jamais que la personne conduit`() {
        assertThat(strings("values-fr").values.joinToString(" ")).doesNotContain("conduit")
        assertThat(strings("values").getValue("motion_call_warning_title")).contains("may be")
    }

    @Test
    fun `chaque cle est reservee android-only au manifeste`() {
        val manifest = File("../i18n/manifest/sdk-ui.d/deplacement-18742.json").readText()
        strings("values").keys.forEach { name ->
            assertWithMessage(name).that(manifest).contains("\"androidName\": \"$name\"")
        }
    }
}
