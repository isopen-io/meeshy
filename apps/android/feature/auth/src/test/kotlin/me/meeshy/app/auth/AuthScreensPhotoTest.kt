package me.meeshy.app.auth

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTextInput
import com.github.takahirom.roborazzi.captureRoboImage
import io.mockk.coEvery
import io.mockk.mockk
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.auth.LoginHandoffs
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.locale.DeviceLocaleProvider
import me.meeshy.sdk.net.InMemoryServerEnvironmentStore
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.notification.InMemoryPushPermissionDeferralStore
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AuthScreensPhotoTest {

    @get:Rule
    val compose = createComposeRule()

    private fun assumeRecording() {
        assumeTrue(
            "photos des ecrans d'auth : seulement par -Pmeeshy.auth.photos=record",
            System.getProperty(MODE_PROPERTY) == "record",
        )
    }

    private fun photograph(name: String, renderModes: List<String> = listOf(SOFTWARE)) {
        compose.mainClock.advanceTimeBy(SETTLE_MS)
        compose.waitForIdle()
        val directory = File(checkNotNull(System.getProperty(DIRECTORY_PROPERTY)) { "$DIRECTORY_PROPERTY absent" })
        directory.mkdirs()
        captureWith(renderModes, File(directory, "$name.png"), earlier = null)
    }

    private fun captureWith(renderModes: List<String>, file: File, earlier: Throwable?) {
        val mode = renderModes.firstOrNull() ?: throw checkNotNull(earlier) { "aucun mode de rendu pour ${file.name}" }
        runCatching { captureIn(mode, file) }.onFailure { failure ->
            System.err.println("AUTH-PHOTO ${file.name} : echec en rendu $mode")
            failure.printStackTrace()
            earlier?.let(failure::addSuppressed)
            captureWith(renderModes.drop(1), file, failure)
        }
    }

    private fun captureIn(mode: String, file: File) {
        val previous = System.getProperty(PIXEL_COPY_PROPERTY)
        if (mode == HARDWARE) System.setProperty(PIXEL_COPY_PROPERTY, HARDWARE) else System.clearProperty(PIXEL_COPY_PROPERTY)
        try {
            compose.onRoot().captureRoboImage(file)
            println("AUTH-PHOTO ${file.name} : prise en rendu $mode")
        } finally {
            if (previous == null) System.clearProperty(PIXEL_COPY_PROPERTY) else System.setProperty(PIXEL_COPY_PROPERTY, previous)
        }
    }

    private fun loginViewModel(): AuthViewModel {
        val repository = mockk<AuthRepository>(relaxed = true)
        coEvery { repository.restoreBackedUpSession() } returns null
        return AuthViewModel(
            repository,
            mockk(relaxed = true),
            InMemorySavedAccountsStore(),
            object : CacheClock {
                override fun nowMillis(): Long = 0L
            },
            MeeshyConfig(),
            InMemoryServerEnvironmentStore(),
        )
    }

    private fun signupViewModel(): SignupViewModel =
        SignupViewModel(
            mockk<AuthRepository>(relaxed = true),
            mockk(relaxed = true),
            object : DeviceLocaleProvider {
                override fun languageTag(): String = "en"
                override fun regionTag(): String = "US"
            },
            InMemoryPushPermissionDeferralStore(),
            loginHandoffs = LoginHandoffs(),
            provenSessions = provenOpener(),
            celebration = arrivalCelebration(),
        )

    private fun photographLogin(name: String, darkTheme: Boolean) {
        assumeRecording()
        val viewModel = loginViewModel()
        compose.setContent {
            MeeshyTheme(darkTheme = darkTheme) { LoginScreen(viewModel = viewModel, onAuthenticated = {}) }
        }
        photograph(name)
    }

    private fun photographSignup(name: String, darkTheme: Boolean, withChips: Boolean) {
        assumeRecording()
        Dispatchers.setMain(UnconfinedTestDispatcher())
        try {
            val viewModel = signupViewModel()
            compose.setContent {
                MeeshyTheme(darkTheme = darkTheme) {
                    SignupScreen(onClose = {}, onRegistered = {}, viewModel = viewModel)
                }
            }
            compose.waitForIdle()
            if (withChips) fillPhoneThenEmail()
            photograph(name, renderModes = listOf(HARDWARE, SOFTWARE))
        } finally {
            Dispatchers.resetMain()
        }
    }

    private fun fillPhoneThenEmail() {
        compose.onNodeWithTag(SIGNUP_PHONE_FIELD_TAG).performTextInput(PHONE)
        compose.waitForIdle()
        compose.onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(SIGNUP_EMAIL_TAG))).performTextInput(EMAIL)
        compose.waitForIdle()
        compose.onNodeWithTag(SIGNUP_CHIPS_TAG).assertExists()
    }

    @Test
    fun `login clair`() = photographLogin("login-clair", darkTheme = false)

    @Test
    fun `login sombre`() = photographLogin("login-sombre", darkTheme = true)

    @Test
    fun `signup au repos clair`() = photographSignup("signup-repos-clair", darkTheme = false, withChips = false)

    @Test
    fun `signup au repos sombre`() = photographSignup("signup-repos-sombre", darkTheme = true, withChips = false)

    @Test
    fun `signup avec les deux puces clair`() = photographSignup("signup-puces-clair", darkTheme = false, withChips = true)

    @Test
    fun `signup avec les deux puces sombre`() = photographSignup("signup-puces-sombre", darkTheme = true, withChips = true)

    @Test
    @Config(sdk = [30])
    fun `signup au repos clair sans calque de flou`() =
        photographSignup("signup-repos-clair-api30", darkTheme = false, withChips = false)

    @Test
    @Config(sdk = [30])
    fun `signup au repos sombre sans calque de flou`() =
        photographSignup("signup-repos-sombre-api30", darkTheme = true, withChips = false)

    @Test
    @Config(sdk = [30])
    fun `signup avec les deux puces clair sans calque de flou`() =
        photographSignup("signup-puces-clair-api30", darkTheme = false, withChips = true)

    @Test
    @Config(sdk = [30])
    fun `signup avec les deux puces sombre sans calque de flou`() =
        photographSignup("signup-puces-sombre-api30", darkTheme = true, withChips = true)

    private companion object {
        const val PIXEL_COPY_PROPERTY = "robolectric.pixelCopyRenderMode"
        const val HARDWARE = "hardware"
        const val SOFTWARE = "software"
        const val MODE_PROPERTY = "meeshy.auth.photos"
        const val DIRECTORY_PROPERTY = "meeshy.auth.photosDir"
        const val SETTLE_MS = 3_000L
        const val PHONE = "0612345678"
        const val EMAIL = "ada@meeshy.me"
    }
}
