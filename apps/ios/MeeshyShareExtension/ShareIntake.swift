import MeeshySDK
import UIKit
#if !MEESHY_SHARE_EXTENSION
@testable import Meeshy
#endif

/// **Ce qu'une autre app remet, à mesure que ça arrive** (#26812).
///
/// L'écran s'ouvre sur `opening` : une tuile par fichier, avant le premier octet
/// copié. Chaque pièce avance ensuite seule, sous l'identifiant de sa tuile :
/// aperçu, part copiée, prête, ou perdue. Une pièce lente ou manquante n'arrête
/// pas les autres.
///
/// **Le chargement tient dans la mémoire de l'extension** (~120 Mo, écran
/// compris) : `concurrentCopies` fichiers à la fois et UN aperçu à la fois, là où
/// cent pièces partaient ensemble. Le système matérialise chaque fichier demandé :
/// n'en demander que quelques-uns borne aussi le disque.
///
/// **Le fournisseur ne quitte jamais le MainActor** (`NSItemProvider` n'est pas
/// `Sendable`, #11064) : la file le garde et lance chaque chargement d'ici ; seul
/// ce qu'il rend traverse les fils.
@MainActor
final class ShareIntake {
    nonisolated deinit {}

    typealias Adopt = (ShareStagedMedia, String) -> Void
    typealias Update = (ShareIncomingUpdate) -> Void
    typealias LoadPreview = (NSItemProvider, @escaping @Sendable (UIImage?) -> Void) -> Void

    nonisolated static let concurrentCopies = 3

    private struct Copy {
        let trace: ShareCopyTrace
        var progress: Progress?
        var watch: NSKeyValueObservation?
    }

    private let providers: [NSItemProvider]
    private let representations: [ShareItemRepresentation]
    private let shareId: String
    private let mediaRoot: URL?
    private let context: ShareStagingContext
    private let loadPreview: LoadPreview

    /// Ce que chaque fournisseur a rendu, par rang.
    private(set) var outcomes: [Int: ShareLoadOutcome] = [:]
    private var waiting: [Int]
    private var unpreviewed: [Int]
    private var copies: [Int: Copy] = [:]
    private var removed: Set<Int> = []
    private var isStopped = false
    private var adopt: Adopt = { _, _ in }
    private var update: Update = { _ in }

    init(
        providers: [NSItemProvider],
        shareId: String,
        mediaRoot: URL? = ShareMediaStaging.mediaRootURL(),
        prepareMediaRoot: @escaping ShareItemLoader.PrepareMediaRoot = { ShareMediaStaging.prepareMediaRoot(shareId: $0) },
        sourcePolicy: ShareSourcePolicy = .live,
        budget: ShareByteBudget = ShareByteBudget(limit: ShareLimits.maxTotalBytes),
        loadPreview: @escaping LoadPreview = { ShareItemPreview.load(from: $0, deliver: $1) }
    ) {
        self.providers = providers
        self.shareId = shareId
        self.mediaRoot = mediaRoot
        self.loadPreview = loadPreview
        context = ShareStagingContext(shareId: shareId, prepareMediaRoot: prepareMediaRoot, sourcePolicy: sourcePolicy, budget: budget)
        let representations = providers.map { ShareItemRepresentation.choose(from: $0.registeredTypeIdentifiers) }
        let pieces = representations.indices.filter { representations[$0].isPiece }
        self.representations = representations
        waiting = pieces
        unpreviewed = pieces
        for (index, representation) in representations.enumerated() {
            outcomes[index] = ShareItemLoader.immediateOutcome(of: representation, index: index)
        }
    }

    // MARK: - Ce que l'écran montre en s'ouvrant

    var opening: ShareIncoming {
        ShareIncoming(
            media: representations.indices.compactMap(announcedPiece),
            text: nil,
            shortfalls: ShareExtensionIncoming.shortfalls(from: gathered.failures),
            awaitsText: awaitsText
        )
    }

    /// Ce qui est arrivé jusqu'ici, dans l'ordre des fournisseurs.
    var gathered: ShareGathered {
        ShareExtractionReduction.gathered(from: outcomes.sorted { $0.key < $1.key }.map(\.value))
    }

    private var awaitsText: Bool {
        representations.indices.contains { representations[$0].isText && outcomes[$0] == nil }
    }

    /// L'identifiant tient de l'ouverture à l'envoi : la tuile qui devient prête
    /// est la même tuile.
    private func pieceId(_ index: Int) -> String { "\(shareId)/\(index)" }

    private func announcedPiece(_ index: Int) -> ShareIncomingMedia? {
        guard let mime = representations[index].announcedMime else { return nil }
        return ShareIncomingMedia(
            id: pieceId(index), mimeType: mime, bytes: 0, fileURL: nil,
            originalName: providers[index].suggestedName, isReady: false)
    }

    // MARK: - La file

    /// `adopt` reçoit chaque fichier copié AVANT que l'écran ne le dise prêt.
    func start(adopt: @escaping Adopt, update: @escaping Update) {
        self.adopt = adopt
        self.update = update
        for index in representations.indices where representations[index].isText {
            _ = ShareItemLoader.load(providers[index], as: representations[index], index: index, context: context, trace: nil) { [weak self] outcome in
                Task { @MainActor in self?.settle(index, outcome) }
            }
        }
        copyNext()
        previewNext()
    }

    /// L'utilisateur a retiré ces pièces : leur copie s'arrête, et la suivante
    /// prend la place.
    func remove(_ ids: [String]) {
        let indices = representations.indices.filter { ids.contains(pieceId($0)) && outcomes[$0] == nil }
        removed.formUnion(indices)
        waiting.removeAll { indices.contains($0) }
        for index in indices { abandonCopy(index) }
        copyNext()
    }

    /// La feuille se ferme : plus rien ne se copie, plus rien ne se dit.
    func stop() {
        isStopped = true
        waiting = []
        unpreviewed = []
        for index in Array(copies.keys) { abandonCopy(index) }
    }

    private func abandonCopy(_ index: Int) {
        copies[index]?.trace.abandon()
        copies[index]?.progress?.cancel()
        copies[index] = nil
    }

    private func copyNext() {
        while !isStopped, copies.count < Self.concurrentCopies, !waiting.isEmpty {
            copy(waiting.removeFirst())
        }
    }

    private func copy(_ index: Int) {
        let trace = ShareCopyTrace { [weak self] fraction in
            Task { @MainActor in self?.advanced(index, fraction) }
        }
        copies[index] = Copy(trace: trace)
        let progress = ShareItemLoader.load(
            providers[index], as: representations[index], index: index, context: context, trace: trace
        ) { [weak self] outcome in
            Task { @MainActor in self?.settle(index, outcome) }
        }
        copies[index]?.progress = progress
        // La part arrive sur la file de l'app hôte, jamais sur le MainActor.
        copies[index]?.watch = progress?.observe(\.fractionCompleted) { @Sendable progress, _ in
            trace.received(progress.fractionCompleted)
        }
    }

    private func advanced(_ index: Int, _ fraction: Double) {
        guard copies[index] != nil, !isStopped, !removed.contains(index) else { return }
        update(.progress(id: pieceId(index), fraction: fraction))
    }

    private func settle(_ index: Int, _ outcome: ShareLoadOutcome) {
        copies[index] = nil
        guard !isStopped, !removed.contains(index) else {
            discard(outcome)
            return
        }
        outcomes[index] = outcome
        announce(index, outcome)
        copyNext()
    }

    private func announce(_ index: Int, _ outcome: ShareLoadOutcome) {
        if case .staged(let result) = outcome {
            switch result.outcome {
            case .success(let staged):
                adopt(staged, pieceId(index))
                update(.ready(ShareExtensionIncoming.piece(staged, id: pieceId(index), mediaRoot: mediaRoot)))
            case .failure:
                update(.lost(id: pieceId(index), shortfalls: ShareExtensionIncoming.shortfalls(from: gathered.failures)))
            }
        }
        if representations[index].isText, !awaitsText { update(.text(gathered.content)) }
    }

    /// Une copie finie juste avant le retrait de sa pièce : ses octets se rendent.
    private func discard(_ outcome: ShareLoadOutcome) {
        guard case .staged(let result) = outcome, case .success(let staged) = result.outcome else { return }
        context.budget.release(staged.bytes)
        guard let mediaRoot else { return }
        try? FileManager.default.removeItem(at: mediaRoot.appendingPathComponent(staged.relPath))
    }

    // MARK: - Les aperçus, un à la fois

    private func previewNext() {
        while !unpreviewed.isEmpty {
            let index = unpreviewed.removeFirst()
            guard outcomes[index] == nil, !removed.contains(index) else { continue }
            loadPreview(providers[index]) { [weak self] image in
                Task { @MainActor in self?.previewed(index, image) }
            }
            return
        }
    }

    private func previewed(_ index: Int, _ image: UIImage?) {
        if let image, !isStopped, outcomes[index] == nil, !removed.contains(index) {
            update(.preview(id: pieceId(index), image: image))
        }
        previewNext()
    }
}
