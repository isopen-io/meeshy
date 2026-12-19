package me.meeshy.ui.component.kit

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlin.math.pow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.float
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.ui.theme.MeeshyBorder
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import org.junit.Test

/**
 * K18 — le menu d'objet, lu comme des VALEURS : l'ordre (la ligne destructive en dernier), la place, la loi 13, le choix,
 * la fermeture d'office, le mouvement, le contraste. Miroir de `MeeshyObjectMenuTests` (iOS), même fichier de vecteurs de
 * parité (`docs/product/kit/K18-MeeshyObjectMenu.vectors.json`). Le rendu vit dans `MeeshyObjectMenuBehaviorTest`.
 *
 * Écart assumé avec iOS (fiche K18 §5) : la ligne mesure 48 dp, la cible tactile d'Android, là où la planche et iOS
 * mesurent 46 ; la hauteur estimée de la première pose suit cette ligne.
 */
class MeeshyObjectMenuTest {

    // region La recette

    @Test
    fun `la recette est celle de la fiche - largeur, retraits, ecarts, duree, echelle`() {
        val recipe = vectors().getValue("recipe").jsonObject
        assertThat(MeeshyObjectMenuRecipe.WIDTH).isEqualTo(recipe.float("width"))
        assertThat(MeeshyObjectMenuRecipe.MAXIMUM_WIDTH).isEqualTo(recipe.float("maximumWidth"))
        assertThat(MeeshyObjectMenuRecipe.HEADER_HEIGHT).isEqualTo(recipe.float("headerHeight"))
        assertThat(MeeshyObjectMenuRecipe.END_OVERHANG).isEqualTo(recipe.float("endOverhang"))
        assertThat(MeeshyObjectMenuRecipe.DIVIDER_OPACITY).isEqualTo(recipe.float("dividerOpacity"))
        assertThat(MeeshyObjectMenuRecipe.ENTER_SCALE).isEqualTo(recipe.float("enterScale"))
        assertThat(MeeshyObjectMenuRecipe.ENTER_MILLISECONDS).isEqualTo(recipe.getValue("enterMs").jsonPrimitive.int)
        assertThat(MeeshyObjectMenuRecipe.EXIT_MILLISECONDS).isEqualTo(recipe.getValue("exitMs").jsonPrimitive.int)
        assertThat(MeeshyObjectMenuRecipe.REDUCED_MILLISECONDS).isEqualTo(recipe.getValue("reducedMs").jsonPrimitive.int)
        assertThat(MeeshyObjectMenuRecipe.ANCHOR_GAP).isEqualTo(recipe.float("anchorGap"))
        assertThat(MeeshyObjectMenuRecipe.MARGIN).isEqualTo(recipe.float("margin"))
    }

    @Test
    fun `les jetons du design system portent le rayon, le retrait, l'ecart, la marge et le glyphe`() {
        val recipe = vectors().getValue("recipe").jsonObject
        assertThat(MeeshyRadius.lg.value).isEqualTo(recipe.float("radius"))
        assertThat(MeeshySpacing.mdPlus.value).isEqualTo(recipe.float("inset"))
        assertThat(MeeshySpacing.smPlus.value).isEqualTo(recipe.float("anchorGap"))
        assertThat(MeeshySpacing.md.value).isEqualTo(recipe.float("margin"))
        assertThat(MeeshyIconSize.lg.value).isEqualTo(recipe.float("glyph"))
    }

    @Test
    fun `la ligne est la cible tactile d'Android et ne descend jamais sous celle de la planche`() {
        val planche = vectors().getValue("recipe").jsonObject.float("rowHeight")
        assertThat(MeeshyObjectMenuRecipe.ROW_HEIGHT).isEqualTo(MeeshyControlSize.minTouchTarget.value)
        assertThat(MeeshyObjectMenuRecipe.ROW_HEIGHT).isAtLeast(planche)
    }

    @Test
    fun `la largeur monte a 320 aux grandes polices et pas avant`() {
        assertThat(MeeshyObjectMenuRecipe.width(isAccessibilitySize = false)).isEqualTo(236f)
        assertThat(MeeshyObjectMenuRecipe.width(isAccessibilitySize = true)).isEqualTo(320f)
        assertThat(MeeshyObjectMenuRecipe.isAccessibilitySize(fontScale = 1f)).isFalse()
        assertThat(MeeshyObjectMenuRecipe.isAccessibilitySize(fontScale = 2f)).isTrue()
    }

    @Test
    fun `la hauteur estimee de la premiere pose est l'en-tete et n lignes, nulle sans ligne`() {
        rows("estimatedHeight").forEach { row ->
            val rowCount = row.getValue("rows").jsonPrimitive.int
            val header = row.getValue("header").jsonPrimitive.boolean
            val expected = if (rowCount == 0) 0f else rowCount * MeeshyObjectMenuRecipe.ROW_HEIGHT + if (header) MeeshyObjectMenuRecipe.HEADER_HEIGHT else 0f
            assertWithMessage("$row").that(MeeshyObjectMenuRecipe.estimatedHeight(rowCount, header)).isEqualTo(expected)
        }
    }

    // endregion

    // region L'ordre

    @Test
    fun `la ligne destructive est toujours derriere les autres, titres vides et doublons retires`() {
        rows("order").forEach { row ->
            val items = row.getValue("items").jsonArray.map { it.jsonArray.item() }
            val ids = row.getValue("ids").jsonArray.map { it.jsonPrimitive.content }
            assertWithMessage(row.getValue("case").jsonPrimitive.content)
                .that(MeeshyObjectMenuOrder.resolve(items).map { it.id }).containsExactlyElementsIn(ids).inOrder()
        }
    }

    @Test
    fun `quel que soit l'ordre recu, aucune ligne normale ne suit une ligne destructive`() {
        val pool = listOf(
            MeeshyObjectMenuItem(id = "a", title = "A"),
            MeeshyObjectMenuItem(id = "x", title = "X", role = MeeshyObjectMenuRole.Destructive),
            MeeshyObjectMenuItem(id = "b", title = "B"),
            MeeshyObjectMenuItem(id = "y", title = "Y", role = MeeshyObjectMenuRole.Destructive),
        )

        permutations(pool).forEach { received ->
            val roles = MeeshyObjectMenuOrder.resolve(received).map { it.role }
            assertWithMessage(received.joinToString { it.id }).that(roles).hasSize(pool.size)
            assertWithMessage(received.joinToString { it.id })
                .that(roles.dropWhile { it == MeeshyObjectMenuRole.Normal }.all { it == MeeshyObjectMenuRole.Destructive })
                .isTrue()
        }
    }

    // endregion

    // region La place

    @Test
    fun `la place suit les vecteurs de la fiche - O2, bascule, rabat, defilement, point, zone sure, RTL`() {
        rows("placement").forEach { row ->
            val placement = MeeshyObjectMenuPlacement.resolve(
                control = row.rect("control"),
                surface = row["surface"]?.takeIf { it !is JsonNull }?.jsonArray?.rect(),
                menu = row.getValue("menu").jsonArray.floats().let { Size(it[0], it[1]) },
                container = row.getValue("container").jsonArray.floats().let { Size(it[0], it[1]) },
                insets = row.getValue("insets").jsonArray.floats().let { MeeshyObjectMenuInsets(top = it[0], left = it[1], bottom = it[2], right = it[3]) },
                preferredEdge = edge(row.getValue("edge").jsonPrimitive.content),
                alignment = if (row.getValue("alignment").jsonPrimitive.content == "center") MeeshyObjectMenuAlignment.Center else MeeshyObjectMenuAlignment.End,
                isRightToLeft = row.getValue("rtl").jsonPrimitive.boolean,
            )
            val message = row.getValue("case").jsonPrimitive.content
            val frame = row.getValue("frame").jsonArray.floats()
            assertWithMessage("$message : x").that(placement.frame.left).isWithin(EPSILON).of(frame[0])
            assertWithMessage("$message : y").that(placement.frame.top).isWithin(EPSILON).of(frame[1])
            assertWithMessage("$message : largeur").that(placement.frame.width).isWithin(EPSILON).of(frame[2])
            assertWithMessage("$message : hauteur").that(placement.frame.height).isWithin(EPSILON).of(frame[3])
            assertWithMessage("$message : bord").that(placement.edge).isEqualTo(edge(row.getValue("resolvedEdge").jsonPrimitive.content))
            val origin = row.getValue("origin").jsonArray.floats()
            assertWithMessage("$message : origine x").that(placement.origin.x).isWithin(EPSILON).of(origin[0])
            assertWithMessage("$message : origine y").that(placement.origin.y).isWithin(EPSILON).of(origin[1])
            assertWithMessage("$message : defile").that(placement.scrolls).isEqualTo(row.getValue("scrolls").jsonPrimitive.boolean)
        }
    }

    @Test
    fun `le menu ne recouvre jamais la surface qui porte son controle, sauf quand rien ne tient`() {
        val surface = Rect(55f, 752f, 335f, 816f)
        val placement = MeeshyObjectMenuPlacement.resolve(
            control = Rect(279f, 760f, 327f, 808f),
            surface = surface,
            menu = Size(236f, 230f),
            container = Size(390f, 844f),
        )
        assertThat(placement.frame.overlaps(surface)).isFalse()
    }

    @Test
    fun `la zone sure d'un hote qui n'est pas la fenetre ne retient que ce qui la touche`() {
        val safe = MeeshyObjectMenuInsets(top = 59f, left = 0f, bottom = 34f, right = 0f)
        val inside = MeeshyObjectMenuInsets.within(safe, host = Rect(0f, 100f, 390f, 700f), window = Size(390f, 844f))
        assertThat(inside).isEqualTo(MeeshyObjectMenuInsets.Zero)
        val full = MeeshyObjectMenuInsets.within(safe, host = Rect(0f, 0f, 390f, 844f), window = Size(390f, 844f))
        assertThat(full).isEqualTo(safe)
        val partial = MeeshyObjectMenuInsets.within(safe, host = Rect(0f, 30f, 390f, 844f), window = Size(390f, 844f))
        assertThat(partial.top).isEqualTo(29f)
        assertThat(partial.bottom).isEqualTo(34f)
    }

    // endregion

    // region Ce que le menu montre (loi 13)

    @Test
    fun `la loi 13 - rien sans ligne, ni en-tete sans titre, un filet entre deux lignes, un voile sur demande`() {
        rows("chrome").forEach { row ->
            val header = row["header"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content
            val backdrop = if (row.getValue("backdrop").jsonPrimitive.content == "dim") MeeshyObjectMenuBackdrop.Dim else MeeshyObjectMenuBackdrop.Clear
            val chrome = MeeshyObjectMenuChrome.resolve(row.getValue("rows").jsonPrimitive.int, header, backdrop)
            assertWithMessage("$row : menu").that(chrome.showsMenu).isEqualTo(row.getValue("showsMenu").jsonPrimitive.boolean)
            assertWithMessage("$row : en-tete").that(chrome.showsHeader).isEqualTo(row.getValue("showsHeader").jsonPrimitive.boolean)
            assertWithMessage("$row : voile").that(chrome.showsScrim).isEqualTo(row.getValue("showsScrim").jsonPrimitive.boolean)
            assertWithMessage("$row : filets").that(chrome.dividerCount).isEqualTo(row.getValue("dividers").jsonPrimitive.int)
            assertWithMessage("$row : fermeture").that(chrome.requestsDismiss).isEqualTo(row.getValue("requestsDismiss").jsonPrimitive.boolean)
        }
    }

    @Test
    fun `une liste vide ferme le menu une fois, et une ancre pas encore posee n'est pas une ancre disparue`() {
        assertThat(MeeshyObjectMenuDismissal.isEmpty(isPresented = true, rowCount = 0)).isTrue()
        assertThat(MeeshyObjectMenuDismissal.isEmpty(isPresented = true, rowCount = 1)).isFalse()
        assertThat(MeeshyObjectMenuDismissal.isEmpty(isPresented = false, rowCount = 0)).isFalse()
        assertThat(MeeshyObjectMenuDismissal.anchorLost(isPresented = true, hadAnchor = true, hasAnchor = false)).isTrue()
        assertThat(MeeshyObjectMenuDismissal.anchorLost(isPresented = true, hadAnchor = false, hasAnchor = false)).isFalse()
        assertThat(MeeshyObjectMenuDismissal.anchorLost(isPresented = false, hadAnchor = true, hasAnchor = false)).isFalse()
        assertThat(MeeshyObjectMenuDismissal.anchorLost(isPresented = true, hadAnchor = true, hasAnchor = true)).isFalse()
    }

    // endregion

    // region Le choix et le mouvement

    @Test
    fun `choisir joue le haptique, ferme, puis remet l'identifiant - une fois chacun, dans cet ordre`() {
        val order = vectors().getValue("choice").jsonArray.map { it.jsonPrimitive.content }
        val calls = mutableListOf<String>()

        MeeshyObjectMenuChoice.commit(
            id = "lock",
            haptic = MeeshyObjectMenuHaptic.Light,
            playHaptic = { calls += "haptic" },
            dismiss = { calls += "dismiss" },
            select = { calls += "select:$it" },
        )

        assertThat(calls).containsExactly("haptic", "dismiss", "select:lock").inOrder()
        assertThat(calls.map { it.substringBefore(':') }).containsExactlyElementsIn(order).inOrder()
    }

    @Test
    fun `sans haptique, rien ne vibre`() {
        val calls = mutableListOf<String>()

        MeeshyObjectMenuChoice.commit("a", MeeshyObjectMenuHaptic.None, { calls += "haptic" }, { calls += "dismiss" }, { calls += "select" })

        assertThat(calls).containsExactly("dismiss", "select").inOrder()
    }

    @Test
    fun `le mouvement - echelle 0,92 et 200 ms, fondu seul de 150 ms sous reduire les animations`() {
        val normal = MeeshyObjectMenuMotion.resolve(reduceMotion = false)
        assertThat(normal.scale).isEqualTo(0.92f)
        assertThat(normal.enterMilliseconds).isEqualTo(200)
        assertThat(normal.exitMilliseconds).isEqualTo(150)
        val reduced = MeeshyObjectMenuMotion.resolve(reduceMotion = true)
        assertThat(reduced.scale).isEqualTo(1f)
        assertThat(reduced.enterMilliseconds).isEqualTo(150)
        assertThat(reduced.exitMilliseconds).isEqualTo(150)
    }

    // endregion

    // region Contraste

    @Test
    fun `le titre tient 4,5 sur 1 sur le verre dense au pire fond, Retirer 3 sur 1, calcules depuis les recettes`() {
        val contrast = vectors().getValue("contrast").jsonObject
        val glass = Color.Black.copy(alpha = contrast.float("denseFillOpacity"))
        val worst = Color.White
        val under = Color(
            red = glass.red * glass.alpha + worst.red * (1 - glass.alpha),
            green = glass.green * glass.alpha + worst.green * (1 - glass.alpha),
            blue = glass.blue * glass.alpha + worst.blue * (1 - glass.alpha),
        )

        assertThat(contrast(MeeshyMediaChromeColors.OnMedia, under)).isAtLeast(contrast.float("titleMin").toDouble())
        assertThat(contrast(MeeshyPalette.ErrorSoft, under)).isAtLeast(contrast.float("destructiveMin").toDouble())
        assertThat(MeeshyBorder.regular.value).isEqualTo(1f)
    }

    // endregion

    // region Mots

    @Test
    fun `le nom de la fermeture est traduit dans les sept langues`() {
        listOf("values", "values-fr", "values-es", "values-de", "values-it", "values-pt", "values-ar").forEach { folder ->
            val text = File(repositoryRoot(), "$RES/$folder").listFiles { f -> f.name.startsWith("strings") }.orEmpty()
                .joinToString("\n") { it.readText() }
            assertWithMessage("$folder : kit_object_menu_dismiss")
                .that(Regex("""<string name="kit_object_menu_dismiss">[^<]+</string>""").containsMatchIn(text)).isTrue()
        }
    }

    // endregion

    // region Gardes de source

    @Test
    fun `aucun verre, aucune couleur en dur, aucun type du composer, aucun menu systeme dans les fichiers de K18`() {
        k18Sources().forEach { file ->
            val code = code(file)
            val name = file.name
            assertWithMessage("$name Color(0x").that(code).doesNotContain("Color(0x")
            assertWithMessage("$name Color.White").that(code).doesNotContain("Color.White")
            assertWithMessage("$name Color.Black").that(code).doesNotContain("Color.Black")
            assertWithMessage("$name MeeshyGlassSurface").that(code).doesNotContain("MeeshyGlassSurface")
            assertWithMessage("$name Composer").that(code).doesNotContain("Composer")
            assertWithMessage("$name blur").that(code).doesNotContain("blur(")
            assertWithMessage("$name DropdownMenu").that(code).doesNotContain("DropdownMenu")
            assertWithMessage("$name Popup").that(code).doesNotContain("Popup(")
            assertWithMessage("$name app").that(code).doesNotContain("me.meeshy.app")
        }
    }

    @Test
    fun `aucune entree d'appui long ni de clic droit dans les fichiers du kit`() {
        k18Sources().forEach { file ->
            val code = code(file)
            assertWithMessage("${file.name} onLongClick").that(code).doesNotContain("onLongClick")
            assertWithMessage("${file.name} combinedClickable").that(code).doesNotContain("combinedClickable")
            assertWithMessage("${file.name} detectTapGestures").that(code).doesNotContain("onLongPress")
            assertWithMessage("${file.name} contextmenu").that(code).doesNotContain("contextClick")
        }
    }

    @Test
    fun `le menu lit ses lois dans la loi pure, sans les reecrire`() {
        val face = code(File(repositoryRoot(), "$KIT/MeeshyObjectMenu.kt"))
        val host = code(File(repositoryRoot(), "$KIT/MeeshyObjectMenuHost.kt"))

        assertThat(face).contains("MeeshyObjectMenuOrder.resolve(")
        assertThat(face).contains("MeeshyObjectMenuChrome.resolve(")
        assertThat(host).contains("MeeshyObjectMenuPlacement.resolve(")
        assertThat(host).contains("MeeshyObjectMenuChoice.commit(")
        assertThat(host).contains("MeeshyObjectMenuDismissal.")
        assertThat(face).contains("MeeshyGlass(")
    }

    @Test
    fun `seules l'echelle et l'opacite s'animent - ni le flou, ni l'ombre, ni la hauteur, ni la mise en page`() {
        k18Sources().forEach { file ->
            val code = code(file)
            listOf(
                "animateContentSize", "AnimatedVisibility", "AnimatedContent", "updateTransition", "animateDpAsState",
                "animateIntOffsetAsState", "animateOffsetAsState", "animateSizeAsState", "animateFloatAsState",
                "shadowElevation", "renderEffect", "shadow(",
            ).forEach { forbidden -> assertWithMessage("${file.name} $forbidden").that(code).doesNotContain(forbidden) }
        }
        val host = code(File(repositoryRoot(), "$KIT/MeeshyObjectMenuHost.kt"))
        assertThat(host).contains("graphicsLayer {")
        assertThat(host).contains("alpha = progress")
        assertThat(host).contains("scaleX = grown")
    }

    // endregion

    // region Aides

    private fun <T> permutations(items: List<T>): List<List<T>> =
        if (items.size <= 1) {
            listOf(items)
        } else {
            items.indices.flatMap { index ->
                permutations(items.filterIndexed { other, _ -> other != index }).map { rest -> listOf(items[index]) + rest }
            }
        }

    private fun contrast(ink: Color, on: Color): Double {
        val drawn = luminance(ink)
        val base = luminance(on)
        return (maxOf(drawn, base) + 0.05) / (minOf(drawn, base) + 0.05)
    }

    private fun luminance(color: Color): Double {
        fun channel(c: Float): Double = c.toDouble().let { if (it <= 0.03928) it / 12.92 else ((it + 0.055) / 1.055).pow(2.4) }
        return 0.2126 * channel(color.red) + 0.7152 * channel(color.green) + 0.0722 * channel(color.blue)
    }

    private fun JsonArray.item(): MeeshyObjectMenuItem = MeeshyObjectMenuItem(
        id = this[0].jsonPrimitive.content,
        title = this[1].jsonPrimitive.content,
        role = if (this[2].jsonPrimitive.content == "destructive") MeeshyObjectMenuRole.Destructive else MeeshyObjectMenuRole.Normal,
    )

    private fun edge(name: String): MeeshyObjectMenuEdge = if (name == "below") MeeshyObjectMenuEdge.Below else MeeshyObjectMenuEdge.Above

    private fun JsonArray.floats(): List<Float> = map { it.jsonPrimitive.float }

    private fun JsonArray.rect(): Rect = floats().let { Rect(it[0], it[1], it[0] + it[2], it[1] + it[3]) }

    private fun JsonObject.rect(name: String): Rect = getValue(name).jsonArray.rect()

    private fun JsonObject.float(name: String): Float = getValue(name).jsonPrimitive.float

    private fun rows(key: String): List<JsonObject> = vectors().getValue(key).jsonArray.map { it.jsonObject }.also { assertThat(it).isNotEmpty() }

    private fun vectors(): JsonObject = Json.parseToJsonElement(File(repositoryRoot(), VECTORS).readText()).jsonObject

    private fun repositoryRoot(): File {
        val start = File("").absoluteFile
        return generateSequence(start) { it.parentFile }
            .firstOrNull { File(it, VECTORS).isFile }
            ?: File(start, "../..").canonicalFile.also { check(File(it, VECTORS).isFile) { "dépôt introuvable depuis ${start.absolutePath}" } }
    }

    private fun k18Sources(): List<File> =
        File(repositoryRoot(), KIT).listFiles { file -> file.extension == "kt" && file.name.startsWith("MeeshyObjectMenu") }.orEmpty().toList()
            .also { assertThat(it).hasSize(4) }

    /** Le code d'un fichier, commentaires retirés : une garde de source lit ce qui s'exécute, pas ce qui s'explique. */
    private fun code(file: File): String = file.readLines()
        .filterNot { it.trim().let { line -> line.startsWith("//") || line.startsWith("*") || line.startsWith("/*") } }
        .joinToString("\n")

    // endregion

    private companion object {
        const val VECTORS = "docs/product/kit/K18-MeeshyObjectMenu.vectors.json"
        const val KIT = "apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit"
        const val RES = "apps/android/sdk-ui/src/main/res"
        const val EPSILON = 0.001f
    }
}
