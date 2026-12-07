package me.meeshy.ui.component.avatar

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.width
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import me.meeshy.sdk.model.avatar.AvatarListeningOrbitLayout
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
    private companion object {
        const val HOST = "friend-avatar-host"
    }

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
        absent(AvatarCircleBadgeTestTag)
        absent(FriendAvatarMoodTestTag)
        absent(AvatarListeningOrbitTestTag)
    }

    @Test
    fun `un Sang porte sa pastille de cercle`() {
        show(level = RelationLevel.BLOOD)
        exists(AvatarCircleBadgeTestTag)
    }

    @Test
    fun `aucune pastille de cercle hors cercle`() {
        show(level = RelationLevel.PUBLIC)
        absent(AvatarCircleBadgeTestTag)
    }

    @Test
    fun `l'humeur se pose en haut a droite quand elle est servie`() {
        show(mood = "😊")
        exists(FriendAvatarMoodTestTag)
    }

    @Test
    fun `l'humeur prend le cote que la loi des ornements donne a l'empreinte, en haut cote fin`() {
        show(mood = "😊")
        val law = AvatarBadgeLayout(44f)
        val avatar = compose.onNodeWithTag(FriendAvatarTestTag, useUnmergedTree = true).getUnclippedBoundsInRoot()
        val mood = compose.onNodeWithTag(FriendAvatarMoodTestTag, useUnmergedTree = true).getUnclippedBoundsInRoot()

        assertThat(mood.width.value).isWithin(0.6f).of(law.mood.width)
        assertThat((mood.right - avatar.right).value).isWithin(1f).of(law.mood.x + law.mood.width - 44f)
        assertThat((avatar.top - mood.top).value).isWithin(1f).of(law.mood.x + law.mood.width - 44f)
    }

    @Test
    fun `la pastille de cercle prend le diametre et le lisere de la loi, en bas cote debut`() {
        show(level = RelationLevel.BLOOD)
        val law = checkNotNull(AvatarBadgeLayout(44f).circle)
        val avatar = compose.onNodeWithTag(FriendAvatarTestTag, useUnmergedTree = true).getUnclippedBoundsInRoot()
        val circle = compose.onNodeWithTag(AvatarCircleBadgeTestTag, useUnmergedTree = true).getUnclippedBoundsInRoot()

        assertThat(circle.width.value).isWithin(0.6f).of(law.width)
        assertThat((circle.left - avatar.left).value).isWithin(1f).of(law.x)
        assertThat((circle.top - avatar.top).value).isWithin(1f).of(law.y)
    }

    @Test
    fun `l'orbite tourne autour de l'avatar quand une ecoute est servie, et reste posee sous reduire les animations`() {
        show(listening = "🎵 Flowers · Spotify", reduceMotion = true, battery = battery)
        exists(AvatarListeningOrbitTestTag)
    }

    @Test
    fun `la place de l'orbite est reservee qu'une ecoute tourne ou non - le nom ne bouge pas quand elle parait`() {
        var listening by mutableStateOf<String?>(null)
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalReduceMotion provides true) {
                    Box(Modifier.testTag(HOST)) {
                        FriendAvatar(
                            name = "Inès Benali",
                            imageUrl = null,
                            containerColor = MeeshyPalette.Indigo500,
                            presence = null,
                            listening = listening,
                        )
                    }
                }
            }
        }
        val quiet = compose.onNodeWithTag(HOST).getBoundsInRoot().width

        listening = "🎵 Flowers · Spotify"
        compose.waitForIdle()

        assertThat(compose.onNodeWithTag(HOST).getBoundsInRoot().width.value).isWithin(0.5f).of(quiet.value)
        // 44 de cercle et, de chaque côté, la part de la portée de l'orbite (15 + 4 de jeu) que l'écart du nom ne donne pas.
        val room = AvatarListeningOrbitLayout.room(44f, given = FriendAvatarNameGap.value, clearance = 4f)
        assertThat(quiet.value).isWithin(0.5f).of(44f + 2 * room)
    }

    @Test
    fun `la flamme d'amitie se pose sur sa pastille ambre`() {
        compose.setContent { MeeshyTheme { FriendFlamePill(days = 12) } }
        exists(FriendFlamePillTestTag)
    }
}
