import Foundation
import Combine
import MeeshySDK

/// **Où en est l'envoi des médias de chaque publication** (#26958), de 0 à 1,
/// par `clientMutationId`. En mémoire seulement : la file garde les points de
/// reprise, et la valeur revient au premier octet qui repart.
@MainActor
final class PublicationUploadProgressStore: ObservableObject {
    static let shared = PublicationUploadProgressStore()

    @Published private(set) var fractions: [String: Double] = [:]

    init() {}

    nonisolated deinit {}

    func note(_ fraction: Double, for publicationId: String) {
        guard fractions[publicationId] != fraction else { return }
        fractions[publicationId] = fraction
    }

    func finish(_ publicationId: String) {
        guard fractions[publicationId] != nil else { return }
        fractions[publicationId] = nil
    }
}

/// La part envoyée d'une publication à plusieurs médias : les fichiers déjà
/// montés lors d'une tentative passée comptent, sinon la barre repartirait de
/// zéro à chaque reprise.
nonisolated struct PublicationUploadMeter: Equatable, Sendable {
    let totalBytes: Int64
    let alreadyUploadedBytes: Int64

    init(fileSizes: [Int64], alreadyUploaded: Set<Int>) {
        totalBytes = fileSizes.reduce(0, +)
        alreadyUploadedBytes = fileSizes.enumerated()
            .filter { alreadyUploaded.contains($0.offset) }
            .reduce(0) { $0 + $1.element }
    }

    init(payload: CreatePostPayload) {
        let sizes = (payload.localMediaPaths ?? []).map { stored -> Int64 in
            let url = URL(fileURLWithPath: OfflineQueue.absoluteMediaPath(forStored: stored))
            return Int64((try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0)
        }
        self.init(fileSizes: sizes, alreadyUploaded: Set((payload.uploadedMedia ?? []).map(\.sourceIndex)))
    }

    /// Au centième : la zone de création montre un pourcentage entier, un pas
    /// plus fin la ferait se redessiner pour rien.
    func fraction(sent: Int64) -> Double {
        guard totalBytes > 0 else { return 0 }
        let part = Double(alreadyUploadedBytes + sent) / Double(totalBytes)
        return (min(1, max(0, part)) * 100).rounded(.down) / 100
    }
}

nonisolated extension PublicationUploadProgressStore {
    /// Relaie les octets d'un téléverseur jusqu'à l'écran ; l'abonnement
    /// s'arrête quand le jeton rendu disparaît.
    static func follow(_ progress: AnyPublisher<UploadQueueProgress, Never>, publicationId: String,
                       meter: PublicationUploadMeter) -> AnyCancellable {
        progress
            .map { queue in meter.fraction(sent: queue.files.reduce(0) { $0 + $1.bytesUploaded }) }
            .removeDuplicates()
            .receive(on: DispatchQueue.main)
            .sink { fraction in
                MainActor.assumeIsolated { shared.note(fraction, for: publicationId) }
            }
    }
}
