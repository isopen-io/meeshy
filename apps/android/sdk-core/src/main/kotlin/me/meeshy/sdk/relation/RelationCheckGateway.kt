package me.meeshy.sdk.relation

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import me.meeshy.sdk.model.relation.RelationCheckAnswer
import me.meeshy.sdk.model.relation.RelationCheckAnswerBody
import me.meeshy.sdk.model.relation.RelationCheckAnswerOutcome
import me.meeshy.sdk.model.relation.RelationCheckAskBody
import me.meeshy.sdk.model.relation.RelationCheckAskOutcome
import me.meeshy.sdk.model.relation.RelationCheckKind
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.RelationsApi
import me.meeshy.sdk.net.apiCall

/**
 * « Tu vas bien ? » / « Dispo pour un appel ? » (#25268, #25270), iso `RelationCheckServiceProviding` : la passerelle juge
 * la paire, le délai de 10 minutes et l'unicité de la réponse ; ce port ne rejuge rien et rend ce qu'elle a dit.
 */
interface RelationCheckGateway {
    suspend fun ask(userId: String, kind: RelationCheckKind): RelationCheckAskOutcome

    suspend fun answer(askId: String, answer: RelationCheckAnswer): RelationCheckAnswerOutcome

    companion object {
        /** Rien ne part : pour les aperçus et les témoins qui ne parlent pas à la passerelle. */
        val NONE: RelationCheckGateway = object : RelationCheckGateway {
            override suspend fun ask(userId: String, kind: RelationCheckKind): RelationCheckAskOutcome =
                RelationCheckAskOutcome.FAILED

            override suspend fun answer(askId: String, answer: RelationCheckAnswer): RelationCheckAnswerOutcome =
                RelationCheckAnswerOutcome.FAILED
        }
    }
}

/** `POST /relations/:userId/check/ask` et `POST /relations/checks/:askId/answer`. */
class RelationsRelationCheckGateway @Inject constructor(
    private val api: RelationsApi,
) : RelationCheckGateway {
    override suspend fun ask(userId: String, kind: RelationCheckKind): RelationCheckAskOutcome =
        when (val served = apiCall { api.askCheck(userId, RelationCheckAskBody.of(kind)) }) {
            is NetworkResult.Success -> RelationCheckAskOutcome.ASKED
            is NetworkResult.Failure -> RelationCheckAskOutcome.ofRefusal(served.error.code, served.error.httpStatus)
        }

    override suspend fun answer(askId: String, answer: RelationCheckAnswer): RelationCheckAnswerOutcome =
        when (val served = apiCall { api.answerCheck(askId, RelationCheckAnswerBody.of(answer)) }) {
            is NetworkResult.Success -> RelationCheckAnswerOutcome.ANSWERED
            is NetworkResult.Failure -> RelationCheckAnswerOutcome.ofRefusal(served.error.code, served.error.httpStatus)
        }
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class RelationCheckGatewayModule {
    @Binds
    abstract fun bindRelationCheckGateway(gateway: RelationsRelationCheckGateway): RelationCheckGateway
}
