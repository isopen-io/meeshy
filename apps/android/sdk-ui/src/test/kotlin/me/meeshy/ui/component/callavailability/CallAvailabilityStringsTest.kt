package me.meeshy.ui.component.callavailability

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Test
import org.w3c.dom.Element

/**
 * Les libellés de « dispo pour un appel » (#18743) existent dans les sept langues, avec les mêmes clés et les mêmes
 * arguments, et chaque clé est réservée android-only au manifeste i18n.
 */
class CallAvailabilityStringsTest {
    private val folders = listOf("values", "values-fr", "values-es", "values-pt", "values-de", "values-it", "values-ar")
    private val placeholder = Regex("%\\d\\$[sd]")

    private fun strings(folder: String): Map<String, String> {
        val file = File("src/main/res/$folder/strings_dispo_pour_un_appel.xml")
        val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).getElementsByTagName("string")
        return (0 until nodes.length).map { nodes.item(it) as Element }.associate { it.getAttribute("name") to it.textContent.replace("\\'", "'").replace("\\\"", "\"") }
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
        assertThat(fr.getValue("call_availability_title")).isEqualTo("Dispo pour un appel")
        assertThat(fr.getValue("call_availability_hour")).isEqualTo("1 heure")
        assertThat(fr.getValue("call_availability_evening")).isEqualTo("Ce soir")
        assertThat(fr.getValue("call_availability_own_until")).isEqualTo("Dispo jusqu'à %1\$s")
        assertThat(fr.getValue("call_availability_end")).isEqualTo("Plus dispo")
        assertThat(fr.getValue("call_availability_until")).isEqualTo("Dispo pour un appel jusqu'à %1\$s")
        assertThat(fr.getValue("call_availability_pill")).isEqualTo("%1\$s est dispo pour un appel")
        assertThat(fr.getValue("call_availability_share_person")).isEqualTo("Lui montrer quand je suis dispo pour un appel")
    }

    @Test
    fun `chaque cle est reservee android-only au manifeste`() {
        val manifest = File("../i18n/manifest/sdk-ui.d/dispo-pour-un-appel-18743.json").readText()
        strings("values").keys.forEach { name ->
            assertWithMessage(name).that(manifest).contains("\"androidName\": \"$name\"")
        }
    }
}
