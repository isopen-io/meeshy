package me.meeshy.app.profile

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.profile.ProfileContextBanner
import me.meeshy.sdk.model.relation.ProfileCircle
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLink
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Les photos des profils épurés (#24050) : l'en-tête de ma page, le haut de la face Actions d'une autre personne (son
 * titre, la pilule de relation, le bandeau d'une demande) et la feuille « Notre cercle », en clair et en sombre. Des
 * modèles de test, aucun magasin : les rangées de la face qui lisent un magasin (Talkie, Bring, position) n'y sont pas.
 * Seulement par `-Pmeeshy.profile.photos=record` ; les PNG vont sous `build/outputs/profile-photos`, jamais au dépôt.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ProfileScreensPhotoTest {

    @get:Rule
    val compose = createComposeRule()

    private val me = MeeshyUser(id = "u1", username = "ines.b", displayName = "Inès Benali", systemLanguage = "fr")

    private val circle = ProfileCircle(
        link = RelationLink(userId = "u2", effectiveLevel = RelationLevel.FRIEND, grantedByMe = RelationLevel.CLOSE),
    )

    private val callbacks = ProfileActionCallbacks(
        onSendMessage = {},
        onRequest = {},
        onCancel = {},
        onResend = {},
        onAccept = {},
        onDecline = {},
        onBlock = {},
        onUnblock = {},
        onReport = {},
    )

    private fun assumeRecording() {
        assumeTrue(
            "photos des profils : seulement par -Pmeeshy.profile.photos=record",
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

    @Composable
    private fun Frame(darkTheme: Boolean, content: @Composable () -> Unit) {
        MeeshyTheme(darkTheme = darkTheme) {
            Box(Modifier.width(411.dp).background(MeeshyTheme.tokens.backgroundPrimary).padding(16.dp)) { content() }
        }
    }

    private fun photographOwnHeader(name: String, darkTheme: Boolean) {
        assumeRecording()
        compose.setContent {
            Frame(darkTheme) {
                OwnProfileHeader(
                    user = me,
                    isEditing = false,
                    moodEmoji = null,
                    uploading = null,
                    onPickBanner = {},
                    onPickAvatar = {},
                    onOpenImage = {},
                    onMoodTap = null,
                    banner = {},
                )
            }
        }
        photograph(name)
    }

    private fun photographActionsHead(name: String, darkTheme: Boolean) {
        assumeRecording()
        compose.setContent {
            Frame(darkTheme) {
                Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
                    FaceHeader(title = stringResource(R.string.fiche_face_actions), level = circle.level, onOpenCircle = {})
                    ConnectionContextRow(banner = ProfileContextBanner.SENT, name = "Léo Marchetti")
                    ConnectionContextRow(banner = ProfileContextBanner.RECEIVED, name = "Léo Marchetti")
                }
            }
        }
        photograph(name)
    }

    private fun photographOurCircle(name: String, darkTheme: Boolean) {
        assumeRecording()
        compose.setContent {
            Frame(darkTheme) {
                OurCircleContent(
                    circle = circle,
                    displayName = "Léo Marchetti",
                    actions = callbacks,
                    allowPromote = true,
                    where = {},
                )
            }
        }
        photograph(name)
    }

    @Test
    fun `en-tete de mon profil clair`() = photographOwnHeader("mon-profil-entete-clair", darkTheme = false)

    @Test
    fun `en-tete de mon profil sombre`() = photographOwnHeader("mon-profil-entete-sombre", darkTheme = true)

    @Test
    fun `haut de la face Actions clair`() = photographActionsHead("face-actions-haut-clair", darkTheme = false)

    @Test
    fun `haut de la face Actions sombre`() = photographActionsHead("face-actions-haut-sombre", darkTheme = true)

    @Test
    fun `feuille Notre cercle clair`() = photographOurCircle("notre-cercle-clair", darkTheme = false)

    @Test
    fun `feuille Notre cercle sombre`() = photographOurCircle("notre-cercle-sombre", darkTheme = true)

    private companion object {
        const val MODE_PROPERTY = "meeshy.profile.photos"
        const val DIRECTORY_PROPERTY = "meeshy.profile.photosDir"
        const val SETTLE_MS = 3_000L
    }
}
