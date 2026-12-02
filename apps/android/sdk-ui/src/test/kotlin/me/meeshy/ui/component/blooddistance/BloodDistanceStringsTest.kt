package me.meeshy.ui.component.blooddistance

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Test
import org.w3c.dom.Element

/**
 * Les libellés de la distance d'un Sang (#18752) existent dans les sept langues, avec les mêmes clés et les mêmes
 * arguments ; les formes plurielles lues portent toutes le nombre ; chaque clé est réservée android-only au manifeste.
 */
class BloodDistanceStringsTest {
    private val folders = listOf("values", "values-fr", "values-es", "values-pt", "values-de", "values-it", "values-ar")
    private val placeholder = Regex("%\\d\\$[sd]")

    private fun nodes(folder: String, tag: String): List<Element> {
        val file = File("src/main/res/$folder/strings_blood_distance.xml")
        val list = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).getElementsByTagName(tag)
        return (0 until list.length).map { list.item(it) as Element }
    }

    private fun strings(folder: String): Map<String, String> =
        nodes(folder, "string").associate { it.getAttribute("name") to it.textContent }

    private fun plurals(folder: String): Map<String, Map<String, String>> = nodes(folder, "plurals").associate { plural ->
        val items = plural.getElementsByTagName("item")
        plural.getAttribute("name") to (0 until items.length).map { items.item(it) as Element }
            .associate { it.getAttribute("quantity") to it.textContent }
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
            }
            assertWithMessage(folder).that(plurals(folder).keys).isEqualTo(plurals("values").keys)
        }
    }

    @Test
    fun `chaque forme plurielle porte le nombre, et la forme other existe partout`() {
        folders.forEach { folder ->
            plurals(folder).forEach { (name, items) ->
                assertWithMessage("$folder $name").that(items.keys).contains("other")
                items.forEach { (quantity, text) -> assertWithMessage("$folder $name $quantity").that(text).contains("%1\$s") }
            }
        }
    }

    @Test
    fun `le francais dit les mots du produit`() {
        val fr = strings("values-fr")
        assertThat(fr.getValue("blood_distance_at")).isEqualTo("à %1\$s")
        assertThat(fr.getValue("blood_distance_near")).isEqualTo("tout près")
        assertThat(fr.getValue("blood_distance_spoken")).isEqualTo("%1\$s est à %2\$s")
        assertThat(fr.getValue("blood_distance_km")).isEqualTo("%1\$s km")
        assertThat(plurals("values-fr").getValue("blood_distance_km_long").getValue("other")).isEqualTo("%1\$s kilomètres")
    }

    @Test
    fun `chaque cle est reservee android-only au manifeste`() {
        val manifest = File("../i18n/manifest/sdk-ui.d/distance-18752.json").readText()
        (strings("values").keys + plurals("values").keys).forEach { name ->
            assertWithMessage(name).that(manifest).contains("\"androidName\": \"$name\"")
        }
    }
}
