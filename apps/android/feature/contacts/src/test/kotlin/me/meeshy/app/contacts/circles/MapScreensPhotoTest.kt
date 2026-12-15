package me.meeshy.app.contacts.circles

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationCircle
import me.meeshy.sdk.model.relation.SharedLocationMotion
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.UnifiedMapDistance
import me.meeshy.sdk.model.relation.UnifiedMapZonePersonRow
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Les photos de la carte épurée (#24046) : la fiche d'une personne (distance connue, clair et sombre) et les rangées d'une
 * zone. Seulement par `-Pmeeshy.map.photos=record` ; les PNG vont sous `build/outputs/map-photos`, jamais au dépôt.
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
    }
}
