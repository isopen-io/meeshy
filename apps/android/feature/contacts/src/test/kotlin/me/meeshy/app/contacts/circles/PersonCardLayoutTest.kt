package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.UnifiedMapDensity
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyLabeledActionRecipe
import me.meeshy.ui.component.kit.MeeshyLabeledActionSize
import org.junit.Test

/**
 * La fiche d'une personne sur la carte reprend l'ordre d'iOS (#22517) : Appeler · Écrire · Talkie · Bring, le reste derrière
 * ⋯. Et les fiches de la carte dessinent leurs boutons par le KIT (#26590, iso #26589) : garde de source.
 */
class PersonCardLayoutTest {
    private val tile: PersonCardTile = {}

    @Test
    fun `sous le pouce, Appeler vient avant Ecrire, puis Talkie et Bring`() {
        val layout = PersonCardLayout.of(LocationMapActions(onWrite = {}, onCall = {}, talkie = tile, bring = tile))

        assertThat(layout.actions)
            .containsExactly(PersonCardAction.CALL, PersonCardAction.WRITE, PersonCardAction.TALKIE, PersonCardAction.BRING)
            .inOrder()
    }

    @Test
    fun `une action que l hote n offre pas est absente, jamais grisee`() {
        val layout = PersonCardLayout.of(LocationMapActions(onWrite = {}))

        assertThat(layout.actions).containsExactly(PersonCardAction.WRITE)
    }

    @Test
    fun `Itineraire vit toujours derriere le menu, Partager la mienne seulement si l hote l offre`() {
        assertThat(PersonCardLayout.of(LocationMapActions()).more).containsExactly(PersonCardMore.DIRECTIONS)
        assertThat(PersonCardLayout.of(LocationMapActions(onShareMine = {})).more)
            .containsExactly(PersonCardMore.DIRECTIONS, PersonCardMore.SHARE_MINE)
            .inOrder()
    }

    @Test
    fun `quand la distance est la, c est elle qui lance l itineraire - le menu ne le repete pas (#24046)`() {
        val known = PersonCardDistance.Known(1_200.0, isApproximate = false)

        assertThat(PersonCardLayout.of(LocationMapActions(), known).more).isEmpty()
        assertThat(PersonCardLayout.of(LocationMapActions(onShareMine = {}, onAskExtend = {}), known).more)
            .containsExactly(PersonCardMore.SHARE_MINE, PersonCardMore.ASK_EXTEND)
            .inOrder()
    }

    @Test
    fun `sans ligne de distance, l itineraire reste derriere le menu - il ne se perd jamais (#24046)`() {
        assertThat(PersonCardLayout.of(LocationMapActions(), PersonCardDistance.Invite).more).containsExactly(PersonCardMore.DIRECTIONS)
        assertThat(PersonCardLayout.of(LocationMapActions(), PersonCardDistance.Unknown).more).containsExactly(PersonCardMore.DIRECTIONS)
    }

    @Test
    fun `Itineraire et Partager la mienne ne sont jamais sous le pouce`() {
        val layout = PersonCardLayout.of(LocationMapActions(onShareMine = {}, onWrite = {}, onCall = {}))

        assertThat(layout.actions).containsExactly(PersonCardAction.CALL, PersonCardAction.WRITE).inOrder()
    }

    @Test
    fun `la distance est approximative des que la position servie est floue, arrondie a sa maille (#22644)`() {
        assertThat(PersonCardLayout.distance(1_200.0, SharedLocationPrecision.EXACT, canAuthorize = true))
            .isEqualTo(PersonCardDistance.Known(1_200.0, isApproximate = false))
        assertThat(PersonCardLayout.distance(1_200.0, SharedLocationPrecision.CITY, canAuthorize = true))
            .isEqualTo(PersonCardDistance.Known(10_000.0, isApproximate = true))
        assertThat(PersonCardLayout.distance(2_600.0, SharedLocationPrecision.NEIGHBORHOOD, canAuthorize = true))
            .isEqualTo(PersonCardDistance.Known(3_000.0, isApproximate = true))
    }

    @Test
    fun `sans ma position, la distance invite a l autoriser, et se tait si l hote ne sait pas la demander`() {
        assertThat(PersonCardLayout.distance(null, SharedLocationPrecision.EXACT, canAuthorize = true))
            .isEqualTo(PersonCardDistance.Invite)
        assertThat(PersonCardLayout.distance(null, SharedLocationPrecision.EXACT, canAuthorize = false))
            .isEqualTo(PersonCardDistance.Unknown)
    }

    @Test
    fun `Demander a prolonger vit derriere le menu, apres Partager la mienne, seulement si l hote l offre (#22569)`() {
        assertThat(PersonCardLayout.of(LocationMapActions(onShareMine = {}, onAskExtend = {})).more)
            .containsExactly(PersonCardMore.DIRECTIONS, PersonCardMore.SHARE_MINE, PersonCardMore.ASK_EXTEND)
            .inOrder()
        assertThat(PersonCardLayout.of(LocationMapActions(onShareMine = {})).more).doesNotContain(PersonCardMore.ASK_EXTEND)
    }

    @Test
    fun `Tu vas bien et Dispo pour un appel suivent Demander a prolonger, dans l ordre du menu d iOS (#25270)`() {
        val actions = LocationMapActions(onShareMine = {}, onAskExtend = {}, onAskWellbeing = {}, onAskCall = {})

        assertThat(PersonCardLayout.of(actions).more)
            .containsExactly(
                PersonCardMore.DIRECTIONS,
                PersonCardMore.SHARE_MINE,
                PersonCardMore.ASK_EXTEND,
                PersonCardMore.ASK_WELLBEING,
                PersonCardMore.ASK_CALL,
            )
            .inOrder()
    }

    @Test
    fun `une demande que l application n offre pas est absente du menu, jamais grisee (#25270)`() {
        val onlyWellbeing = PersonCardLayout.of(LocationMapActions(onAskWellbeing = {})).more

        assertThat(onlyWellbeing).contains(PersonCardMore.ASK_WELLBEING)
        assertThat(onlyWellbeing).doesNotContain(PersonCardMore.ASK_CALL)
        assertThat(PersonCardLayout.of(LocationMapActions()).more).containsNoneOf(PersonCardMore.ASK_WELLBEING, PersonCardMore.ASK_CALL)
    }

    private val androidRoot: File = generateSequence(File(System.getProperty("user.dir").orEmpty()).absoluteFile) { it.parentFile }
        .first { File(it, "feature/contacts/src/main").isDirectory }

    private fun code(path: String): String = File(androidRoot, path).readText()
        .replace(Regex("/\\*.*?\\*/", RegexOption.DOT_MATCHES_ALL), "")
        .replace(Regex("(?m)^\\s*//.*$"), "")

    private val circles = "feature/contacts/src/main/kotlin/me/meeshy/app/contacts/circles"

    @Test
    fun `les fiches de la carte posent leurs boutons par le KIT - K32 dense en rangee, le menu en disque K02 (#26590)`() {
        listOf("$circles/PersonLocationCard.kt", "$circles/OwnLocationCard.kt").forEach { path ->
            val source = code(path)
            assertThat(source).contains("MeeshyActionGrid(")
            assertThat(source).contains("columns = MeeshyActionColumns.Row")
            assertThat(source).contains("size = MAP_CARD_ACTION_SIZE")
            assertThat(source).contains("MeeshyLabeledAction(")
            assertThat(source).doesNotContain("MapCompactAction")
            assertThat(source).doesNotContain("IconButton(")
        }
        val person = code("$circles/PersonLocationCard.kt")
        assertThat(person).contains("MeeshyGlassButton(")
        assertThat(person).contains("MeeshyIcons.MoreHorizontal")
        assertThat(File(androidRoot, "$circles/MapCompactAction.kt").exists()).isFalse()
    }

    @Test
    fun `les tuiles Talkie et Bring de l hote sont l action du kit, a la taille de la grille (#26590)`() {
        val tiles = code("feature/profile/src/main/kotlin/me/meeshy/app/profile/PersonCardTiles.kt")

        assertThat(tiles).contains("MeeshyLabeledAction(")
        assertThat(tiles).contains("size = size")
        assertThat(tiles).doesNotContain("MapCompactAction")
        assertThat(tiles).doesNotContain("UNUSED_PARAMETER")
    }

    @Test
    fun `la taille d une action de fiche est la dense du kit et tient la loi de densite de la carte (#24074, #26590)`() {
        val action = MeeshyLabeledActionRecipe.resolve(size = MAP_CARD_ACTION_SIZE)

        assertThat(MAP_CARD_ACTION_SIZE).isEqualTo(MeeshyLabeledActionSize.S36)
        assertThat(action.diameter).isEqualTo(UnifiedMapDensity.ACTION_DISC_DP.toDouble())
        assertThat(action.faceSize).isEqualTo(MeeshyGlassButtonSize.S36)
        assertThat(action.faceScale).isEqualTo(1.0)
        assertThat(action.minTargetWidth).isAtLeast(UnifiedMapDensity.TARGET_DP.toDouble())
        assertThat(action.minTargetHeight).isEqualTo(UnifiedMapDensity.ACTION_MIN_HEIGHT_DP.toDouble())
        assertThat(action.labelFontSize).isEqualTo(UnifiedMapDensity.ACTION_LABEL_SP.toDouble())
        assertThat(action.labelGap).isEqualTo(UnifiedMapDensity.ACTION_LABEL_GAP_DP.toDouble())
    }
}

