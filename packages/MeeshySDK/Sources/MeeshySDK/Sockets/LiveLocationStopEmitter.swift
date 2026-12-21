import Combine
import Foundation
import os
import SocketIO

/// `location:live-stop` qui **ne se jette pas** quand la socket est hors ligne
/// (#23950, moitié CLIENT de #23885).
///
/// Un type à part, sur la socket de messages, **qui n'en grossit pas** — même forme
/// et même raison que `LiveLocationStartEmitter` : `MessageSocketManager` est déjà
/// hors de son budget de cohésion (un type se mesure en UNITÉ, déclaration plus
/// extensions), donc une extension de plus serait une régression mesurée, pas une
/// décomposition (`apps/ios/scripts/check_cohesion_budget.sh`, règle 5).
///
/// ─── LE DÉFAUT ──────────────────────────────────────────────────────────────
///
/// Socket.IO-Swift abandonne un `emit` posé sur une socket qui n'est pas connectée :
/// l'utilisateur appuyait sur « arrêter », l'app ne disait rien, et l'épingle vivait
/// jusqu'à son terme. Le serveur couvre déjà le cas où la socket MEURT
/// (`handleSocketDisconnecting` ramasse les sessions qu'elle portait, #23885). Ce
/// qu'il ne couvre pas, c'est la fenêtre où le CLIENT se sait hors ligne pendant que
/// la socket d'en face est encore tenue pour vivante — jusqu'à son `pingTimeout`.
/// L'arrêt y est perdu, et la rétractation n'atteint les pairs que par l'effet de
/// bord d'une expiration de ping, des dizaines de secondes plus tard. **Sur un geste
/// de confidentialité, ce délai EST le défaut** — et il n'est pas borné quand la
/// socket, elle, survit à ce que le client croit être une coupure.
///
/// ─── POURQUOI `$isConnected` ET NON UN APPEL DANS LE RÉCEPTEUR `.connect` ────
///
/// **La rétention et le rejeu lisent alors le MÊME discriminant.** Ce qui décide de
/// retenir est `MessageSocketManager.isConnected` — le drapeau que le manager tient
/// FAUX pendant toute une coupure de transport (récepteur `.reconnect`,
/// `installConnectionHandlers`), là où `socket.status` reste `.connected` tant que
/// Socket.IO n'a pas conclu. Brancher le rejeu sur `.connect` donnerait deux sources
/// de vérité pour une seule question, qui pourraient diverger sans qu'un témoin
/// tombe. Le motif est celui d'`observeNetworkRecovery` dans le manager lui-même.
///
/// Le passage à `true` a UN SEUL site d'écriture, et il arrive APRÈS le re-join des
/// rooms : le manager le pose dans le `Task { @MainActor }` qui suit la boucle de
/// jonction. Le flux vu par la passerelle reste donc cohérent — la même propriété
/// que `flushBufferedTranslationRequests` obtient par sa position dans le récepteur.
/// Et `@Published` publiant dans son `willSet`, le rejeu part dans le même tour que
/// l'assignation : aucun `receive(on:)`, qui le repousserait d'un tour sans rien
/// rendre de plus (on y est déjà).
///
/// ─── L'ABONNEMENT NE PEUT PAS MANQUER, PAR CONSTRUCTION ─────────────────────
///
/// `.shared` est paresseux, donc rien n'écoute tant que personne ne l'a touché. Or
/// le SEUL producteur d'entrées est `stop(conversationId:)`, qui passe par `.shared` :
/// `init` — donc l'abonnement — s'achève avant la première rétention. Il n'y a aucun
/// ordre atteignable où une file non vide n'a pas d'écouteur.
final class LiveLocationStopEmitter: Sendable {
    static let shared = LiveLocationStopEmitter(manager: .shared)

    private let manager: MessageSocketManager
    private let buffer = Locked(LiveLocationStopBuffer())
    private let subscriptions = Locked(uncheckedState: Set<AnyCancellable>())

    init(manager: MessageSocketManager, observesConnection: Bool = true) {
        self.manager = manager
        guard observesConnection else { return }
        let cancellable = manager.$isConnected
            .removeDuplicates()
            .filter { $0 }
            .sink { [weak self] _ in _ = self?.flushPending() }
        subscriptions.mutateUnchecked { $0.insert(cancellable) }
    }

    /// Dire l'arrêt maintenant si la socket le porte, le RETENIR sinon.
    ///
    /// Entre « je retiens un arrêt déjà appliqué » et « je jette un arrêt jamais
    /// parti », le second coûte une épingle qui survit : on retient. C'est l'inverse
    /// de la jumelle des traductions, qui retient TOUJOURS, et la différence est
    /// écrite dans `PendingLiveLocationStop`.
    func stop(conversationId: String) {
        guard manager.isConnected else {
            buffer.mutate { $0.enqueue(PendingLiveLocationStop(conversationId: conversationId, queuedAt: Date())) }
            Logger.socket.info("location:live-stop retenu pour rejeu — socket hors ligne")
            return
        }
        emit(conversationId)
    }

    /// Rejoue les arrêts retenus, **une fois chacun** : `drainFresh` VIDE la file, donc
    /// une seconde reconnexion ne réémet rien.
    ///
    /// Le rejeu est idempotent côté serveur — `handleLiveLocationStop` n'exige pas
    /// qu'un partage ait jamais existé (ses quatre gardes sont Zod, le contexte, le
    /// débit et l'appartenance) : il ferme la session en silence et annonce l'arrêt à
    /// la room avec `socket.to(…)`, donc à tous sauf nous. Rien n'exige non plus que
    /// notre socket soit dans la room.
    ///
    /// Rend les identifiants ÉMIS : un harnais de test n'a pas de socket, et c'est la
    /// seule façon d'observer ce qui est parti sans en simuler une.
    @discardableResult
    func flushPending(now: Date = Date()) -> [String] {
        let drained = buffer.mutate { $0.drainFresh(now: now) }.map(\.conversationId)
        for conversationId in drained { emit(conversationId) }
        if !drained.isEmpty {
            Logger.socket.info("location:live-stop rejoué — \(drained.count, privacy: .public) arrêt(s)")
        }
        return drained
    }

    /// Les arrêts encore dus. Pour les témoins ET pour un relevé de diagnostic : une
    /// file de sortie qu'on ne peut pas lire ne se débogue pas.
    var pendingConversationIds: [String] {
        buffer.read { $0.pending.map(\.conversationId) }
    }

    private func emit(_ conversationId: String) {
        manager.socket?.emit("location:live-stop", ["conversationId": conversationId])
    }
}
