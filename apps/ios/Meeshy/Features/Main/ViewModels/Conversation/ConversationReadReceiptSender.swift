import Combine
import Foundation
import MeeshySDK

typealias ConsumedLanguages = (language: String?, exceptions: [String: String])

protocol ConversationReadReceiptSenderProviding {
    func noteOpening(conversationId: String, unreadCount: Int)
    func send(conversationId: String, messageIds: [String]?, caughtUpId: String?, languages: ConsumedLanguages?)
}

/// Marque localement (badge, cache, widget) puis envoie au serveur —
/// partagé par `markAsRead` et `markCaughtUpFromSummaryOrRiver`, seule la
/// provenance de `caughtUpId` diffère entre les deux.
///
/// Un accusé déjà reçu se tait (#26650), et ce silence se vérifie : la passerelle répond à la jonction du fil par le
/// compte de non-lus qu'elle tient. S'il n'est pas nul, le fil avait été marqué non lu ailleurs, et l'accusé tu part.
final class ConversationReadReceiptSender: ConversationReadReceiptSenderProviding {
    // Même garde que les autres classes MainActor du dépôt (SE-0466, iOS 26.1).
    nonisolated deinit {}

    private struct Receipt {
        let messageIds: [String]?
        let caughtUpId: String?
        let languages: ConsumedLanguages?
    }

    private let syncEngine: ConversationSyncEngineProviding
    private let confirmed: any ConfirmedReadReceiptsProviding
    private let readLedger: ConversationReadLedger
    private let unreadUpdates: AnyPublisher<UnreadUpdateEvent, Never>
    private let isOffline: () -> Bool
    private let enqueue: (String, [String]?, String?, ConsumedLanguages?) -> Void
    private var firstServedCount: AnyCancellable?
    private var silenced: Receipt?
    private var hasSentSinceOpening = false

    init(
        syncEngine: ConversationSyncEngineProviding,
        confirmed: any ConfirmedReadReceiptsProviding = ConfirmedReadReceipts.shared,
        readLedger: ConversationReadLedger = .shared,
        unreadUpdates: AnyPublisher<UnreadUpdateEvent, Never> = MessageSocketManager.shared.unreadUpdated.eraseToAnyPublisher(),
        isOffline: @escaping () -> Bool = { NetworkMonitor.shared.isOffline },
        enqueue: @escaping (String, [String]?, String?, ConsumedLanguages?) -> Void = {
            ReadReceiptOutbox.enqueue(conversationId: $0, messageIds: $1, caughtUpId: $2, languages: $3)
        }
    ) {
        self.syncEngine = syncEngine
        self.confirmed = confirmed
        self.readLedger = readLedger
        self.unreadUpdates = unreadUpdates
        self.isOffline = isOffline
        self.enqueue = enqueue
    }

    /// Des non-lus à l'ouverture (« marquer non lu », ici ou sur un autre appareil) : ce que la passerelle avait reçu ne
    /// vaut plus, la lecture se redit. Le registre se lit ICI, l'ouverture le remet à zéro juste après ; il est en avance
    /// sur la ligne qu'un lien ou une notification a tirée du cache.
    func noteOpening(conversationId: String, unreadCount: Int) {
        listenForTheFirstServedCount(of: conversationId)
        guard unreadCount > 0 || (readLedger.state(for: conversationId)?.unreadCount ?? 0) > 0 else { return }
        confirmed.forget(conversationId)
    }

    /// Seul le PREMIER compte servi depuis l'ouverture juge le silence. Les suivants racontent ce qui arrive pendant la
    /// lecture : un message neuf a son propre accusé, et « marquer non lu » sur un autre appareil est un geste à garder.
    private func listenForTheFirstServedCount(of conversationId: String) {
        silenced = nil
        hasSentSinceOpening = false
        firstServedCount = unreadUpdates
            .filter { $0.conversationId == conversationId }
            .first()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in self?.judgeSilence(in: event) }
    }

    /// Aucun message encore vu : l'oubli suffit, le premier accusé partira. Un accusé déjà parti répond de ce non-lu, et
    /// oublier annulerait sa confirmation en route.
    private func judgeSilence(in event: UnreadUpdateEvent) {
        let receipt = silenced
        silenced = nil
        firstServedCount = nil
        guard event.unreadCount > 0, receipt != nil || !hasSentSinceOpening else { return }
        confirmed.forget(event.conversationId)
        guard let receipt else { return }
        send(
            conversationId: event.conversationId, messageIds: receipt.messageIds, caughtUpId: receipt.caughtUpId,
            languages: receipt.languages
        )
    }

    func send(conversationId convId: String, messageIds: [String]?, caughtUpId: String?, languages: ConsumedLanguages?) {
        // Lu AVANT le marquage local, qui remet ce compte à zéro.
        let alreadyReceived = readLedger.state(for: convId)?.unreadCount == 0 && confirmed.covers(
            ReadReceiptContent(messageIds: messageIds, caughtUpId: caughtUpId, languages: languages), in: convId
        )
        if messageIds == nil || caughtUpId != nil {
            // Les trois surfaces locales d'un seul geste — cache + frontière,
            // lignes @Published + `ConversationStore`, badge d'icône + widget.
            // Ce chemin n'en écrivait que deux : le badge d'icône restait au
            // compte d'avant jusqu'à un `read-status:updated` serveur.
            ConversationReadSignal.markReadLocally(convId, syncEngine: syncEngine)
        }
        // Le fil déjà lu qu'on rouvre : la passerelle a tout reçu, rien ne part (#26650). Hors ligne, rien ne dit que
        // c'est encore vrai, et la requête qui solde ses notifications vient d'échouer : l'accusé attend dans la file.
        guard !alreadyReceived || isOffline() else {
            if firstServedCount != nil, caughtUpId != nil || silenced == nil {
                silenced = Receipt(messageIds: messageIds, caughtUpId: caughtUpId, languages: languages)
            }
            return
        }
        // 3. Send to server in background (fire-and-forget, queue on failure)
        //
        // PAS de gate client sur showReadReceipts : le gateway gate déjà le
        // broadcast aux pairs selon la préférence (divulgation), mais il a
        // BESOIN de l'appel pour avancer le curseur de lecture — c'est lui qui
        // alimente `conversation:unread-updated` (badge multi-appareils, icône,
        // widget). Le même gate a été délibérément retiré du chemin
        // ConversationListViewModel pour la même raison ; avec le gate, un
        // utilisateur accusés-OFF gardait un badge fantôme sur ses autres
        // appareils et sur l'icône de l'app.
        hasSentSinceOpening = true
        enqueue(convId, messageIds, caughtUpId, languages)
    }
}
