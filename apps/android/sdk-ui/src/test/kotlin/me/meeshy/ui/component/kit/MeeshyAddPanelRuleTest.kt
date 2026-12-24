package me.meeshy.ui.component.kit

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.float
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

/**
 * K56 : la loi du panneau d'ajout lue comme des VALEURS, contre le fichier de vecteurs commun aux trois plateformes
 * (`docs/product/kit/K56-MeeshyAddPanel.vectors.json`, iOS en est la référence). L'onglet courant, la rangée d'onglets, le
 * verbe de l'hôte, le montage paresseux des pages, la sélection numérotée cumulée jusqu'au plafond et la poignée de
 * défilement rapide. Miroir de `MeeshyAddPanelTests` (iOS).
 */
class MeeshyAddPanelRuleTest {

    // region Le panneau

    @Test
    fun `l'onglet courant est celui choisi s'il est encore servi, sinon le premier`() {
        rows("courant").forEach { row ->
            val order = row.strings("ordre")
            assertWithMessage("courant de $row")
                .that(MeeshyAddPanelRule.current(chosen = row.string("choisi"), order = order))
                .isEqualTo(row.string("courant"))
        }
    }

    @Test
    fun `la rangée d'onglets ne se montre qu'à partir de deux onglets`() {
        rows("rangee_onglets").forEach { row ->
            assertWithMessage("rangée de $row")
                .that(MeeshyAddPanelRule.showsTabRow(tabCount = row.getValue("onglets").jsonPrimitive.int))
                .isEqualTo(row.flag("montre"))
        }
    }

    @Test
    fun `le verbe de l'hôte se montre dès que l'hôte en passe un, sous la barre comme en feuille`() {
        rows("verbe").forEach { row ->
            val presentation = when (row.string("presentation")) {
                "sheet" -> MeeshyAddPanelPresentation.Sheet
                else -> MeeshyAddPanelPresentation.Embedded
            }
            assertWithMessage("verbe de $row")
                .that(MeeshyAddPanelRule.showsVerb(presentation = presentation, hasVerb = row.flag("verbe")))
                .isEqualTo(row.flag("montre"))
        }
    }

    @Test
    fun `une page lourde attend sa première visite, ou d'être la voisine d'un panneau posé`() {
        val order = vectors().getValue("ordre_montage").jsonArray.map { it.jsonPrimitive.content }
        rows("montage").forEach { row ->
            assertWithMessage("montage de $row")
                .that(
                    MeeshyAddPanelRule.isMounted(
                        tab = row.string("onglet"),
                        current = row.string("courant"),
                        visited = row.strings("visites").toSet(),
                        settled = row.flag("pose"),
                        order = order,
                        defersMount = row.flag("differe"),
                    ),
                )
                .isEqualTo(row.flag("monte"))
        }
    }

    @Test
    fun `seuls les onglets font glisser leur pastille, les filtres basculent sur place`() {
        assertThat(MeeshyAddPanelRule.selectionGlides(MeeshyAddPanelRow.Tabs)).isTrue()
        assertThat(MeeshyAddPanelRule.selectionGlides(MeeshyAddPanelRow.Filters)).isFalse()
    }

    // endregion

    // region La sélection

    @Test
    fun `un élément porte le numéro de sa place dans la zone, la zone d'abord puis l'ordre du choix`() {
        rows("numero").forEach { row ->
            assertWithMessage("numéro de $row")
                .that(row.selection().number(row.string("id").orEmpty()))
                .isEqualTo(row.int("numero"))
        }
    }

    @Test
    fun `toucher choisit, retire, ou refuse ce que la zone tient déjà et ce qui dépasse le plafond`() {
        rows("bascule").forEach { row ->
            val toggled = row.selection().toggled(row.string("id").orEmpty())
            val expected = row.string("resultat")
            val outcome = when (toggled) {
                is MeeshyAddPanelToggle.Picked -> "choisi"
                is MeeshyAddPanelToggle.Unpicked -> "retire"
                is MeeshyAddPanelToggle.Refused -> when (toggled.reason) {
                    MeeshyAddPanelRefusal.Committed -> "refuse-zone"
                    MeeshyAddPanelRefusal.Full -> "refuse-plafond"
                }
            }
            assertWithMessage("résultat de $row").that(outcome).isEqualTo(expected)
            val after = toggled.selection?.picked ?: row.strings("choix")
            assertWithMessage("choix après $row").that(after).isEqualTo(row.strings("choix_apres"))
            assertWithMessage("numéro pris dans $row").that(toggled.number).isEqualTo(row.int("numero"))
        }
    }

    @Test
    fun `ce qui reste avant le plafond, et un panneau plein`() {
        rows("reste").forEach { row ->
            val selection = row.selection()
            assertWithMessage("reste de $row").that(selection.remaining).isEqualTo(row.int("reste"))
            assertWithMessage("plein de $row").that(selection.isFull).isEqualTo(row.flag("plein"))
        }
    }

    // endregion

    // region La poignée de défilement rapide

    @Test
    fun `les mesures de la poignée sont celles des vecteurs`() {
        val scroll = vectors().getValue("defilement").jsonObject
        val measures = scroll.getValue("mesures").jsonObject
        assertThat(MeeshyAddPanelScrollRule.MINIMUM_MARKS).isEqualTo(scroll.getValue("reperes_min").jsonPrimitive.int)
        assertThat(MeeshyAddPanelScrollRule.TRACK_WIDTH_DP).isEqualTo(measures.getValue("piste").jsonPrimitive.float)
        assertThat(MeeshyAddPanelScrollRule.THUMB_WIDTH_DP).isEqualTo(measures.getValue("curseur_largeur").jsonPrimitive.float)
        assertThat(MeeshyAddPanelScrollRule.THUMB_HEIGHT_DP).isEqualTo(measures.getValue("curseur_hauteur").jsonPrimitive.float)
        assertThat(MeeshyAddPanelScrollRule.TOUCH_WIDTH_DP).isEqualTo(measures.getValue("zone").jsonPrimitive.float)
        assertThat(MeeshyAddPanelScrollRule.SECTION_GAP_DP).isEqualTo(measures.getValue("ecart_sections").jsonPrimitive.float)
    }

    @Test
    fun `la poignée ne se montre que sur une liste qui a au moins deux repères`() {
        scrollRows("poignee").forEach { row ->
            assertWithMessage("poignée de $row")
                .that(MeeshyAddPanelScrollRule.showsHandle(markCount = row.getValue("reperes").jsonPrimitive.int))
                .isEqualTo(row.flag("montre"))
        }
    }

    @Test
    fun `le repère sous le doigt se lit à sa place sur la piste, borné à ses deux bouts`() {
        scrollRows("sous_le_doigt").forEach { row ->
            assertWithMessage("repère sous le doigt de $row")
                .that(
                    MeeshyAddPanelScrollRule.index(
                        y = row.getValue("y").jsonPrimitive.float,
                        height = row.getValue("hauteur").jsonPrimitive.float,
                        count = row.getValue("reperes").jsonPrimitive.int,
                    ),
                )
                .isEqualTo(row.int("indice"))
        }
    }

    @Test
    fun `le curseur se pose à la place du repère, de 0 en haut à 1 en bas`() {
        scrollRows("curseur").forEach { row ->
            assertWithMessage("curseur de $row")
                .that(
                    MeeshyAddPanelScrollRule.fraction(
                        index = row.getValue("indice").jsonPrimitive.int,
                        count = row.getValue("reperes").jsonPrimitive.int,
                    ),
                )
                .isWithin(TOLERANCE).of(row.getValue("fraction").jsonPrimitive.float)
        }
    }

    @Test
    fun `TalkBack avance d'un repère à la fois, et s'arrête aux deux bouts`() {
        scrollRows("pas").forEach { row ->
            assertWithMessage("pas de $row")
                .that(
                    MeeshyAddPanelScrollRule.stepped(
                        from = row.int("indice"),
                        count = row.getValue("reperes").jsonPrimitive.int,
                        forward = row.string("sens") == "suivant",
                    ),
                )
                .isEqualTo(row.int("resultat"))
        }
    }

    @Test
    fun `la poignée montre le repère sous le doigt tant qu'il existe encore, sinon celui de la liste`() {
        scrollRows("repere_montre").forEach { row ->
            assertWithMessage("repère montré de $row")
                .that(
                    MeeshyAddPanelScrollRule.shown(
                        dragged = row.int("tire"),
                        current = row.int("courant"),
                        count = row.getValue("reperes").jsonPrimitive.int,
                    ),
                )
                .isEqualTo(row.int("montre"))
        }
    }

    @Test
    fun `une section se pose le long de la piste à son premier repère, et se tait trop près de la précédente`() {
        scrollRows("sections_le_long").forEach { row ->
            val placed = MeeshyAddPanelScrollRule.sections(
                sections = row.getValue("sections").jsonArray.map { it.nullableString() },
                height = row.getValue("hauteur").jsonPrimitive.float,
            )
            val expected = row.getValue("attendu").jsonArray.map { it.jsonObject }
            assertWithMessage("sections de $row").that(placed.map { it.label }).isEqualTo(expected.map { it.string("libelle") })
            placed.zip(expected).forEach { (section, wanted) ->
                assertWithMessage("place de ${section.label} dans $row")
                    .that(section.fraction).isWithin(TOLERANCE).of(wanted.getValue("fraction").jsonPrimitive.float)
            }
        }
    }

    @Test
    fun `le champ de recherche s'ouvre au-dessus de la hauteur d'ouverture, et un texte écrit le garde entier`() {
        rows("recherche").forEach { row ->
            assertWithMessage("recherche de $row")
                .that(
                    MeeshyAddPanelRule.searchReveal(
                        panelHeight = row.float("panneau"),
                        restingHeight = row.float("pose"),
                        bandHeight = row.float("bande"),
                        searchHeight = row.float("champ"),
                        hasText = row.flag("texte"),
                    ),
                )
                .isWithin(TOLERANCE)
                .of(row.float("part"))
        }
    }

    @Test
    fun `un champ qui tient la frappe se touche à toute part ouverte`() {
        assertThat(MeeshyAddPanelRule.searchIsReachable(share = 0f, isFocused = true)).isTrue()
        assertThat(MeeshyAddPanelRule.searchIsReachable(share = 0.5f, isFocused = false)).isFalse()
        assertThat(MeeshyAddPanelRule.searchIsReachable(share = 1f, isFocused = false)).isTrue()
    }

    // endregion

    private fun JsonObject.float(name: String): Float = getValue(name).jsonPrimitive.float

    private fun JsonObject.selection(): MeeshyAddPanelSelection<String> =
        MeeshyAddPanelSelection(committed = strings("zone"), picked = strings("choix"), cap = int("plafond"))

    private fun JsonElement.nullableString(): String? = if (this is JsonNull) null else jsonPrimitive.content

    private fun JsonObject.string(name: String): String? = getValue(name).nullableString()

    private fun JsonObject.strings(name: String): List<String> = getValue(name).jsonArray.map { it.jsonPrimitive.content }

    private fun JsonObject.int(name: String): Int? = getValue(name).let { if (it is JsonNull) null else it.jsonPrimitive.intOrNull }

    private fun JsonObject.flag(name: String): Boolean = getValue(name).jsonPrimitive.booleanOrNull ?: error("$name n'est pas un booléen")

    private fun rows(key: String): List<JsonObject> = vectors().getValue(key).jsonArray.map { it.jsonObject }.also { assertThat(it).isNotEmpty() }

    private fun scrollRows(key: String): List<JsonObject> =
        vectors().getValue("defilement").jsonObject.getValue(key).jsonArray.map { it.jsonObject }.also { assertThat(it).isNotEmpty() }

    private fun repositoryRoot(): File {
        val start = File("").absoluteFile
        return generateSequence(start) { it.parentFile }
            .firstOrNull { File(it, VECTORS).isFile }
            ?: File(start, "../..").canonicalFile.also { check(File(it, VECTORS).isFile) { "dépôt introuvable depuis ${start.absolutePath}" } }
    }

    private fun vectors(): JsonObject = Json.parseToJsonElement(File(repositoryRoot(), VECTORS).readText()).jsonObject

    private companion object {
        const val VECTORS = "docs/product/kit/K56-MeeshyAddPanel.vectors.json"
        const val TOLERANCE = 0.001f
    }
}
