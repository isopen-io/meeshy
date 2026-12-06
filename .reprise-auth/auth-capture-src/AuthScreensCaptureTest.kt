package me.meeshy.app.auth

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import io.mockk.coEvery
import io.mockk.mockk
import java.io.File
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.net.InMemoryServerEnvironmentStore
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Captures de recette des écrans d'accès, rendus sans session (hors dépôt : posé pour la seule phase de capture). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w360dp-h740dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AuthScreensCaptureTest {
    @get:Rule val rule = createComposeRule()

    private fun capture(name: String, dark: Boolean, content: @Composable () -> Unit) {
        var host: View? = null
        rule.mainClock.autoAdvance = false
        rule.setContent {
            host = LocalView.current
            MeeshyTheme(darkTheme = dark) { Box(Modifier.size(360.dp, 740.dp)) { content() } }
        }
        rule.mainClock.advanceTimeBy(2_500)
        val bitmap = rule.runOnIdle {
            val view = checkNotNull(host)
            Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }
        }
        val dir = File(System.getenv("AUTH_CAPTURE_DIR") ?: "build/auth-captures").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun authViewModel(): AuthViewModel {
        val repository = mockk<AuthRepository>(relaxed = true)
        coEvery { repository.restoreBackedUpSession() } returns null
        return AuthViewModel(
            repository,
            mockk(relaxed = true),
            InMemorySavedAccountsStore(),
            object : CacheClock { override fun nowMillis(): Long = 0L },
            MeeshyConfig(),
            InMemoryServerEnvironmentStore(),
        )
    }

    @Test fun welcome() = capture("01-accueil", dark = true) { WelcomeScreen(onCreateAccount = {}, onSignIn = {}) }

    @Test fun loginDark() = capture("02-connexion-sombre", dark = true) { LoginScreen(viewModel = authViewModel(), onAuthenticated = {}) }

    @Test fun loginLight() = capture("03-connexion-clair", dark = false) { LoginScreen(viewModel = authViewModel(), onAuthenticated = {}) }

    @Test fun magicLink() = capture("04-lien-magique", dark = true) {
        RecoveryScaffold(title = "Connexion par e-mail", onBack = {}, centered = true) {
            MagicLinkEmailInput(state = MagicLinkUiState(), onEvent = {})
        }
    }
}
