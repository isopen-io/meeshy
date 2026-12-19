package me.meeshy.sdk.identity

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.entity.ConversationEntity
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationMergeRules
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.model.identity.UserIdentityUpdatedEvent
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.socket.RealtimeBinding
import timber.log.Timber

/**
 * **UNE IDENTITÉ QUI CHANGE ATTEINT LES LIGNES DÉJÀ EN CACHE** (#23312, miroir d'`InterlocutorIdentityRelay` iOS et du
 * lecteur web `people/identity-updated.ts`).
 *
 * Le delta de liste se règle sur `Conversation.updatedAt` : une conversation dont SEULE l'identité d'un participant
 * change n'y est jamais resservie, et la ligne garde l'ancienne pour toujours. `user:identity-updated` porte la
 * nouvelle VERSION ; le client ne relit que si la sienne diffère, par lot, sur `GET /users/identities`.
 *
 * **Le CONTOUR est ce que ce lot ramène, et rien d'autre ne le porte** : `PUT /me/profile-decor` n'annonce que cet
 * événement, et le delta de `user:updated` ne porte que nom et photo (`UserRepaintBinding`). Le nom et l'avatar
 * suivent, l'identité servie étant complète.
 *
 * **La voie du RETOUR EN LIGNE n'a rien à programmer ici, et c'est structurel** : sous `identity-ref` (#23275, actif
 * par défaut), CHAQUE balayage de la liste — complet comme delta — passe par `ConversationCacheSource.identifiedSweep`,
 * donc confronte la version servie de chaque personne réduite à celle du cache et relit ce qui diffère. La relecture
 * bornée que le moteur iOS doit cadencer est ici payée par la lecture. Annonce coupée
 * ([IdentityRefAnnouncement]) : le prochain balayage complet sert la liste entière.
 */
@Singleton
class InterlocutorIdentityBinding internal constructor(
    private val socket: MessageSocketManager,
    private val store: KnownPeopleStore,
    private val resolver: IdentityRefResolver,
    private val repaint: InterlocutorIdentityRepaint,
) : RealtimeBinding {
    @Inject
    constructor(
        socket: MessageSocketManager,
        store: KnownPeopleStore,
        resolver: IdentityRefResolver,
        database: MeeshyDatabase,
    ) : this(socket, store, resolver, InterlocutorIdentityRepaint(database))

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null

    override fun attach() {
        job?.cancel()
        job = scope.launch {
            socket.userIdentityUpdated.collect { event ->
                try {
                    apply(event)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    Timber.w(failure, "user:identity-updated: repeinture du cache en échec")
                }
            }
        }
    }

    override fun detach() {
        job?.cancel()
        job = null
    }

    /** Les conversations repeintes ; vide dès que rien n'est à faire (version déjà connue, relecture refusée). */
    internal suspend fun apply(event: UserIdentityUpdatedEvent): Set<String> {
        val ref = event.ref ?: return emptySet()
        store.awaitRestored()
        if (store.idsNeedingIdentity(listOf(ref)).isEmpty()) return emptySet()
        if (!resolver.resolveAll(listOf(ref))) return emptySet()
        val person = store.person(ref.id) ?: return emptySet()
        if (person.identityVersion != ref.identityVersion) return emptySet()
        return repaint.repaint(person)
    }
}

/**
 * Repeint, dans le cache Room, les lignes de conversation qui désignent [KnownPerson]. Les charges ne sont décodées que
 * pour les lignes qui CONTIENNENT l'identifiant (pré-filtre SQL), et seules celles qui CHANGENT sont réécrites —
 * mêmes règles que `SenderRepaint`, dont c'est la jumelle pour l'autre événement d'identité.
 */
internal class InterlocutorIdentityRepaint(private val database: MeeshyDatabase) {

    suspend fun repaint(person: KnownPerson): Set<String> {
        val dao = database.conversationDao()
        val rewritten = dao.payloadsContaining(escapeLikeLiteral(person.id)).mapNotNull { row -> repainted(row, person) }
        if (rewritten.isEmpty()) return emptySet()
        dao.upsertAll(rewritten)
        return rewritten.map { it.id }.toSet()
    }

    private fun repainted(row: ConversationEntity, person: KnownPerson): ConversationEntity? {
        val conversation = runCatching { MeeshyApi.json.decodeFromString<ApiConversation>(row.payload) }.getOrNull()
            ?: return null
        val next = ConversationMergeRules.identityUpdated(conversation, person) ?: return null
        return row.copy(payload = MeeshyApi.json.encodeToString(ApiConversation.serializer(), next))
    }

    private fun escapeLikeLiteral(text: String): String =
        text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
}

@Module
@InstallIn(SingletonComponent::class)
internal interface InterlocutorIdentityModule {
    @Binds
    @IntoSet
    fun bindRealtime(binding: InterlocutorIdentityBinding): RealtimeBinding
}
