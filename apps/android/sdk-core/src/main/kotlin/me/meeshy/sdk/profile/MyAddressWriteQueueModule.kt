package me.meeshy.sdk.profile

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.friend.OutboxFlushScheduler
import me.meeshy.sdk.model.outbox.OutboxSentinelTargets
import me.meeshy.sdk.outbox.OutboxEnqueueResult
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxMutation
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.net.routes.ApiRoutesUsers
import me.meeshy.sdk.outbox.SettingsActionPayload
import javax.inject.Inject
import javax.inject.Singleton

/**
 * La file hors ligne de « Mes adresses » : chaque écriture devient une ligne `SETTINGS_ACTION` (méthode, adresse relative,
 * corps), rejouée dans l'ordre d'arrivée. Deux écritures du même couple (méthode, adresse) fusionnent leurs corps champ par
 * champ — deux modifications d'une même adresse n'en font qu'une — ; les créations portent en plus leur identifiant
 * provisoire dans la clé : deux adresses ajoutées hors ligne ne s'écrasent pas.
 */
@Singleton
class OutboxMyAddressWriteQueue @Inject constructor(
    private val outbox: OutboxRepository,
    private val scheduler: OutboxFlushScheduler,
    private val json: Json,
    private val replay: MyAddressReplay,
) : MyAddressWriteQueue {

    override suspend fun enqueue(method: String, endpoint: String, body: JsonObject, key: String) {
        val target = OutboxSentinelTargets.settingsAction(method, endpoint) + if (key.isBlank()) "" else ":$key"
        val payload = json.encodeToString(SettingsActionPayload.serializer(), SettingsActionPayload(method, endpoint, body))
        val result = outbox.tryEnqueue(
            OutboxMutation(kind = OutboxKind.SETTINGS_ACTION, lane = OutboxLanes.SETTINGS, targetId = target, payload = payload),
        )
        check(result !is OutboxEnqueueResult.QueueFull) { "La file hors ligne est pleine" }
        scheduler.schedule()
    }

    override fun settled(): Flow<Unit> = MyAddressWriteDrain.settled(outbox.observePendingTargets(OutboxKind.SETTINGS_ACTION))

    override fun refused(): Flow<MyAddressRefusal> = replay.refused
}

/**
 * Le moment où l'outbox a rendu ses écritures d'adresses : tant qu'une ligne `SETTINGS_ACTION` vise `/users/me/addresses`, la
 * liste affichée porte des gestes que le serveur n'a pas encore vus (identifiants `pending_…`, suppressions, ordre) ; dès que
 * la dernière sort de la file — livrée ou abandonnée —, la liste du serveur fait foi et l'écran la relit.
 */
object MyAddressWriteDrain {
    private val prefixes: List<String> = listOf("POST", "PATCH", "PUT", "DELETE")
        .map { OutboxSentinelTargets.settingsAction(it, ApiRoutesUsers.ME_ADDRESSES) }

    fun isAddressWrite(target: String): Boolean = prefixes.any(target::startsWith)

    /** Un signal par passage de « la file doit des écritures d'adresses » à « elle n'en doit plus ». */
    fun settled(pending: Flow<Set<String>>): Flow<Unit> = flow {
        var owed = false
        pending.collect { targets ->
            val owes = targets.any(::isAddressWrite)
            if (owed && !owes) emit(Unit)
            owed = owes
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class MyAddressWriteQueueModule {
    @Binds
    abstract fun bindQueue(queue: OutboxMyAddressWriteQueue): MyAddressWriteQueue
}
