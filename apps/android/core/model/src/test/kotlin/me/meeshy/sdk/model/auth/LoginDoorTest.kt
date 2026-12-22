package me.meeshy.sdk.model.auth

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class LoginDoorTest {

    @Test
    fun resolve_withAPassword_opensThePasswordDoorWhateverTheIdentifier() {
        assertThat(LoginDoor.resolve("ada", "secret")).isEqualTo(LoginDoor.Password)
        assertThat(LoginDoor.resolve("ada@meeshy.me", "secret")).isEqualTo(LoginDoor.Password)
        assertThat(LoginDoor.resolve("+33612345678", "secret")).isEqualTo(LoginDoor.Password)
    }

    @Test
    fun resolve_withAPasswordMadeOfSpaces_stillOpensThePasswordDoor() {
        assertThat(LoginDoor.resolve("ada@meeshy.me", "      ")).isEqualTo(LoginDoor.Password)
    }

    @Test
    fun resolve_withoutPasswordAndAnEmail_opensTheEmailCodeDoorOnTheTrimmedAddress() {
        assertThat(LoginDoor.resolve("  ada@meeshy.me ", "")).isEqualTo(LoginDoor.EmailCode("ada@meeshy.me"))
    }

    @Test
    fun resolve_withoutPasswordAndAUsername_needsAPasswordOrAnEmail() {
        assertThat(LoginDoor.resolve("ada", "")).isEqualTo(LoginDoor.NeedsPasswordOrEmail)
    }

    @Test
    fun resolve_withoutPasswordAndAPhoneNumber_needsAPasswordOrAnEmail() {
        assertThat(LoginDoor.resolve("+33612345678", "")).isEqualTo(LoginDoor.NeedsPasswordOrEmail)
    }

    @Test
    fun resolve_withoutPasswordAndAHalfTypedAddress_needsAPasswordOrAnEmail() {
        assertThat(LoginDoor.resolve("ada@", "")).isEqualTo(LoginDoor.NeedsPasswordOrEmail)
    }

    @Test
    fun resolve_readsAnAddressExactlyAsTheSignupFormDoes() {
        listOf("ada@meeshy.me", "ada@", "ada", "a@b", "a@b.c", " a@b.co ").forEach { typed ->
            val door = LoginDoor.resolve(typed, "")
            assertThat(door is LoginDoor.EmailCode).isEqualTo(SignupFieldValidation.isEmailValidLocally(typed.trim()))
        }
    }

    @Test
    fun resolve_withAStartedPassword_waitsForTheServerMinimumMinusTwo() {
        assertThat(LoginDoor.PASSWORD_UNLOCK_LENGTH).isEqualTo(SignupForm.PASSWORD_MIN_LENGTH - 2)
        listOf("ada", "ada@meeshy.me", "+33612345678").forEach { identifier ->
            assertThat(LoginDoor.resolve(identifier, "abc")).isEqualTo(LoginDoor.NeedsPasswordOrEmail)
            assertThat(LoginDoor.resolve(identifier, "abcd")).isEqualTo(LoginDoor.Password)
        }
    }

    @Test
    fun canContinue_withoutAPassword_onlyForAnEmail() {
        assertThat(LoginDoor.canContinue("ada@meeshy.me", "", isSubmitting = false)).isTrue()
        assertThat(LoginDoor.canContinue("ada", "", isSubmitting = false)).isFalse()
        assertThat(LoginDoor.canContinue("+33612345678", "", isSubmitting = false)).isFalse()
    }

    @Test
    fun canContinue_withAPassword_forEveryIdentifier() {
        listOf("ada", "ada@meeshy.me", "+33612345678").forEach { identifier ->
            assertThat(LoginDoor.canContinue(identifier, "abc", isSubmitting = false)).isFalse()
            assertThat(LoginDoor.canContinue(identifier, "abcd", isSubmitting = false)).isTrue()
        }
    }

    @Test
    fun canContinue_isFalseOnABlankIdentifierOrWhileSubmitting() {
        assertThat(LoginDoor.canContinue("", "secret", isSubmitting = false)).isFalse()
        assertThat(LoginDoor.canContinue("   ", "secret", isSubmitting = false)).isFalse()
        assertThat(LoginDoor.canContinue("ada", "secret", isSubmitting = true)).isFalse()
    }

    @Test
    fun offersForgotPassword_onlyAfterTheGatewayRefusedThePassword() {
        assertThat(LoginDoor.offersForgotPassword(CredentialRefusal.REJECTED)).isTrue()
        assertThat(LoginDoor.offersForgotPassword(CredentialRefusal.TOO_MANY_ATTEMPTS)).isTrue()
        assertThat(LoginDoor.offersForgotPassword(CredentialRefusal.OFFLINE)).isFalse()
        assertThat(LoginDoor.offersForgotPassword(CredentialRefusal.UNEXPECTED)).isFalse()
        assertThat(LoginDoor.offersForgotPassword(CredentialRefusal.INVALID_CODE)).isFalse()
        assertThat(LoginDoor.offersForgotPassword(CredentialRefusal.EXPIRED_CODE)).isFalse()
    }
}
