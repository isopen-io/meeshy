package me.meeshy.sdk.conversation

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.model.BannedParticipant
import me.meeshy.sdk.model.BannedParticipants
import me.meeshy.sdk.model.ParticipantUnbanOutcome
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.ConversationChatRestApi
import me.meeshy.sdk.net.apiCall

/**
 * Les bannis d'une conversation et la levée d'un bannissement (#23697), port de
 * `ConversationService.listBannedParticipants` / `unbanParticipant` (MeeshySDK). Aucun cache : la liste n'est lue que
 * par un modérateur qui ouvre la feuille des membres, et un bannissement levé ailleurs doit en sortir à la relecture.
 */
interface BannedParticipantsReading {
    suspend fun list(conversationId: String): NetworkResult<List<BannedParticipant>>

    /** [key] : la ligne de participant (`BannedParticipant.liftKey`), seule identité d'un visiteur venu par un lien. */
    suspend fun lift(conversationId: String, key: String): NetworkResult<ParticipantUnbanOutcome>
}

@Singleton
class BannedParticipantsRepository @Inject constructor(
    private val api: ConversationChatRestApi,
) : BannedParticipantsReading {

    override suspend fun list(conversationId: String): NetworkResult<List<BannedParticipant>> =
        when (val result = apiCall { api.bannedParticipants(conversationId) }) {
            is NetworkResult.Success -> NetworkResult.Success(BannedParticipants.decode(result.data))
            is NetworkResult.Failure -> result
        }

    override suspend fun lift(conversationId: String, key: String): NetworkResult<ParticipantUnbanOutcome> =
        when (val result = apiCall { api.unban(conversationId, key) }) {
            is NetworkResult.Success -> NetworkResult.Success(ParticipantUnbanOutcome.decode(result.data))
            is NetworkResult.Failure -> result
        }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface BannedParticipantsModule {
    @Binds
    fun reading(repository: BannedParticipantsRepository): BannedParticipantsReading
}
