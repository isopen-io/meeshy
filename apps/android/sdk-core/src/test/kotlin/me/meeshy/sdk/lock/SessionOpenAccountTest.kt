package me.meeshy.sdk.lock

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.session.SessionRepository
import org.junit.Test

/** #20761 : le compte ouvert se lit là où la session le pose, pas dans un profil qui peut manquer hors ligne. */
class SessionOpenAccountTest {

    private val tokens = InMemoryTokenStore(jwt = "jwt", userId = "ada")
    private val session = SessionRepository(mockk<AuthApi>(), tokens)
    private val account = SessionOpenAccount({ session }, { tokens })

    @Test
    fun `relancee hors ligne, l'app sait quel compte est ouvert avant son profil`() = runTest {
        assertThat(session.currentUserId).isNull()
        assertThat(account.id).isEqualTo("ada")
        account.ids.test { assertThat(awaitItem()).isEqualTo("ada") }
    }

    @Test
    fun `le compte suit la session, et personne n'est ouvert une fois sorti`() = runTest {
        account.ids.test {
            assertThat(awaitItem()).isEqualTo("ada")
            session.adopt(MeeshyUser(id = "ada", username = "ada"))
            session.adopt(MeeshyUser(id = "bob", username = "bob"))
            assertThat(awaitItem()).isEqualTo("bob")
            tokens.clear()
            session.clear()
            assertThat(awaitItem()).isNull()
        }
        assertThat(account.id).isNull()
    }

    @Test
    fun `un pointeur vide n'est pas un compte`() {
        tokens.userId = " "

        assertThat(account.id).isNull()
    }

    @Test
    fun `un invite n'a pas de compte, meme si un ancien reste ecrit`() = runTest {
        session.adopt(MeeshyUser(id = "guest", username = "guest", isAnonymous = true))
        assertThat(account.id).isNull()

        session.clear()
        tokens.jwt = null
        tokens.sessionToken = "guest-session"
        tokens.userId = "ada"
        assertThat(account.id).isNull()
    }
}
