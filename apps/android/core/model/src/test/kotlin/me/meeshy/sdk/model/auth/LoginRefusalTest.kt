package me.meeshy.sdk.model.auth

import com.google.common.truth.Truth.assertThat
import java.time.ZoneId
import java.util.Locale
import org.junit.Test

/**
 * #25978, #25979 — décision porteur #25369 : garder l'aide. Miroir de `LoginRefusal` et de
 * `LoginRefusalText.retryInstant` (iOS) : un compte verrouillé dit quand réessayer, un compte sans
 * mot de passe n'est pas un mot de passe faux.
 */
class LoginRefusalTest {

    private val paris = ZoneId.of("Europe/Paris")

    /** 2026-12-22 10:00 à Paris. */
    private val now = 1_797_930_000_000L

    /** 2026-12-22 15:30 à Paris. */
    private val laterToday = 1_797_949_800_000L

    @Test
    fun `a 423 or USER_LOCKED is a lock, with its end when served`() {
        assertThat(LoginRefusal.classify("USER_LOCKED", 423, laterToday)).isEqualTo(LoginRefusal.Locked(laterToday))
        assertThat(LoginRefusal.classify(null, 423, null)).isEqualTo(LoginRefusal.Locked(null))
        assertThat(LoginRefusal.classify("user_locked", 400, null)).isEqualTo(LoginRefusal.Locked(null))
    }

    @Test
    fun `PASSWORD_NOT_SET is its own refusal, never a wrong password`() {
        assertThat(LoginRefusal.classify("PASSWORD_NOT_SET", 401, null)).isEqualTo(LoginRefusal.PasswordNotSet)
    }

    @Test
    fun `every other failure is not a login refusal`() {
        assertThat(LoginRefusal.classify("INVALID_CREDENTIALS", 401, null)).isNull()
        assertThat(LoginRefusal.classify(null, 401, null)).isNull()
        assertThat(LoginRefusal.classify("RATE_LIMIT_EXCEEDED", 429, null)).isNull()
        assertThat(LoginRefusal.classify("NETWORK", null, null)).isNull()
    }

    @Test
    fun `the retry instant is the time alone the same day`() {
        assertThat(LoginRefusal.retryInstant(laterToday, now, Locale.FRENCH, paris)).isEqualTo("15:30")
    }

    @Test
    fun `the retry instant carries the date on another day`() {
        val tomorrow = laterToday + 86_400_000L
        val text = LoginRefusal.retryInstant(tomorrow, now, Locale.FRENCH, paris)
        assertThat(text).contains("15:30")
        assertThat(text).contains("23")
    }

    @Test
    fun `a lock already over has no retry instant`() {
        assertThat(LoginRefusal.retryInstant(now - 60_000L, now, Locale.FRENCH, paris)).isNull()
        assertThat(LoginRefusal.retryInstant(null, now, Locale.FRENCH, paris)).isNull()
    }

    @Test
    fun `the time follows the interface language`() {
        assertThat(LoginRefusal.retryInstant(laterToday, now, Locale.US, paris)).contains("3:30")
    }
}
