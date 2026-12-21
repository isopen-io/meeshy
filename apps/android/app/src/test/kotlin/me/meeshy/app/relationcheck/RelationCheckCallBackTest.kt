package me.meeshy.app.relationcheck

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.app.navigation.CallRoute
import me.meeshy.app.navigation.Routes
import me.meeshy.sdk.conversation.DirectOpenResult
import me.meeshy.sdk.model.relation.RelationCheckAnswer
import me.meeshy.sdk.model.relation.RelationCheckAnswerOutcome
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * « Appeler » sous « Dispo pour un appel ? » (#25270), iso `callBack` (iOS, #25269) : l'app s'ouvre, l'appel part vers le
 * demandeur, et la réponse « Oui, dispo » lui revient. Un intent qui ne prouve pas venir de Meeshy, ou rejoué depuis les
 * récents, n'appelle personne.
 */
@RunWith(RobolectricTestRunner::class)
class RelationCheckCallBackTest {
    private val askId = "0123456789abcdef0123456789abcdef"
    private val asker = "64b7f0c2a1b2c3d4e5f60718"

    private fun admit(
        action: String? = RelationCheckCallBackIntent.ACTION,
        askId: String? = this.askId,
        userId: String? = asker,
        name: String? = "Awa",
        replayed: Boolean = false,
        proven: Boolean = true,
    ) = RelationCheckCallBackRequest.admit(action, askId, userId, name, replayed, proven)

    @Test
    fun `un rappel prouve, frais et complet est admis`() {
        assertThat(admit()).isEqualTo(RelationCheckCallBackRequest(askId, asker, "Awa"))
    }

    @Test
    fun `sans preuve, rejoue des recents, ou sous une autre action, rien n est admis`() {
        assertThat(admit(proven = false)).isNull()
        assertThat(admit(replayed = true)).isNull()
        assertThat(admit(action = "android.intent.action.MAIN")).isNull()
    }

    @Test
    fun `une demande ou un demandeur illisible n est pas admis, un nom absent l est`() {
        assertThat(admit(askId = "nope")).isNull()
        assertThat(admit(userId = null)).isNull()
        assertThat(admit(userId = " ")).isNull()
        assertThat(admit(name = null)?.name).isNull()
    }

    @Test
    fun `Appeler repond Oui dispo et ouvre l appel vers le demandeur`() = runTest {
        val answered = mutableListOf<Pair<String, RelationCheckAnswer>>()
        val launch = RelationCheckCallBackRoute(
            answer = { id, answer -> answered += id to answer; RelationCheckAnswerOutcome.ANSWERED },
            openDirect = { DirectOpenResult.Opened("c-awa", created = false) },
        )

        val route = launch.route(RelationCheckCallBackRequest(askId, asker, "Awa"), fallbackName = "Quelqu'un")

        assertThat(answered).containsExactly(askId to RelationCheckAnswer.AVAILABLE)
        assertThat(route).isEqualTo(CallRoute.path("c-awa", "Awa", isVideo = false))
    }

    @Test
    fun `un direct qui ne s ouvre pas mene au profil du demandeur, la reponse partie quand meme`() = runTest {
        var answers = 0
        val queued = RelationCheckCallBackRoute(
            answer = { _, _ -> answers++; RelationCheckAnswerOutcome.OFFLINE },
            openDirect = { DirectOpenResult.Queued },
        )
        val broken = RelationCheckCallBackRoute(
            answer = { _, _ -> answers++; RelationCheckAnswerOutcome.ANSWERED },
            openDirect = { error("réseau") },
        )

        assertThat(queued.route(RelationCheckCallBackRequest(askId, asker, null), "Quelqu'un")).isEqualTo(Routes.profile(asker))
        assertThat(broken.route(RelationCheckCallBackRequest(askId, asker, null), "Quelqu'un")).isEqualTo(Routes.profile(asker))
        assertThat(answers).isEqualTo(2)
    }

    @Test
    fun `sans nom servi, l appel se presente sous le nom de repli`() = runTest {
        val launch = RelationCheckCallBackRoute(
            answer = { _, _ -> RelationCheckAnswerOutcome.ANSWERED },
            openDirect = { DirectOpenResult.Opened("c-awa", created = true) },
        )

        assertThat(launch.route(RelationCheckCallBackRequest(askId, asker, null), "Quelqu'un"))
            .isEqualTo(CallRoute.path("c-awa", "Quelqu'un", isVideo = false))
    }
}
