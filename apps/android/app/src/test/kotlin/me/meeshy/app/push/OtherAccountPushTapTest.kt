package me.meeshy.app.push

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.auth.AccountResume
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.push.PendingAccountTap
import me.meeshy.sdk.model.push.PushAccountRoute
import org.junit.Test

/**
 * #21303 (jumelle Android de #21300) : toucher la bannière d'un autre compte enregistré passe sur CE compte par le même
 * chemin que « Changer de compte » (`AccountSessions.resume`, relance ADR-034), puis ouvre sa destination — jamais sa
 * conversation dans la session d'un autre.
 */
class OtherAccountPushTapTest {

    private val tap = mapOf("type" to "new_message", "conversationId" to "conv-b", "recipientUserId" to "b", "notificationId" to "n1")

    private class RecordingSwitch(var outcome: AccountResume = AccountResume.RESUMED, private val log: MutableList<String>) : AccountSwitchPort {
        override suspend fun resume(account: SavedAccount): AccountResume = outcome.also { log += "resume:${account.id}" }
        override suspend fun leaveForSignIn(account: SavedAccount) {
            log += "signin:${account.id}"
        }
    }

    private class Fixture(active: String? = "a", kept: Set<String> = setOf("b"), outcome: AccountResume = AccountResume.RESUMED) {
        val log = mutableListOf<String>()
        var activeUserId: String? = active
        var now = 10_000L
        val pending = InMemoryPendingAccountTapStore(onSave = { log += "save:${it.kind}" })
        val switch = RecordingSwitch(outcome, log)
        val tap = OtherAccountPushTap(
            savedAccounts = InMemorySavedAccountsStore(
                listOf(
                    SavedAccount(id = "a", username = "ada", displayName = "Ada", avatarUrl = null, lastActiveAtMillis = 1L),
                    SavedAccount(id = "b", username = "bob", displayName = "Bob", avatarUrl = null, lastActiveAtMillis = 2L),
                ),
            ),
            activeUserId = { activeUserId },
            keepsSession = { it.id in kept },
            switcher = switch,
            pending = pending,
            relaunch = { log += "relaunch" },
            nowMillis = { now },
        )
    }

    @Test
    fun `les quatre cas du toucher sont routes vers le bon compte`() {
        val fixture = Fixture()

        assertThat(fixture.tap.route("a")).isEqualTo(PushAccountRoute.Active)
        assertThat(fixture.tap.route(null)).isEqualTo(PushAccountRoute.Active)
        assertThat(fixture.tap.route("b")).isEqualTo(PushAccountRoute.Kept("b"))
        assertThat(Fixture(kept = emptySet()).tap.route("b")).isEqualTo(PushAccountRoute.SignedOut("b"))
        assertThat(fixture.tap.route("x")).isEqualTo(PushAccountRoute.Unknown)
    }

    @Test
    fun `un compte garde est repris, la destination n'est retenue qu'APRES la bascule reussie, puis l'app se relance`() = runTest {
        val fixture = Fixture()

        fixture.tap.open(PushAccountRoute.Kept("b"), tap)

        assertThat(fixture.log).containsExactly("resume:b", "save:OPEN_AFTER_SWITCH", "relaunch").inOrder()
    }

    @Test
    fun `la conversation visee survit a la relance et s'ouvre sous le compte repris`() = runTest {
        val fixture = Fixture()
        fixture.tap.open(PushAccountRoute.Kept("b"), tap)

        fixture.activeUserId = "b"
        fixture.now += 3_000L

        assertThat(fixture.tap.adoptPending()).isEqualTo(PendingTapAdoption.Open(tap))
        assertThat(fixture.tap.adoptPending()).isEqualTo(PendingTapAdoption.None)
    }

    @Test
    fun `une bascule ratee n'ouvre rien et relance sur le compte rendu`() = runTest {
        val fixture = Fixture(outcome = AccountResume.RETURNED)

        fixture.tap.open(PushAccountRoute.Kept("b"), tap)

        assertThat(fixture.log).containsExactly("resume:b", "relaunch").inOrder()
        assertThat(fixture.tap.adoptPending()).isEqualTo(PendingTapAdoption.None)
    }

    @Test
    fun `une reprise sans effet n'ouvre rien et ne relance pas`() = runTest {
        val fixture = Fixture(outcome = AccountResume.UNCHANGED)

        fixture.tap.open(PushAccountRoute.Kept("b"), tap)

        assertThat(fixture.log).containsExactly("resume:b")
        assertThat(fixture.tap.adoptPending()).isEqualTo(PendingTapAdoption.None)
    }

    @Test
    fun `une destination retenue ne s'ouvre jamais sous un autre compte que celui qu'elle nomme`() = runTest {
        val fixture = Fixture()
        fixture.tap.open(PushAccountRoute.Kept("b"), tap)

        fixture.activeUserId = "a"

        assertThat(fixture.tap.adoptPending()).isEqualTo(PendingTapAdoption.None)
    }

    @Test
    fun `un compte sans session ouvre sa connexion pre-remplie, qui survit a la relance`() = runTest {
        val fixture = Fixture(kept = emptySet())

        fixture.tap.open(PushAccountRoute.SignedOut("b"), tap)

        assertThat(fixture.log).containsExactly("save:SIGN_IN", "signin:b", "relaunch").inOrder()
        fixture.activeUserId = null
        assertThat(fixture.tap.adoptPending()).isEqualTo(PendingTapAdoption.SignIn("b"))
    }

    @Test
    fun `un compte inconnu ou le compte actif ne declenchent aucune bascule`() = runTest {
        val fixture = Fixture()

        fixture.tap.open(PushAccountRoute.Unknown, tap)
        fixture.tap.open(PushAccountRoute.Active, tap)

        assertThat(fixture.log).isEmpty()
    }

    @Test
    fun `une attente perimee ne s'ouvre plus`() = runTest {
        val fixture = Fixture()
        fixture.tap.open(PushAccountRoute.Kept("b"), tap)

        fixture.activeUserId = "b"
        fixture.now += PendingAccountTap.TTL_MILLIS + 1

        assertThat(fixture.tap.adoptPending()).isEqualTo(PendingTapAdoption.None)
    }
}
