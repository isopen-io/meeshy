package me.meeshy.app.auth

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.awaitCancellation
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.auth.EmailCodeDispatch
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.InMemoryServerEnvironmentStore
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

private const val CONTINUE = "Sign me in"
private const val SEND_EMAIL_LINK = "Send a sign-in link by email"
private const val PASSWORD_FIELD_INDEX = 1

/** Le repère du spinner de AuthActionButton (sdk-ui, interne à son module). */
private const val AUTH_ACTION_SPINNER_TAG = "auth.action.spinner"
private const val SHOW_PASSWORD = "Show password"

/** L'écran de connexion : bouton, œil, spinner d'envoi et sélecteur d'environnement. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class LoginScreenTest {

    @get:Rule
    val compose = createComposeRule()

    private fun viewModel(
        repository: AuthRepository = mockk<AuthRepository>(relaxed = true).also {
            coEvery { it.restoreBackedUpSession() } returns null
        },
    ): AuthViewModel {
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

    private fun show(viewModel: AuthViewModel) {
        compose.setContent { MeeshyTheme { LoginScreen(viewModel = viewModel, onAuthenticated = {}) } }
        compose.waitForIdle()
    }

    @Test
    fun `the one button stays disabled for a username until the password is long enough`() {
        val viewModel = viewModel()
        show(viewModel)

        compose.onNodeWithContentDescription(CONTINUE).assertIsNotEnabled()

        viewModel.onUsernameChange("ada")
        compose.waitForIdle()
        compose.onNodeWithContentDescription(CONTINUE).assertIsNotEnabled()

        viewModel.onPasswordChange("abc")
        compose.waitForIdle()
        compose.onNodeWithContentDescription(CONTINUE).assertIsNotEnabled()

        viewModel.onPasswordChange("abcd")
        compose.waitForIdle()
        compose.onNodeWithContentDescription(CONTINUE).assertIsEnabled()
    }

    @Test
    fun `at rest the form offers neither the email sign-in link nor the forgotten password`() {
        show(viewModel())

        compose.onAllNodesWithText("Sign in with email").assertCountEquals(0)
        compose.onAllNodesWithTag(LOGIN_FORGOT_PASSWORD_TAG).assertCountEquals(0)
        compose.onNodeWithTag(LOGIN_IDENTIFIER_TAG).assertExists()
    }

    @Test
    fun `the forgotten password appears once the gateway has refused the password`() {
        val repository = mockk<AuthRepository>(relaxed = true)
        coEvery { repository.restoreBackedUpSession() } returns null
        coEvery { repository.loginOutcome(any(), any(), any()) } returns
            NetworkResult.Failure(ApiError(message = "Invalid credentials", httpStatus = 401))
        val viewModel = viewModel(repository)
        show(viewModel)
        viewModel.onUsernameChange("ada")
        viewModel.onPasswordChange("wrong")
        compose.waitForIdle()

        compose.onNodeWithContentDescription(CONTINUE).performClick()
        compose.waitForIdle()

        compose.onNodeWithTag(LOGIN_FORGOT_PASSWORD_TAG).assertExists()
    }

    @Test
    fun `the keyboard go key with a username and no password says what is missing and sends nothing`() {
        val repository = mockk<AuthRepository>(relaxed = true)
        coEvery { repository.restoreBackedUpSession() } returns null
        val viewModel = viewModel(repository)
        show(viewModel)
        viewModel.onUsernameChange("ada")
        compose.waitForIdle()

        compose.onAllNodes(hasSetTextAction())[PASSWORD_FIELD_INDEX].performImeAction()
        compose.waitForIdle()

        compose.onNodeWithText("Enter your password, or your email to get a code.").assertExists()
        coVerify(exactly = 0) { repository.loginOutcome(any(), any(), any()) }
        coVerify(exactly = 0) { repository.requestEmailCode(any()) }
    }

    @Test
    fun `an email alone names the link on the button, which sends the code and opens its waiting`() {
        val repository = mockk<AuthRepository>(relaxed = true)
        coEvery { repository.restoreBackedUpSession() } returns null
        coEvery { repository.requestEmailCode("ada@meeshy.me") } returns
            NetworkResult.Success(EmailCodeDispatch(expiresInSeconds = 600, pendingSessionToken = "pend"))
        val viewModel = viewModel(repository)
        var opened = 0
        compose.setContent {
            MeeshyTheme { LoginScreen(viewModel = viewModel, onAuthenticated = {}, onMagicLink = { opened += 1 }) }
        }
        viewModel.onUsernameChange("ada@meeshy.me")
        compose.waitForIdle()

        compose.onNodeWithContentDescription(SEND_EMAIL_LINK).performClick()
        compose.waitForIdle()

        assertThat(opened).isEqualTo(1)
        coVerify(exactly = 0) { repository.loginOutcome(any(), any(), any()) }
    }

    @Test
    fun `a spinner replaces the label while the credentials are being sent`() {
        val repository = mockk<AuthRepository>(relaxed = true)
        coEvery { repository.restoreBackedUpSession() } returns null
        coEvery { repository.loginOutcome(any(), any(), any()) } coAnswers { awaitCancellation() }
        val viewModel = viewModel(repository)
        show(viewModel)
        viewModel.onUsernameChange("ada")
        viewModel.onPasswordChange("secret")
        compose.waitForIdle()
        compose.onAllNodesWithTag(AUTH_ACTION_SPINNER_TAG, useUnmergedTree = true).assertCountEquals(0)

        compose.onNodeWithContentDescription(CONTINUE).performClick()
        compose.waitForIdle()

        compose.onNodeWithTag(AUTH_ACTION_SPINNER_TAG, useUnmergedTree = true).assertExists()
    }

    @Test
    fun `the eye button reveals then masks the password and announces its state`() {
        show(viewModel())

        compose.onNodeWithContentDescription(SHOW_PASSWORD).performClick()
        compose.waitForIdle()

        assertThat(compose.onAllNodesWithContentDescription(SHOW_PASSWORD).fetchSemanticsNodes()).isEmpty()
        compose.onNodeWithContentDescription("Hide password").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription(SHOW_PASSWORD).assertExists()
    }

    @Test
    fun `typing in the identifier field reaches the state`() {
        val viewModel = viewModel()
        show(viewModel)

        compose.onAllNodes(hasSetTextAction())[0].performTextInput("ada")

        assertThat(viewModel.state.value.username).isEqualTo("ada")
    }

    @Test
    fun `the sign-up link is one explicit label, with no question before it`() {
        var signUps = 0
        val viewModel = viewModel()
        compose.setContent {
            MeeshyTheme { LoginScreen(viewModel = viewModel, onAuthenticated = {}, onSignUp = { signUps++ }) }
        }
        compose.waitForIdle()

        compose.onAllNodesWithText("No account?").assertCountEquals(0)
        compose.onAllNodesWithText("Sign up").assertCountEquals(0)
        compose.onNodeWithText("I want to create an account!").assertExists()
        compose.onNodeWithTag(LOGIN_SIGNUP_TAG).performClick()
        compose.waitForIdle()

        assertThat(signUps).isEqualTo(1)
    }

    @Test
    fun `the logo sits left of the brand name, on one row`() {
        show(viewModel())

        val logo = compose.onNodeWithTag(LOGIN_BRAND_LOGO_TAG, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val name = compose.onNodeWithTag(LOGIN_BRAND_NAME_TAG, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

        assertThat(logo.right).isAtMost(name.left)
        assertThat(name.center.y).isWithin(logo.height / 2f).of(logo.center.y)
    }
}
