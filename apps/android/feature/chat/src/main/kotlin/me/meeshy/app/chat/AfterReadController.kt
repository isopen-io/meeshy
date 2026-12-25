package me.meeshy.app.chat

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicReference
import javax.inject.Inject
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import me.meeshy.sdk.e2ee.libsignal.EndToEndGesture
import me.meeshy.sdk.e2ee.libsignal.EndToEndThreadAccess
import me.meeshy.sdk.model.PlainSignalAdmission
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.conversation.MessageConsumption
import me.meeshy.sdk.model.AfterReadVisit

/**
 * La flamme-œil côté lecteur (#13995) — miroir de iOS `ConversationViewModel+AfterRead` :
 * le fil remonte ce qu'il AFFICHE ([noteDisplayed]), la visite retient les flammes-œil reçues,
 * et la SORTIE ([consumeOnExit] — retour, arrière-plan, écran quitté) les consomme : elles quittent
 * le cache tout de suite, puis le serveur par l'outbox.
 */
class AfterReadController @Inject constructor(
    private val consumption: MessageConsumption,
    private val sessionRepository: SessionRepository,
    private val endToEnd: EndToEndThreadAccess,
) : ChatController {

    private var host: ChatControllerHost? = null

    /**
     * La visionneuse, la bulle et la sortie ferment la MÊME ouverture : elle ne se compte qu'une fois. Réservée au départ,
     * elle se libère si l'effacement échoue, pour que la fermeture suivante le retente.
     */
    private val closedViewOnce = ConcurrentHashMap.newKeySet<String>()

    /** Le signal chiffré déjà parti : un effacement retenté ne l'annonce pas une seconde fois. */
    private val announcedViewOnce = ConcurrentHashMap.newKeySet<String>()

    /** Les textes à vue unique révélés dans leur bulle : la sortie les consomme si rien ne les a refermés. */
    private val revealedViewOnce = ConcurrentHashMap.newKeySet<String>()

    /** Les vues uniques refermées pendant la visite : la sortie retente celles dont l'effacement a échoué. */
    private val attemptedViewOnce = ConcurrentHashMap.newKeySet<String>()
    private val visit = AtomicReference(AfterReadVisit())

    override fun attach(host: ChatControllerHost) {
        this.host = host
    }

    /** Les messages que le fil montre en ce moment (ids serveur). */
    fun noteDisplayed(messageIds: Collection<String>) {
        val host = host ?: return
        if (messageIds.isEmpty()) return
        val viewer = sessionRepository.currentUser.value?.id
        val among = host.messages.value.map { it.message }
        visit.updateAndGet { it.noting(messageIds, among) { message -> viewer != null && message.senderId == viewer } }
    }

    /**
     * La sortie : ce qui a été vu part ; une seconde sortie ne trouve plus rien. Une vue unique encore ouverte dans la
     * visionneuse, ou révélée dans sa bulle, compte aussi (#26446) : le processus peut mourir sans qu'elle se referme.
     * Celles de l'auteur sont épargnées (iOS `viewOnceConsumableOnExit`). Vrai : la visionneuse montre un contenu consommé, l'hôte la ferme.
     */
    fun consumeOnExit(): Boolean {
        val host = host ?: return false
        val opened = host.uiState.value.imageViewer?.viewOnceMessageIds.orEmpty().filterNot { isAuthoredByMe(host, it) }
        (opened + revealedViewOnce.filterNot { isAuthoredByMe(host, it) } + attemptedViewOnce).toSet().forEach(::consumeViewOnce)
        val (ids, _) = visit.getAndSet(AfterReadVisit()).takeAll()
        consumption.consumeAfterRead(host.conversationId, ids)
        return opened.isNotEmpty()
    }

    fun noteViewOnceRevealed(messageId: String) {
        revealedViewOnce.add(messageId)
    }

    /** Une bulle révélée se quitte : consommée (vrai), ou épargnée parce qu'elle est de moi (faux). */
    fun leaveViewOnce(messageId: String): Boolean {
        if (host?.let { isAuthoredByMe(it, messageId) } == true) return false
        consumeViewOnce(messageId)
        return true
    }

    private fun isAuthoredByMe(host: ChatControllerHost, messageId: String): Boolean {
        val viewer = sessionRepository.currentUser.value?.id ?: return false
        return host.messages.value.any { it.message.id == messageId && it.message.senderId == viewer }
    }

    /**
     * La vue unique lue puis refermée consomme son compteur serveur (iOS `consumeViewOnce`) ; scellée de bout en bout, elle
     * part en signal chiffré vers mes autres appareils et le correspondant (#14618). Dans un fil chiffré, un message inconnu
     * ou un appareil qui ne peut pas sceller efface ici sans rien dire en clair à la passerelle.
     */
    fun consumeViewOnce(messageId: String) {
        val host = host ?: return
        attemptedViewOnce.add(messageId)
        if (!closedViewOnce.add(messageId)) return
        val state = host.uiState.value
        val readByServer = host.messages.value.firstOrNull { it.message.id == messageId }?.let { PlainSignalAdmission.rowReadByServer(it.message) }
        if (state.isEndToEnd && readByServer != true) {
            releaseUnlessErased(messageId, consumption.forgetViewOnce(messageId))
            state.directPeerUserId?.takeIf { announcedViewOnce.add(messageId) }?.let { endToEnd.perform(host.conversationId, it, EndToEndGesture.ViewOnceOpened(messageId)) }
            return
        }
        releaseUnlessErased(messageId, consumption.consumeViewOnce(host.conversationId, messageId))
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun releaseUnlessErased(messageId: String, erased: Deferred<Boolean>) {
        erased.invokeOnCompletion { failure -> if (failure != null || !erased.getCompleted()) closedViewOnce.remove(messageId) }
    }

    override fun detach() {
        consumeOnExit()
        host = null
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class AfterReadControllerModule {

    @Binds
    @IntoSet
    abstract fun controller(impl: AfterReadController): ChatController
}
