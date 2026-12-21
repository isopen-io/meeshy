package me.meeshy.app.contacts

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import me.meeshy.sdk.model.ConversationEngagementSnapshot
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.FriendRowSignals
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Les photos de la rangée d'un ami épurée (#24050) : un Sang en ligne avec sa flamme (la pastille de l'avatar porte le
 * cercle, plus aucune ligne de détail) et un Proche vu il y a deux heures (l'horloge et l'âge), en clair et en sombre.
 * Seulement par `-Pmeeshy.profile.photos=record` ; les PNG vont sous `build/outputs/profile-photos`, jamais au dépôt.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FriendRowPhotoTest {

    @get:Rule
    val compose = createComposeRule()

    private val now = System.currentTimeMillis()
    private fun iso(epochMillis: Long): String = java.time.Instant.ofEpochMilli(epochMillis).toString()

    private val friends = listOf(
        FriendRequestUser(id = "ines", username = "ines.b", displayName = "Inès Benali", isOnline = true, lastActiveAt = iso(now)),
        FriendRequestUser(id = "leo", username = "leo.m", displayName = "Léo Marchetti", isOnline = false, lastActiveAt = iso(now - 2 * 3_600_000L)),
    )

    private val signals = FriendRowSignals(
        levels = mapOf("ines" to RelationLevel.BLOOD, "leo" to RelationLevel.CLOSE),
        streaks = mapOf(
            "ines" to ConversationEngagementSnapshot(
                conversationId = "c1",
                totalPoints = 40,
                todayPoints = 0,
                streakDays = 12,
                day = java.time.LocalDate.now().toString(),
            ),
        ),
    )

    private fun photographRows(name: String, darkTheme: Boolean) {
        assumeTrue(
            "photos des profils : seulement par -Pmeeshy.profile.photos=record",
            System.getProperty(MODE_PROPERTY) == "record",
        )
        compose.setContent {
            MeeshyTheme(darkTheme = darkTheme) {
                CompositionLocalProvider(LocalFriendRowSignals provides signals) {
                    Column(Modifier.width(411.dp).background(MeeshyTheme.tokens.backgroundPrimary)) {
                        friends.forEach { friend -> FriendRow(friend = friend, moodEmoji = null, onClick = {}, nowMillis = now) }
                    }
                }
            }
        }
        compose.mainClock.advanceTimeBy(SETTLE_MS)
        compose.waitForIdle()
        val directory = File(checkNotNull(System.getProperty(DIRECTORY_PROPERTY)) { "$DIRECTORY_PROPERTY absent" })
        directory.mkdirs()
        compose.onRoot().captureRoboImage(File(directory, "$name.png"))
    }

    @Test
    fun `rangees d amis clair`() = photographRows("rangees-amis-clair", darkTheme = false)

    @Test
    fun `rangees d amis sombre`() = photographRows("rangees-amis-sombre", darkTheme = true)

    private companion object {
        const val MODE_PROPERTY = "meeshy.profile.photos"
        const val DIRECTORY_PROPERTY = "meeshy.profile.photosDir"
        const val SETTLE_MS = 3_000L
    }
}
