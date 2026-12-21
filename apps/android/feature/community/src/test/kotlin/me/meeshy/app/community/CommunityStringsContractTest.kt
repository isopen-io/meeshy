package me.meeshy.app.community

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

/**
 * Contrat des chaînes du module communautés avec le catalogue iOS : chaque clé adoptée du manifeste
 * (`community.json` et ses fragments `community.d/`) vit dans le XML généré des sept langues, aucune
 * n'est redéfinie à la main, chaque libellé écrit à la main est déclaré propre à Android, les
 * spécificateurs suivent la même forme partout, et chaque libellé existe en sept langues.
 */
class CommunityStringsContractTest {

    private val moduleDir = "feature/community"
    private val androidRoot: File = generateSequence(File(System.getProperty("user.dir").orEmpty()).absoluteFile) { it.parentFile }
        .first { File(it, "i18n/manifest/community.json").isFile }
    private val resDir = File(androidRoot, "$moduleDir/src/main/res")
    private val folders = listOf("values", "values-fr", "values-es", "values-pt", "values-de", "values-it", "values-ar")

    private val manifestEntries: List<String> = File(androidRoot, "i18n/manifest").walkTopDown()
        .filter { it.isFile && it.extension == "json" && (it.name == "community.json" || it.parentFile.name == "community.d") }
        .sortedBy { it.path }
        .flatMap { file -> Regex("""\{[^{}]*\}""").findAll(file.readText()).map { it.value }.toList() }
        .filter { Regex(""""androidName"\s*:""").containsMatchIn(it) }
        .toList()

    private fun androidNames(status: String): List<String> = manifestEntries
        .filter { Regex(""""status"\s*:\s*"$status"""").containsMatchIn(it) }
        .map { Regex(""""androidName"\s*:\s*"([^"]+)"""").find(it)!!.groupValues[1] }

    private val adopted: List<String> = androidNames("adopted")
    private val androidOnly: List<String> = androidNames("android-only")

    private fun names(folder: String, accept: (File) -> Boolean): Map<String, String> =
        File(resDir, folder).listFiles { f -> f.extension == "xml" && accept(f) }.orEmpty().sortedBy { it.name }
            .flatMap { file ->
                Regex("""<string name="([^"]+)"[^>]*>(.*?)</string>""", RegexOption.DOT_MATCHES_ALL)
                    .findAll(file.readText()).map { it.groupValues[1] to it.groupValues[2] }.toList()
            }.toMap()

    private fun generated(folder: String) = names(folder) { it.name == "strings_generated.xml" }

    private fun handWritten(folder: String) = names(folder) { it.name != "strings_generated.xml" }

    private fun specifiers(text: String): List<String> =
        Regex("""%(?:(\d+)\$)?[sdfx]""").findAll(text).map { it.groupValues[1] }.toList()

    @Test
    fun `the seven locale folders exist`() {
        assertThat(folders.filterNot { File(resDir, it).isDirectory }).isEmpty()
    }

    @Test
    fun `the manifest and its fragments declare keys`() {
        assertThat(adopted).isNotEmpty()
        assertThat(androidOnly).isNotEmpty()
    }

    @Test
    fun `every adopted key is generated in the seven locales`() {
        folders.forEach { folder ->
            val present = generated(folder).keys
            assertWithMessage("clés adoptées absentes de $folder/strings_generated.xml")
                .that(adopted.filterNot { it in present }).isEmpty()
        }
    }

    @Test
    fun `no adopted key is redefined by hand in any locale`() {
        folders.forEach { folder ->
            assertWithMessage("clés adoptées redéfinies à la main dans $folder")
                .that(handWritten(folder).keys.filter { it in adopted }).isEmpty()
        }
    }

    @Test
    fun `every hand written label is declared android only in the manifest`() {
        assertWithMessage("libellés écrits à la main sans entrée « android-only » au manifeste")
            .that(handWritten("values").keys.filterNot { it in androidOnly }).isEmpty()
    }

    @Test
    fun `generated strings with several arguments use positional specifiers`() {
        folders.forEach { folder ->
            val offenders = generated(folder).filter { (_, text) ->
                val found = specifiers(text)
                found.size > 1 && found.any { it.isEmpty() }
            }.keys
            assertWithMessage("spécificateurs non positionnels dans $folder").that(offenders).isEmpty()
        }
    }

    @Test
    fun `a generated string keeps the same number of arguments in every locale`() {
        val reference = generated("values")
        folders.drop(1).forEach { folder ->
            val drifted = generated(folder).filter { (name, text) ->
                reference[name]?.let { specifiers(it).size != specifiers(text).size } == true
            }.keys
            assertWithMessage("arguments divergents dans $folder").that(drifted).isEmpty()
        }
    }

    @Test
    fun `every hand written label exists in the seven locales with the same arguments`() {
        val reference = handWritten("values")
        folders.drop(1).forEach { folder ->
            val local = handWritten(folder)
            assertWithMessage("libellés Android absents de $folder").that(reference.keys.filterNot { it in local }).isEmpty()
            assertWithMessage("libellés Android sans référence anglaise dans $folder").that(local.keys.filterNot { it in reference }).isEmpty()
            val drifted = reference.filter { (name, text) -> local[name]?.let { specifiers(it).size != specifiers(text).size } == true }.keys
            assertWithMessage("arguments divergents dans $folder").that(drifted).isEmpty()
        }
    }

    @Test
    fun `the iOS wording is served in the active language`() {
        assertThat(generated("values")["community_list_empty_title"]).isEqualTo("No community")
        assertThat(generated("values-fr")["community_list_empty_title"]).isEqualTo("Aucune communauté")
        assertThat(generated("values-de")["community_list_empty_title"]).isEqualTo("Keine Community")
        assertThat(handWritten("values")["community_members_remove_confirm_title"]).isEqualTo("Remove %1\$s?")
        assertThat(handWritten("values-fr")["community_members_remove_confirm_title"]).isEqualTo("Retirer %1\$s ?")
        assertThat(handWritten("values-ar")["community_members_remove_confirm_title"]).isEqualTo("إزالة %1\$s؟")
    }
}
