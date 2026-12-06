package me.meeshy.ui.component.avatar

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.battery.BatteryPhase
import me.meeshy.sdk.model.battery.BatteryState
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.chrome.FriendFlamePill
import me.meeshy.ui.component.chrome.FriendFlamePillTestTag
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * L'avatar complet de la ligne d'ami (vue Amis v2, A1–A3) : chaque pastille n'existe que si sa donnée est servie, et
 * l'orbite d'écoute se pose immobile sous « Réduire les animations ».
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FriendAvatarTest {

    @get:Rule
    val compose = createComposeRule()

    private val battery = BatteryState(
        userId = "ines",
        phase = BatteryPhase.LOW,
        level = 18,
        charging = false,
        lowPower = false,
        estimatedMinutes = null,
        measuredAtMillis = 0L,
        deviceLabel = null,
    )

    private fun show(
        level: RelationLevel? = null,
        mood: String? = null,
        battery: BatteryState? = null,
        listening: String? = null,
        reduceMotion: Boolean = false,
    ) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalReduceMotion provides reduceMotion) {
                    FriendAvatar(
                        name = "Inès Benali",
                        imageUrl = null,
                        containerColor = MeeshyPalette.Indigo500,
                        presence = PresenceState.ONLINE,
                        level = level,
                        moodEmoji = mood,
                        battery = battery,
                        listening = listening,
                    )
                }
            }
        }
    }

    private fun exists(tag: String) = compose.onNodeWithTag(tag, useUnmergedTree = true).assertExists()
    private fun absent(tag: String) = compose.onNodeWithTag(tag, useUnmergedTree = true).assertDoesNotExist()

    @Test
    fun `rien de servi - ni pastille de cercle, ni humeur, ni orbite`() {
        show()

        exists(FriendAvatarTestTag)
        absent(CircleLevelBadgeTestTag)
        absent(FriendAvatarMoodTestTag)
        absent(AvatarListeningOrbitTestTag)
    }

    @Test
    fun `un Sang porte sa pastille de cercle`() {
        show(level = RelationLevel.BLOOD)
        exists(CircleLevelBadgeTestTag)
    }

    @Test
    fun `aucune pastille de cercle hors cercle`() {
        show(level = RelationLevel.PUBLIC)
        absent(CircleLevelBadgeTestTag)
    }

    @Test
    fun `l'humeur se pose en haut a droite quand elle est servie`() {
        show(mood = "😊")
        exists(FriendAvatarMoodTestTag)
    }

    @Test
    fun `l'orbite tourne autour de l'avatar quand une ecoute est servie, et reste posee sous reduire les animations`() {
        show(listening = "🎵 Flowers · Spotify", reduceMotion = true, battery = battery)
        exists(AvatarListeningOrbitTestTag)
    }

    @Test
    fun `la flamme d'amitie se pose sur sa pastille ambre`() {
        compose.setContent { MeeshyTheme { FriendFlamePill(days = 12) } }
        exists(FriendFlamePillTestTag)
    }
}
