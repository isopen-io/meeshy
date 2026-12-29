import Foundation
import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Reprend un partage que l'extension a relayé à l'app** (#10947 — D7 et
/// fragment 3 « Connectez-vous pour envoyer »).
///
/// L'extension dépose une `ShareRelayHandoff` puis tente d'ouvrir
/// `meeshy://share-relay` ; l'ouverture n'est qu'un raccourci, l'app balaie
/// aussi le dossier à chaque réveil. La fiche reste sur le disque jusqu'à ce que
/// l'écran de partage soit REFERMÉ (`settle`), pas seulement présenté :
/// l'extension a dit « En file », et une app tuée avant « Envoyer » doit
/// retrouver le partage. Une fiche n'est servie qu'au compte qui l'a déposée.
@MainActor
final class ShareRelayConsumer: ObservableObject {
    nonisolated deinit {}

    static let shared = ShareRelayConsumer()

    struct PendingRelay: Identifiable, Equatable {
        let shareId: String
        let incoming: ShareIncoming
        /// Le compte pour lequel la fiche a été servie — le seul qui puisse la voir.
        let servedTo: String
        var destination: ShareRelayHandoff.Destination? = nil
        var id: String { shareId }
        var subject: ShareSubject { .incoming(incoming) }
    }

    @Published private(set) var pending: PendingRelay?

    /// « Ajouter au Kernel » d'un partage relayé (#26192). Tenu ICI et non par la racine : un iPhone Max qui pivote
    /// ou un Split View change de racine, et la feuille doit s'y retrouver.
    let kernelKeep: MediaSaveCoordinator
    /// Le partage que la feuille du Kernel montre — le seul que sa fermeture solde.
    private var kernelShareId: String?

    private let directory: () -> URL?
    private let mediaRoot: () -> URL?
    private let pendingSends: () -> URL?
    private let now: () -> Date
    private let currentUserId: () -> String?
    /// La garde du Kernel tient-elle encore ce partage ? Sa fiche reste alors, sans se représenter (#26230).
    private let isHeld: @MainActor (String) -> Bool

    init(
        directory: @escaping () -> URL? = { ShareRelayHandoff.directoryURL() },
        mediaRoot: @escaping () -> URL? = { ShareRelayHandoff.mediaRootURL() },
        pendingSends: @escaping () -> URL? = { SharePendingSendConsumer.directoryURL() },
        now: @escaping () -> Date = Date.init,
        currentUserId: @escaping () -> String? = { AuthManager.shared.currentUser?.id },
        kernelKeep: MediaSaveCoordinator? = nil,
        isHeld: @escaping @MainActor (String) -> Bool = {
            KernelBackgroundKeep.shared.holds(share: $0) || KernelKeepRetryPresenter.shared.holds(share: $0)
        }
    ) {
        self.isHeld = isHeld
        self.directory = directory
        self.mediaRoot = mediaRoot
        self.pendingSends = pendingSends
        self.now = now
        self.currentUserId = currentUserId
        self.kernelKeep = kernelKeep ?? MediaSaveCoordinator(exitGate: .open)
    }

    func consumeNext(id: String? = nil) {
        guard pending == nil, let userId = currentUserId(), !userId.isEmpty, let directory = directory(),
              let fiche = ShareRelayHandoff.next(id: id, in: directory, servableTo: userId, now: now(), isHeld: { isHeld($0) }) else { return }
        pending = PendingRelay(shareId: fiche.shareId, incoming: fiche.incoming(mediaRoot: mediaRoot()), servedTo: userId,
                               destination: fiche.destination)
    }

    /// Le relais à présenter MAINTENANT : celui servi au compte connecté. Un
    /// relais servi à un compte qui s'est déconnecté depuis est oublié (la
    /// fiche reste au disque pour son compte, ou part avec le wipe de logout).
    func presentable() -> PendingRelay? {
        guard let pending else { return nil }
        guard pending.servedTo == currentUserId() else {
            forget()
            consumeNext()
            return nil
        }
        return pending
    }

    /// La déconnexion : rien de ce qui a été servi ne survit en mémoire.
    func forget() {
        pending = nil
        kernelShareId = nil
        kernelKeep.kernelBatch = nil
        presentedShareId = nil
    }

    /// L'écran de partage l'a présentée. La fiche RESTE : elle ne se solde
    /// qu'à la fermeture de l'écran (`settle`).
    func markPresented(_ shareId: String) {
        guard pending?.shareId == shareId else { return }
        presentedShareId = shareId
    }

    /// L'écran de partage est refermé — envoyé, mis en file ou abandonné par
    /// l'utilisateur : la fiche est soldée. Les fichiers restent jusqu'à
    /// l'envoi (l'outbox les recopie à l'enfilement), puis le balayage des
    /// dossiers orphelins les rend (`SharePendingSendConsumer`).
    ///
    /// Un partage parti au Kernel ne laisse pas son clair dans l'App Group :
    /// ses copies s'effacent aussitôt (la garde les tient en mémoire), sauf si
    /// un envoi différé les attend encore (#26192).
    func settle(_ shareId: String) {
        if pending?.shareId == shareId, pending?.destination == .kernel, let mediaRoot = mediaRoot(),
           !Self.liveShareIds(in: pendingSends()).contains(shareId) {
            try? FileManager.default.removeItem(at: mediaRoot.appendingPathComponent(shareId, isDirectory: true))
        }
        if pending?.shareId == shareId { pending = nil }
        if presentedShareId == shareId { presentedShareId = nil }
        guard let directory = directory() else { return }
        ShareRelayHandoff.remove(shareId: shareId, in: directory)
        consumeNext()
    }

    /// Un partage destiné au Kernel ouvre sa feuille. Un refus est dit par son toast et solde la fiche, qui ne se
    /// représente pas à chaque réveil ; une feuille encore occupée la laisse attendre (`kernelClosed`).
    ///
    /// Refusé, ou la feuille fermée sans garder : la fiche se solde. Remis à la garde, avec ou sans code, elle reste jusqu'à ce que
    /// chaque pièce soit gardée (`released`) : l'app quittée ou tuée pendant l'envoi retrouve ce qui manque (#26230).
    func openInKernel(_ relay: PendingRelay) async {
        guard kernelKeep.kernelBatch == nil, !kernelKeep.isProcessing else {
            presentedShareId = nil
            return
        }
        guard isStillServed(relay) else { return }
        await kernelKeep.keepInKernel(shared: relay.incoming, shareId: relay.shareId, for: relay.servedTo)
        guard isStillServed(relay) else {
            kernelKeep.kernelBatch = nil
            return
        }
        guard kernelKeep.kernelBatch != nil else { return handOver(relay.shareId) }
        kernelShareId = relay.shareId
    }

    /// Le compte a changé : le partage s'oublie ici, et sa fiche attend son compte sur le disque.
    private func isStillServed(_ relay: PendingRelay) -> Bool {
        guard presentable()?.shareId == relay.shareId else { return false }
        guard kernelKeep.isUnder(relay.servedTo) else {
            forget()
            return false
        }
        return true
    }

    func kernelClosed() {
        guard let shown = kernelShareId else { return }
        kernelShareId = nil
        // Fermée par un changement de compte : personne n'y a renoncé, la fiche attend son compte sur le disque.
        guard presentable()?.shareId == shown else { return }
        handOver(shown)
    }

    /// La feuille est partie. La garde tient ce partage : sa fiche reste, et le suivant se sert. Sinon il n'y a plus rien à garder.
    private func handOver(_ shareId: String) {
        guard isHeld(shareId) else { return settle(shareId) }
        if pending?.shareId == shareId { pending = nil }
        if presentedShareId == shareId { presentedShareId = nil }
        consumeNext()
    }

    /// Une pièce est gardée, ou on y renonce : elle quitte la fiche, puis sa copie en clair quitte le disque. La dernière solde la fiche.
    func released(_ item: KernelIncoming) {
        guard let piece = item.sharedPiece, let directory = directory(),
              let fiche = ShareRelayHandoff.read(shareId: piece.shareId, in: directory) else { return }
        let rest = fiche.without(piece.id)
        if let rest { try? rest.write(in: directory) } else { ShareRelayHandoff.remove(shareId: piece.shareId, in: directory) }
        guard let mediaRoot = mediaRoot(), !Self.liveShareIds(in: pendingSends()).contains(piece.shareId) else { return }
        if rest == nil {
            try? FileManager.default.removeItem(at: mediaRoot.appendingPathComponent(piece.shareId, isDirectory: true))
        } else if piece.id != ShareRelayHandoff.textPiece {
            try? FileManager.default.removeItem(at: mediaRoot.appendingPathComponent(piece.id))
        }
    }

    /// La fiche que l'écran de partage montre en ce moment.
    private(set) var presentedShareId: String?

    /// Les partages relayés encore en attente — le balayage des fichiers
    /// orphelins les épargne.
    nonisolated static func liveShareIds(in directory: URL?) -> Set<String> {
        guard let directory,
              let files = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else { return [] }
        return Set(files.filter { $0.pathExtension == "json" }.map { $0.deletingPathExtension().lastPathComponent })
    }
}

extension View {
    /// Un partage relayé par l'extension ouvre l'écran de partage de la racine.
    func shareRelayPresenter(consumer: ShareRelayConsumer, router: Router) -> some View {
        modifier(ShareRelayPresenter(consumer: consumer, kernelKeep: consumer.kernelKeep, router: router))
    }
}

private struct ShareRelayPresenter: ViewModifier {
    @ObservedObject var consumer: ShareRelayConsumer
    @ObservedObject var kernelKeep: MediaSaveCoordinator
    @ObservedObject var router: Router

    func body(content: Content) -> some View {
        content
            .task { consumer.consumeNext() }
            .adaptiveOnChange(of: consumer.pending) { _, relay in present(relay) }
            .adaptiveOnChange(of: router.pendingShareContent == nil) { _, closed in
                guard closed, consumer.pending?.destination == nil, let shown = consumer.presentedShareId else { return }
                consumer.settle(shown)
            }
            .mediaSaveFlow(kernelKeep)
            .adaptiveOnChange(of: kernelKeep.kernelBatch == nil) { _, closed in
                guard closed else { return }
                consumer.kernelClosed()
                present(consumer.pending)
            }
            .onAppear { present(consumer.pending) }
    }

    private func present(_ candidate: ShareRelayConsumer.PendingRelay?) {
        guard candidate != nil, consumer.presentedShareId == nil, router.pendingShareContent == nil,
              let relay = consumer.presentable() else { return }
        consumer.markPresented(relay.shareId)
        guard relay.destination == .kernel else { return router.pendingShareContent = relay.subject }
        Task { await consumer.openInKernel(relay) }
    }
}
