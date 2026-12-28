package me.meeshy.app.contacts.circles

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import java.util.Locale
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.BringRemainingBadge
import me.meeshy.sdk.model.relation.SharedLocationCircle
import me.meeshy.sdk.model.relation.SharedLocationMotion
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.UnifiedMapDistance
import me.meeshy.sdk.model.relation.UnifiedMapPlaceLevel
import me.meeshy.sdk.model.relation.UnifiedMapPlaceTitle
import me.meeshy.sdk.model.relation.UnifiedMapZonePersonRow
import me.meeshy.ui.component.kit.MeeshyActionColumns
import me.meeshy.ui.component.kit.MeeshyActionGrid
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyLabeledAction
import me.meeshy.ui.component.kit.MeeshyLabeledActionSize
import me.meeshy.ui.component.talkie.TalkieSpectrumField
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Les photos de la carte épurée (#24046, #24074, #24075, #24076) : la fiche d'une personne (distance connue, clair et
 * sombre), les rangées d'une zone, le titre de lieu aux grains ville et quartier sur un fond factice (plan clair, image
 * sombre), la fiche dense sous le spectre du Talkie (niveau injecté), et l'action Bring avec et sans sa pastille « 1 ».
 * Seulement par `-Pmeeshy.map.photos=record` ; les PNG vont sous `build/outputs/map-photos`, jamais au dépôt.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MapScreensPhotoTest {

    @get:Rule
    val compose = createComposeRule()

    private val now = 1_800_000_000_000L
    private val minute = 60_000L

    private fun assumeRecording() {
        assumeTrue(
            "photos de la carte : seulement par -Pmeeshy.map.photos=record",
            System.getProperty(MODE_PROPERTY) == "record",
        )
    }

    private fun photograph(name: String) {
        compose.mainClock.advanceTimeBy(SETTLE_MS)
        compose.waitForIdle()
        val directory = File(checkNotNull(System.getProperty(DIRECTORY_PROPERTY)) { "$DIRECTORY_PROPERTY absent" })
        directory.mkdirs()
        compose.onRoot().captureRoboImage(File(directory, "$name.png"))
    }

    private fun pin() = SharedLocationPin(
        userId = "u2",
        point = GeoPoint(48.8530, 2.3690),
        radiusMeters = 0.0,
        precision = SharedLocationPrecision.EXACT,
        circle = SharedLocationCircle.CLOSE,
        name = "Léo Marchetti",
        initials = "LM",
        deadlineMillis = now + 42 * minute,
        motion = SharedLocationMotion.WALKING,
        motionUntilMillis = now + 5 * minute,
    )

    private fun zoneRow(id: String, name: String, fromMe: UnifiedMapDistance) = UnifiedMapZonePersonRow(
        userId = id,
        name = name,
        initials = name.take(2),
        avatarUrl = null,
        ring = null,
        circle = SharedLocationCircle.CLOSE,
        fromZone = UnifiedMapDistance.Exact(400.0, walkingMinutes = 5),
        fromMe = fromMe,
    )

    @Composable
    private fun Frame(darkTheme: Boolean, content: @Composable () -> Unit) {
        MeeshyTheme(darkTheme = darkTheme) {
            Box(Modifier.width(411.dp).background(MeeshyTheme.tokens.backgroundPrimary).padding(16.dp)) { content() }
        }
    }

    private fun photographPersonCard(name: String, darkTheme: Boolean) {
        assumeRecording()
        compose.setContent {
            Frame(darkTheme) {
                PersonLocationCard(
                    pin = pin(),
                    updatedAtMillis = now - 11 * minute,
                    own = GeoPoint(48.8566, 2.3522),
                    actions = LocationMapActions(onShareMine = {}, onWrite = {}, onCall = {}),
                    onDirections = {},
                    onAuthorizeLocation = {},
                    nowMillis = now,
                )
            }
        }
        photograph(name)
    }

    private fun photographZoneRows(name: String, darkTheme: Boolean) {
        assumeRecording()
        val rows = listOf(
            zoneRow("u2", "Léo Marchetti", UnifiedMapDistance.Exact(2_400.0, walkingMinutes = 30)),
            zoneRow("u3", "Awa Diallo", UnifiedMapDistance.Approximate(10_000.0)),
            zoneRow("u4", "Inès Moreau", UnifiedMapDistance.Unknown),
        )
        compose.setContent { Frame(darkTheme) { ZonePeople(rows = rows, onPickPerson = {}) } }
        photograph(name)
    }

    private fun photographPlaceTitle(name: String, level: UnifiedMapPlaceLevel, text: String, isOverImagery: Boolean) {
        assumeRecording()
        compose.setContent {
            MeeshyTheme(darkTheme = isOverImagery) {
                Box(
                    Modifier
                        .size(411.dp, 220.dp)
                        .background(if (isOverImagery) Color(0xFF24372B) else Color(0xFFE8E4D8))
                        .padding(horizontal = 56.dp, vertical = 16.dp),
                    contentAlignment = Alignment.TopCenter,
                ) {
                    UnifiedMapPlaceTitleView(UnifiedMapPlaceTitle(level, text), isOverImagery = isOverImagery)
                }
            }
        }
        photograph(name)
    }

    private fun photographSpeakingCard(name: String, darkTheme: Boolean) {
        assumeRecording()
        val actions = LocationMapActions(
            onShareMine = {},
            onWrite = {},
            onCall = {},
            talkie = { size ->
                MapCardActionWithNote(note = "Tu parles à Léo") {
                    MeeshyLabeledAction("Talkie", MeeshyIcons.Waveform, onClick = null, kind = MeeshyGlassButtonKind.Active, size = size)
                }
            },
            bring = { size -> MeeshyLabeledAction("Bring", MeeshyIcons.BellFilled, onClick = {}, size = size, badge = "1", glyphTint = MeeshyPalette.Error) },
        )
        compose.setContent {
            Frame(darkTheme) {
                PersonCardSurface(
                    backdrop = { modifier ->
                        TalkieSpectrumField(shows = true, tint = MeeshyPalette.Indigo500, modifier = modifier, stillLevel = SPOKEN_LEVEL)
                    },
                ) {
                    PersonLocationCard(
                        pin = pin(),
                        updatedAtMillis = now - 11 * minute,
                        own = GeoPoint(48.8566, 2.3522),
                        actions = actions,
                        onDirections = {},
                        onAuthorizeLocation = {},
                        nowMillis = now,
                    )
                }
            }
        }
        photograph(name)
    }

    @Composable
    private fun BringAction(size: MeeshyLabeledActionSize, badge: String?) =
        MeeshyLabeledAction("Bring", MeeshyIcons.BellFilled, onClick = {}, size = size, badge = badge, glyphTint = MeeshyPalette.Error)

    private fun photographBringBadge(name: String, darkTheme: Boolean) {
        assumeRecording()
        val locale = Locale.FRENCH
        compose.setContent {
            Frame(darkTheme) {
                MeeshyActionGrid(
                    actions = listOf<PersonCardTile>(
                        { size -> BringAction(size, BringRemainingBadge.resolve(1).text(locale)) },
                        { size -> BringAction(size, BringRemainingBadge.resolve(2).text(locale)) },
                        { size -> BringAction(size, BringRemainingBadge.resolve(null as Int?).text(locale)) },
                    ),
                    columns = MeeshyActionColumns.Row,
                    size = MAP_CARD_ACTION_SIZE,
                )
            }
        }
        photograph(name)
    }

    @Test
    fun `titre de lieu ville sur le plan`() = photographPlaceTitle("titre-ville-plan", UnifiedMapPlaceLevel.CITY, "Paris", isOverImagery = false)

    @Test
    fun `titre de lieu ville sur l image`() = photographPlaceTitle("titre-ville-image", UnifiedMapPlaceLevel.CITY, "Paris", isOverImagery = true)

    @Test
    fun `titre de lieu quartier sur le plan`() =
        photographPlaceTitle("titre-quartier-plan", UnifiedMapPlaceLevel.DISTRICT, "Quartier Saint-Germain-des-Prés", isOverImagery = false)

    @Test
    fun `titre de lieu quartier sur l image`() =
        photographPlaceTitle("titre-quartier-image", UnifiedMapPlaceLevel.DISTRICT, "Quartier Saint-Germain-des-Prés", isOverImagery = true)

    @Test
    fun `fiche dense sous le spectre clair`() = photographSpeakingCard("fiche-spectre-clair", darkTheme = false)

    @Test
    fun `fiche dense sous le spectre sombre`() = photographSpeakingCard("fiche-spectre-sombre", darkTheme = true)

    @Test
    fun `bring un restant, deux restants, sans limite clair`() = photographBringBadge("bring-pastille-clair", darkTheme = false)

    @Test
    fun `bring un restant, deux restants, sans limite sombre`() = photographBringBadge("bring-pastille-sombre", darkTheme = true)

    @Test
    fun `fiche d une personne clair`() = photographPersonCard("fiche-personne-clair", darkTheme = false)

    @Test
    fun `fiche d une personne sombre`() = photographPersonCard("fiche-personne-sombre", darkTheme = true)

    @Test
    fun `rangees d une zone clair`() = photographZoneRows("rangees-zone-clair", darkTheme = false)

    @Test
    fun `rangees d une zone sombre`() = photographZoneRows("rangees-zone-sombre", darkTheme = true)

    private companion object {
        const val MODE_PROPERTY = "meeshy.map.photos"
        const val DIRECTORY_PROPERTY = "meeshy.map.photosDir"
        const val SETTLE_MS = 3_000L
        const val SPOKEN_LEVEL = 0.8f
    }
}
