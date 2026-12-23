package me.meeshy.sdk.model.appearance

import com.google.common.truth.Truth.assertThat
import java.security.MessageDigest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import me.meeshy.sdk.model.appearance.AppearanceFixtures.with
import org.junit.Test

/**
 * Les modèles d'un pack SERVI portent leur nom traduit, plus leur clé (#26048) : `/installed` sert, par pack, un fichier
 * de noms par langue (`strings`), et le catalogue nomme chaque modèle depuis lui quand l'APK ne le nomme pas.
 */
class ServedDesignNamesTest {

    private val embeddedText = AppearanceFixtures.embeddedCatalogText()
    private val catalog = AppearanceCatalog.decode(embeddedText)
    private val root = AppearanceFixtures.parse(embeddedText)

    private val embeddedKey: String = catalog.wallpaperPacks.first().designs.first().key

    private val servedText: String by lazy {
        val first = ((root["wallpapers"] as JsonArray).first() as JsonObject)["designs"] as JsonArray
        val design = (first.first() as JsonObject).with("key" to JsonPrimitive("nous-deux-lune"))
        buildJsonObject {
            put("domain", "wallpaper")
            put("designs", JsonArray(listOf(design)))
        }.toString()
    }

    private fun sha256(text: String): String =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }

    private val moonNames = mapOf(
        "fr" to mapOf("nous-deux-lune" to "Clair de lune", embeddedKey to "Nom servi qui ne doit pas gagner"),
        "en" to mapOf("nous-deux-lune" to "Moonlight"),
    )

    private fun served(slug: String = "nous-deux", itemNames: Map<String, Map<String, String>> = moonNames): AppearanceCatalog {
        val src = sha256(servedText).take(16) + ".json"
        return catalog.withServed(
            ServedAppearanceContracts(
                byAddress = mapOf(src to checkNotNull(ServedAppearanceContract.parse(servedText))),
                packs = mapOf(AppearancePackDomain.WALLPAPER to listOf(ServedAppearancePack(slug, src, itemNames = itemNames))),
            ),
        )
    }

    @Test
    fun `un modele servi se nomme dans la langue du lecteur`() {
        val merged = served()

        assertThat(merged.designName("nous-deux-lune", "fr")).isEqualTo("Clair de lune")
        assertThat(merged.designName("nous-deux-lune", "en")).isEqualTo("Moonlight")
        assertThat(merged.designName("nous-deux-lune", "fr", pack = "nous-deux")).isEqualTo("Clair de lune")
    }

    @Test
    fun `une langue non servie descend vers l anglais puis le francais`() {
        assertThat(served().designName("nous-deux-lune", "pt-BR")).isEqualTo("Moonlight")
        assertThat(served(itemNames = mapOf("fr" to moonNames.getValue("fr"))).designName("nous-deux-lune", "de")).isEqualTo("Clair de lune")
    }

    @Test
    fun `un nom embarque n est jamais remplace par un nom servi`() {
        val merged = served()

        assertThat(merged.designName(embeddedKey, "fr")).isEqualTo(catalog.designName(embeddedKey, "fr"))
        assertThat(merged.designName(embeddedKey, "fr")).isNotEqualTo("Nom servi qui ne doit pas gagner")
    }

    @Test
    fun `le nom se cherche dans le pack demande, et rien n est invente quand personne ne le connait`() {
        val merged = served()

        assertThat(merged.designName("nous-deux-lune", "fr", pack = "un-autre-pack")).isNull()
        assertThat(merged.designName("modele-inconnu", "fr")).isNull()
        assertThat(catalog.designName("nous-deux-lune", "fr")).isNull()
        assertThat(served(itemNames = emptyMap()).designName("nous-deux-lune", "fr")).isNull()
    }

    @Test
    fun `le resume installe decode ses fichiers de noms, une entree illisible tombe seule`() {
        val fr = "e9f1556f0b9fbd1ae330f1f28b429125860f11cacade3723571a8c503e33033a"
        val en = "ea5229890b951bc4ab072d7d2491b9e340f309dca0e7bfc7dd6d26ff659bc28c"
        val text = """[{"slug":"nous-deux","installed":true,"origin":"official","strings":{""" +
            """"fr":{"src":"${fr.take(16)}.json","bytes":619,"sha256":"$fr"},""" +
            """"en":{"src":"${en.take(16)}.json","bytes":600,"sha256":"$en"},""" +
            """"de":{"src":"pas-adresse","bytes":1,"sha256":"x"},"es":42}},""" +
            """{"slug":"sans-noms","installed":true},""" +
            """{"slug":"noms-illisibles","installed":true,"strings":"pas un objet"}]"""

        val packs = AppearanceFixtures.json.decodeFromString(InstalledPackList.serializer(), text).packs

        assertThat(packs.map { it.slug }).containsExactly("nous-deux", "sans-noms", "noms-illisibles").inOrder()
        assertThat(packs[0].strings.keys).containsExactly("fr", "en")
        assertThat(packs[0].strings.getValue("fr").src).isEqualTo("e9f1556f0b9fbd1a.json")
        assertThat(packs[1].strings).isEmpty()
        assertThat(packs[2].strings).isEmpty()
    }
}
