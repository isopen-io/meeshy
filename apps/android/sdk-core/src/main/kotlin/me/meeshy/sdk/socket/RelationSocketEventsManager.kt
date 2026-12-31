package me.meeshy.sdk.socket

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.relation.BringStoppedEvent
import me.meeshy.sdk.model.relation.RelationLevelLoweredEvent
import me.meeshy.sdk.model.relation.RelationLevelRaisedEvent
import me.meeshy.sdk.model.relation.RelationRitualCompletedEvent
import me.meeshy.sdk.model.relation.RelationRitualProgressEvent
import me.meeshy.sdk.model.relation.RelationRitualStartedEvent
import me.meeshy.sdk.model.relation.RelationSettingsChangedEvent
import me.meeshy.sdk.model.relation.RelationSettingsChangedWire
import me.meeshy.sdk.model.relation.SharedLocation
import me.meeshy.sdk.model.relation.SharedLocationChangedWire
import me.meeshy.sdk.model.relation.SharedLocationEndedEvent
import me.meeshy.sdk.model.relation.TalkieChunk
import me.meeshy.sdk.model.relation.TalkieEnded
import me.meeshy.sdk.model.relation.TalkieEvent
import me.meeshy.sdk.model.relation.TalkieIncoming
import me.meeshy.sdk.model.socket.SocketEventNames
import org.json.JSONObject

/**
 * Les cinq événements du LIEN entre deux personnes (#13933, #13938), l'arrêt d'un Bring (#13936), le talkie reçu
 * (#16675) les positions qu'on me partage (#16985) et l'annonce que MON partage a changé (#18578) — miroir de `MessageSocketManager+Relations.swift`,
 * `MessageSocketManager+Talkie.swift` et de `SharedLocationEvents` du SDK iOS.
 *
 * Tous serveur → client, tous sur la room `user:<id>` (`packages/shared/types/socketio-events/relation-event-names.ts`).
 * Chaque charge nomme `userId` = l'AUTRE personne, du point de vue du destinataire. Une baisse, une sortie ou
 * un refus ne s'annoncent JAMAIS à l'autre (RG-07) : [levelLowered] ne vient que de MES autres appareils (#19366).
 *
 * Patron de [ConversationSocketEventsManager] : ses propres routes, installées sur le MÊME [SocketEventRouter] (même voie
 * série, ordre d'arrivée), attachées par `RealtimeSessionCoordinator` au titre de [RealtimeBinding].
 */
@Singleton
class RelationSocketEventsManager @Inject constructor(
    private val router: SocketEventRouter,
    private val json: Json,
) : RealtimeBinding {

    private val installed = AtomicBoolean(false)

    private val _levelRaised = SocketInboundRoute.subject<RelationLevelRaisedEvent>()
    private val _levelLowered = SocketInboundRoute.subject<RelationLevelLoweredEvent>()
    private val _ritualStarted = SocketInboundRoute.subject<RelationRitualStartedEvent>()
    private val _ritualProgress = SocketInboundRoute.subject<RelationRitualProgressEvent>()
    private val _ritualCompleted = SocketInboundRoute.subject<RelationRitualCompletedEvent>()
    private val _bringStopped = SocketInboundRoute.subject<BringStoppedEvent>()
    private val _talkie = SocketInboundRoute.subject<TalkieEvent>()
    private val _sharedLocationChanged = SocketInboundRoute.subject<SharedLocation>()
    private val _sharedLocationEnded = SocketInboundRoute.subject<SharedLocationEndedEvent>()
    private val _sharedLocationOwnChanged = SocketInboundRoute.subject<Unit>()
    private val _settingsChanged = SocketInboundRoute.subject<RelationSettingsChangedEvent>()

    /** `relation:level-raised` — le niveau effectif de la paire a monté (aux DEUX). */
    val levelRaised: SharedFlow<RelationLevelRaisedEvent> = _levelRaised.exposed()

    /** `relation:level-lowered` — un de MES appareils a baissé ou quitté un lien ; l'autre personne n'en sait rien. */
    val levelLowered: SharedFlow<RelationLevelLoweredEvent> = _levelLowered.exposed()

    private val revision = AtomicLong(0)

    /**
     * Avance AVANT que l'événement ne se publie, à chaque niveau ou réglage de lien changé en direct (famille inconnue
     * comprise) : une lecture gardée d'avant ne vaut plus, même pour l'écran qui relit en recevant ce même événement.
     */
    val linkRevision: Long get() = revision.get()

    /** `relation:ritual-started` — l'autre a ouvert (ou rejoint) le rituel du Sang. */
    val ritualStarted: SharedFlow<RelationRitualStartedEvent> = _ritualStarted.exposed()

    /** `relation:ritual-progress` — l'autre a tenu l'écran, confirmé, ou lâché. */
    val ritualProgress: SharedFlow<RelationRitualProgressEvent> = _ritualProgress.exposed()

    /** `relation:ritual-completed` — les deux ont confirmé : le lien vaut Sang. */
    val ritualCompleted: SharedFlow<RelationRitualCompletedEvent> = _ritualCompleted.exposed()

    /**
     * `bring:stopped` — un Bring a cessé (aux DEUX, #13936). L'expéditeur y lit la fin de « Ça sonne chez X » ; le
     * destinataire Android s'arrête par le push `bring_stopped`, qui atteint aussi une app tuée.
     */
    val bringStopped: SharedFlow<BringStoppedEvent> = _bringStopped.exposed()

    /**
     * Le talkie reçu (#16675), sur UN flux dans l'ordre du fil : `talkie:incoming` (une prise de parole commence, aucun
     * nom ne voyage), `talkie:chunk` (un fragment, à jouer dès son arrivée — le son voyage en binaire Socket.IO natif, que
     * la bibliothèque replace en `ByteArray` dans la charge) et `talkie:ended` (`sender` / `limit` laissent finir, `cut`
     * fait taire).
     */
    val talkie: SharedFlow<TalkieEvent> = _talkie.exposed()

    /**
     * `location:share-changed` (#16985) — la position d'une personne, déjà tronquée pour moi par la passerelle. Une charge
     * hors du contrat (coordonnée hors du globe, précision inconnue, instant illisible) n'atteint jamais ce flux.
     */
    val sharedLocationChanged: SharedFlow<SharedLocation> = _sharedLocationChanged.exposed()

    /** `location:share-ended` (#16985) — son partage ne m'est plus servi (arrêt, baisse sous Ami, blocage, retrait). */
    val sharedLocationEnded: SharedFlow<SharedLocationEndedEvent> = _sharedLocationEnded.exposed()

    /**
     * `location:share-own-changed` (#18389, #18578) — sans charge : MON partage a changé sur la passerelle, ici ou sur un
     * autre appareil du compte. Le centre de partage relit `GET /relations/locations/mine` et s'y recale.
     */
    val sharedLocationOwnChanged: SharedFlow<Unit> = _sharedLocationOwnChanged.exposed()

    /**
     * `relation:settings-changed` (#19397, #22123) — un autre de MES appareils a changé ce que j'accorde à une personne.
     * Aucune valeur ne voyage : la fiche ouverte relit la route de la famille. Une famille inconnue n'atteint pas ce flux.
     */
    val settingsChanged: SharedFlow<RelationSettingsChangedEvent> = _settingsChanged.exposed()

    override fun attach() {
        if (installed.compareAndSet(false, true)) router.install(routes())
    }

    override fun detach() {
        installed.set(false)
    }

    internal fun routes(): List<SocketInboundRoute> = listOf(
        movingLink(SocketEventNames.RELATION_LEVEL_RAISED, RelationLevelRaisedEvent.serializer(), _levelRaised),
        movingLink(SocketEventNames.RELATION_LEVEL_LOWERED, RelationLevelLoweredEvent.serializer(), _levelLowered),
        SocketInboundRoute.decoding(SocketEventNames.RELATION_RITUAL_STARTED, json, _ritualStarted),
        SocketInboundRoute.decoding(SocketEventNames.RELATION_RITUAL_PROGRESS, json, _ritualProgress),
        movingLink(SocketEventNames.RELATION_RITUAL_COMPLETED, RelationRitualCompletedEvent.serializer(), _ritualCompleted),
        SocketInboundRoute.decoding(SocketEventNames.RELATION_SETTINGS_CHANGED, json, RelationSettingsChangedWire.serializer()) { wire ->
            revision.incrementAndGet()
            wire.served()?.let { SocketInboundRoute.run { _settingsChanged.emitOrLog(SocketEventNames.RELATION_SETTINGS_CHANGED, it) } }
        },
        SocketInboundRoute.decoding(SocketEventNames.BRING_STOPPED, json, _bringStopped),
        SocketInboundRoute.decoding(SocketEventNames.TALKIE_INCOMING, json, TalkieIncoming.serializer()) {
            publishTalkie(SocketEventNames.TALKIE_INCOMING, TalkieEvent.Opened(it))
        },
        SocketInboundRoute.raw(SocketEventNames.TALKIE_CHUNK) { raw ->
            raw.talkieChunk()?.let { publishTalkie(SocketEventNames.TALKIE_CHUNK, TalkieEvent.Spoken(it)) }
        },
        SocketInboundRoute.decoding(SocketEventNames.TALKIE_ENDED, json, TalkieEnded.serializer()) {
            publishTalkie(SocketEventNames.TALKIE_ENDED, TalkieEvent.Closed(it))
        },
        SocketInboundRoute.decoding(SocketEventNames.LOCATION_SHARE_CHANGED, json, SharedLocationChangedWire.serializer()) { wire ->
            wire.served()?.let { SocketInboundRoute.run { _sharedLocationChanged.emitOrLog(SocketEventNames.LOCATION_SHARE_CHANGED, it) } }
        },
        SocketInboundRoute.decoding(SocketEventNames.LOCATION_SHARE_ENDED, json, _sharedLocationEnded),
        SocketInboundRoute.raw(SocketEventNames.LOCATION_SHARE_OWN_CHANGED) {
            SocketInboundRoute.run { _sharedLocationOwnChanged.emitOrLog(SocketEventNames.LOCATION_SHARE_OWN_CHANGED, Unit) }
        },
    )

    /** Une route qui change un lien : la révision avance, puis l'événement se publie. */
    private fun <T : Any> movingLink(event: String, serializer: KSerializer<T>, subject: RouteSubject<T>): SocketInboundRoute =
        SocketInboundRoute.decoding(event, json, serializer) {
            revision.incrementAndGet()
            SocketInboundRoute.run { subject.emitOrLog(event, it) }
        }

    private fun publishTalkie(event: String, value: TalkieEvent) {
        SocketInboundRoute.run { _talkie.emitOrLog(event, value) }
    }

    private fun JSONObject.talkieChunk(): TalkieChunk? = TalkieChunk.of(
        talkieId = optString("talkieId").takeIf { it.isNotEmpty() },
        fromUserId = optString("fromUserId").takeIf { it.isNotEmpty() },
        seq = (opt("seq") as? Number)?.toInt(),
        data = opt("data") as? ByteArray,
    )
}

@Module
@InstallIn(SingletonComponent::class)
internal interface RelationSocketEventsModule {
    @Binds
    @IntoSet
    fun bindRealtime(manager: RelationSocketEventsManager): RealtimeBinding
}
