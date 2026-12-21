package me.meeshy.sdk.relation

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.relation.RelationCheckAnswer
import me.meeshy.sdk.model.relation.RelationCheckAnswerAck
import me.meeshy.sdk.model.relation.RelationCheckAnswerBody
import me.meeshy.sdk.model.relation.RelationCheckAnswerOutcome
import me.meeshy.sdk.model.relation.RelationCheckAskAck
import me.meeshy.sdk.model.relation.RelationCheckAskBody
import me.meeshy.sdk.model.relation.RelationCheckAskOutcome
import me.meeshy.sdk.model.relation.RelationCheckKind
import me.meeshy.sdk.net.api.RelationsApi
import org.junit.Test

/** « Tu vas bien ? » / « Dispo pour un appel ? » : ce que la passerelle dit, rendu tel quel, sans rien rejuger. */
class RelationCheckGatewayTest {

    private val userId = "64b7f0c2a1b2c3d4e5f60718"
    private val askId = "0123456789abcdef0123456789abcdef"

    @Test
    fun `une demande acceptee est envoyee avec son type`() = runTest {
        val api = mockk<RelationsApi>()
        coEvery { api.askCheck(userId, RelationCheckAskBody("wellbeing")) } returns
            ApiResponse(success = true, data = RelationCheckAskAck(askId = askId, kind = "wellbeing"))

        assertThat(RelationsRelationCheckGateway(api).ask(userId, RelationCheckKind.WELLBEING))
            .isEqualTo(RelationCheckAskOutcome.ASKED)
        coVerify(exactly = 1) { api.askCheck(userId, RelationCheckAskBody("wellbeing")) }
    }

    @Test
    fun `deja demande dans les dix minutes est lu, pas un echec`() = runTest {
        val api = mockk<RelationsApi>()
        coEvery { api.askCheck(userId, any()) } returns
            ApiResponse(success = false, error = "Déjà demandé", code = "RELATION_CHECK_TOO_SOON")

        val outcome = RelationsRelationCheckGateway(api).ask(userId, RelationCheckKind.CALL)

        assertThat(outcome).isEqualTo(RelationCheckAskOutcome.TOO_SOON)
        assertThat(outcome.isSent).isTrue()
    }

    @Test
    fun `un refus de la loi de la paire est lu comme tel`() = runTest {
        val api = mockk<RelationsApi>()
        coEvery { api.askCheck(userId, any()) } returns
            ApiResponse(success = false, error = "Interdit", code = "RELATION_CHECK_FORBIDDEN")

        assertThat(RelationsRelationCheckGateway(api).ask(userId, RelationCheckKind.WELLBEING))
            .isEqualTo(RelationCheckAskOutcome.FORBIDDEN)
    }

    @Test
    fun `sans reseau la demande dit hors ligne`() = runTest {
        val api = mockk<RelationsApi>()
        coEvery { api.askCheck(userId, any()) } throws IOException("offline")

        assertThat(RelationsRelationCheckGateway(api).ask(userId, RelationCheckKind.WELLBEING))
            .isEqualTo(RelationCheckAskOutcome.OFFLINE)
    }

    @Test
    fun `une reponse part avec sa valeur de fil`() = runTest {
        val api = mockk<RelationsApi>()
        coEvery { api.answerCheck(askId, RelationCheckAnswerBody("not-now")) } returns
            ApiResponse(success = true, data = RelationCheckAnswerAck(kind = "call", answer = "not-now"))

        assertThat(RelationsRelationCheckGateway(api).answer(askId, RelationCheckAnswer.NOT_NOW))
            .isEqualTo(RelationCheckAnswerOutcome.ANSWERED)
        coVerify(exactly = 1) { api.answerCheck(askId, RelationCheckAnswerBody("not-now")) }
    }

    @Test
    fun `une demande expiree ou deja repondue retire la banniere`() = runTest {
        val api = mockk<RelationsApi>()
        coEvery { api.answerCheck(askId, any()) } returns
            ApiResponse(success = false, error = "Gone", code = "RELATION_CHECK_GONE")

        val outcome = RelationsRelationCheckGateway(api).answer(askId, RelationCheckAnswer.FINE)

        assertThat(outcome).isEqualTo(RelationCheckAnswerOutcome.GONE)
        assertThat(outcome.retiresBanner).isTrue()
    }

    @Test
    fun `le port inerte ne pretend jamais avoir envoye`() = runTest {
        assertThat(RelationCheckGateway.NONE.ask(userId, RelationCheckKind.WELLBEING).isSent).isFalse()
        assertThat(RelationCheckGateway.NONE.answer(askId, RelationCheckAnswer.FINE).retiresBanner).isFalse()
    }
}
