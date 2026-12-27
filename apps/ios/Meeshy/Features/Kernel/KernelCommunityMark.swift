import Foundation
import MeeshySDK

/// **Ce qu'« Ajouter au Kernel » garde d'une communauté** (#26059) : son lien et la date, comme une publication. Son nom, son
/// image et sa description se relisent en direct, sous les droits du lecteur.
struct KernelCommunityMark: Equatable, Sendable {
    /// Le genre que portent la feuille et la carte : aucune publication n'est servie sous ce nom.
    static let type = "COMMUNITY"

    let communityId: String
    /// Ce que la feuille en dit, en mémoire : ni l'un ni l'autre n'entre dans le Kernel.
    let name: String
    let about: String?

    init(_ community: MeeshyCommunity) {
        communityId = community.id
        name = community.name
        let line = community.description?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        about = line.isEmpty ? nil : line
    }

    /// Absente sans compte, sans Kernel, et face à un serveur qui ne garde pas les liens.
    @MainActor
    func keepAction(coordinator: MediaSaveCoordinator,
                    isRegistered: Bool = KernelEntryAvailability.accountIsRegistered,
                    kernelAvailable: Bool = KernelEntryAvailability.isAvailable(),
                    keepsLinks: Bool = KernelKeptAvailability.shared.verdict() == .served) -> (@MainActor () -> Void)? {
        guard keepsLinks, KernelEntryAvailability.offersKeep(kernelAvailable: kernelAvailable, isRegistered: isRegistered) else { return nil }
        return { Task { await coordinator.keepInKernel(self) } }
    }
}

extension KernelKeptPreparer {
    static func prepare(_ mark: KernelCommunityMark, account: String?, now: Date = Date()) -> KernelKeptPreparation {
        prepare(link: .community(id: mark.communityId), id: mark.communityId, type: KernelCommunityMark.type, title: mark.name,
                excerpt: mark.about, subject: .community, account: account, now: now)
    }
}
