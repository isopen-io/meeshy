import Combine
import Foundation
import MeeshySDK

/// LA ZONE LIBRE DU PANNEAU (#26050) : écrire, joindre ou poser un sticker sans quitter la sonnerie. Envoyer arrête le
/// Bring puis envoie, une seule fois ; ce qui ne part pas reste là, avec « Réessayer ».
@MainActor
final class BringReplyModel: ObservableObject {
    let bring: BringRing
    let composer: ProfileQuickComposerModel

    @Published private(set) var failure: String?
    @Published private(set) var isBusy = false

    private let delivery: BringReplyDelivery
    private let stop: @MainActor () -> Void
    private let finish: @MainActor () -> Void
    private let leave: @MainActor () -> Void
    private let open: @MainActor (String) async throws -> Void
    private var pendingSticker: PendingSticker?
    private var composerFollow: AnyCancellable?

    nonisolated deinit {}

    /// `stop` arrête la sonnerie sans réponse et garde le panneau ; `finish` le ferme une fois le message parti ;
    /// `leave` arrête et ferme.
    init(bring: BringRing, words: BringWordsSending,
         share: @escaping @MainActor () -> ShareDelivering = { LiveShareDispatcher() },
         stop: @escaping @MainActor () -> Void,
         finish: @escaping @MainActor () -> Void,
         leave: @escaping @MainActor () -> Void,
         open: @escaping @MainActor (String) async throws -> Void) {
        let delivery = BringReplyDelivery(bring: bring, words: words, share: share, stop: stop)
        self.bring = bring
        self.delivery = delivery
        self.stop = stop
        self.finish = finish
        self.leave = leave
        self.open = open
        let outcome = PassthroughSubject<ProfileQuickNotice, Never>()
        composer = ProfileQuickComposerModel(
            userId: bring.fromUserId,
            readsRoute: { await words.isSealed(with: $0) == false ? .direct : .sealed },
            dispatcher: { delivery }, sendsOnce: true, onOutcome: { outcome.send($0) })
        composerFollow = outcome.sink { [weak self] notice in self?.settle(notice) }
    }

    func send(text: String) async {
        failure = nil
        await composer.send(text: text)
    }

    /// Un sticker part dès qu'il est choisi, comme dans une conversation.
    func send(_ sticker: PendingSticker) async {
        guard !isBusy, !composer.isSending else { return }
        isBusy = true
        failure = nil
        pendingSticker = sticker
        let outcome = await delivery.deliver(sticker, id: sticker.id)
        isBusy = false
        guard case .failed(let reason) = outcome else {
            pendingSticker = nil
            // Un message commencé reste à finir : le panneau ne se ferme pas sur lui.
            if composer.text.isEmpty, composer.pieces.isEmpty { finish() }
            return
        }
        failure = reason
    }

    func retry() async {
        guard let pendingSticker else { return await send(text: composer.text) }
        await send(pendingSticker)
    }

    /// Ce qui ne se fait pas ici se fait dans la conversation : la sonnerie s'arrête sans réponse.
    func openConversation() async {
        guard !isBusy else { return }
        isBusy = true
        failure = nil
        stop()
        do {
            try await open(bring.fromUserId)
            isBusy = false
            leave()
        } catch {
            isBusy = false
            failure = BringReplyDelivery.failure
        }
    }

    private func settle(_ notice: ProfileQuickNotice) {
        guard case .failed(let reason) = notice else { return finish() }
        failure = reason
    }
}

/// L'envoi d'une réponse libre : la sonnerie s'arrête d'abord, sans réponse ; le texte part sous le régime de la
/// conversation, une pièce ou un sticker par le chemin du partage, qui refuse une conversation chiffrée.
@MainActor
final class BringReplyDelivery: ShareDelivering {
    private let bring: BringRing
    private let words: BringWordsSending
    private let share: @MainActor () -> ShareDelivering
    private let stop: @MainActor () -> Void
    private var attempt: BringWords?

    nonisolated deinit {}

    init(bring: BringRing, words: BringWordsSending, share: @escaping @MainActor () -> ShareDelivering,
         stop: @escaping @MainActor () -> Void) {
        self.bring = bring
        self.words = words
        self.share = share
        self.stop = stop
    }

    static var failure: String {
        String(localized: "bring.reply.notSent", defaultValue: "Le message n’est pas parti", bundle: .main)
    }

    func deliver(_ request: ShareSendRequest, to recipient: ShareRecipient) async -> ShareDeliveryOutcome {
        stop()
        guard case .text(let text) = request.subject else {
            var linked = request
            linked.bringLink = .reply(to: bring.bringId)
            return await share().deliver(linked, to: recipient)
        }
        let sent = attempt?.text == text ? attempt : nil
        let outgoing = sent ?? BringWords(text: text, link: .reply(to: bring.bringId))
        attempt = outgoing
        do {
            try await words.send(outgoing, to: bring.fromUserId)
            return .sent(conversationId: "")
        } catch {
            return .failed(reason: Self.failure)
        }
    }

    /// Le fichier s'écrit comme dans une conversation, puis part avec ce qu'il représente : un sticker, jamais une image.
    func deliver(_ pending: PendingSticker, id: String) async -> ShareDeliveryOutcome {
        let directory = FileManager.default.temporaryDirectory
        let written = if let original = pending.original {
            try? await StickerSendPipeline.prepare(original, id: id, directory: directory)
        } else {
            try? await StickerSendPipeline.prepare(pending.image, id: id, directory: directory)
        }
        guard let written else {
            stop()
            return .failed(reason: Self.failure)
        }
        let mimeType = pending.original?.mimeType ?? StickerSendPipeline.pngMimeType
        let media = ShareIncomingMedia(id: id, mimeType: mimeType, bytes: written.data.count, fileURL: written.url,
                                       originalName: written.url.lastPathComponent)
        var request = ShareSendRequest(subject: .incoming(ShareIncoming(media: [media], text: nil)), keptMessageIds: [], caption: "",
                                       captionPlacement: nil, grouping: .together, chosenDurationSeconds: nil, copyOnDevice: false)
        request.sticker = pending.sticker
        return await deliver(request, to: ProfileQuickComposerModel.recipient(bring.fromUserId))
    }
}
