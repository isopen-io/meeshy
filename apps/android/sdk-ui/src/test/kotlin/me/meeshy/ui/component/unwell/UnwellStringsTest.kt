package me.meeshy.ui.component.unwell

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Test
import org.w3c.dom.Element

/**
 * Les libellés de « je ne me sens pas bien » (#18749) existent dans les sept langues, avec les mêmes clés et les mêmes
 * arguments, chaque clé est réservée android-only au manifeste i18n, et aucun libellé ne nomme un symptôme.
 */
class UnwellStringsTest {
    private val folders = listOf("values", "values-fr", "values-es", "values-pt", "values-de", "values-it", "values-ar")
    private val placeholder = Regex("%\\d\\$[sd]")

    private fun strings(folder: String): Map<String, String> {
        val file = File("src/main/res/$folder/strings_je_ne_me_sens_pas_bien.xml")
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
        assertThat(fr.getValue("unwell_since")).isEqualTo("Ne se sent pas bien depuis %1\$s")
        assertThat(fr.getValue("unwell_declare")).isEqualTo("Je ne me sens pas bien")
        assertThat(fr.getValue("unwell_better")).isEqualTo("Ça va mieux")
        assertThat(fr.getValue("unwell_own_since")).isEqualTo("Tes Sangs sont prévenus depuis %1\$s")
        assertThat(fr.getValue("unwell_pill")).isEqualTo("%1\$s ne se sent pas bien")
        assertThat(fr.getValue("unwell_consent_title")).isEqualTo("Prévenir mes Sangs si je ne me sens pas bien")
    }

    @Test
    fun `chaque cle est reservee android-only au manifeste`() {
        val manifest = File("../i18n/manifest/sdk-ui.d/je-ne-me-sens-pas-bien-18749.json").readText()
        strings("values").keys.forEach { name ->
            assertWithMessage(name).that(manifest).contains("\"androidName\": \"$name\"")
        }
    }
}
