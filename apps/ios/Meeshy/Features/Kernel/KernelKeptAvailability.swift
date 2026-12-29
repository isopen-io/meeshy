import Combine
import Foundation
import MeeshySDK
import os
import SwiftUI
import UIKit

/// **Ce serveur sait-il garder un message ?** (#26055) — appris de l'état du coffre (`KernelStatus.keepsMessages`), jamais
/// demandé pendant qu'un menu s'ouvre. Clé = l'origine du serveur, comme `GatewayCapabilityMemory` : un autre n'en
/// hérite pas. Une absence expire, pour qu'un serveur mis à jour depuis soit revu ; tant qu'on ne sait pas, l'entrée
/// « garder un message » est ABSENTE.
nonisolated final class KernelKeptAvailability: Sendable {
    static let shared = KernelKeptAvailability(defaults: sharedDefaults(environment: ProcessInfo.processInfo.environment))
    static let absenceLifetime: TimeInterval = 6 * 3600
    private static let storageKey = "meeshy.kernel.keptFolder.v1"

    private struct Entry: Codable {
        let isServed: Bool
        let at: Date
    }

    private struct Store {
        let defaults: UserDefaults
        var entries: [String: Entry]
    }

    private let store: OSAllocatedUnfairLock<Store>
    private let now: @Sendable () -> Date

    init(defaults: UserDefaults = .standard, now: @escaping @Sendable () -> Date = { Date() }) {
        let entries = defaults.data(forKey: Self.storageKey)
            .flatMap { try? JSONDecoder().decode([String: Entry].self, from: $0) } ?? [:]
        store = OSAllocatedUnfairLock(uncheckedState: Store(defaults: defaults, entries: entries))
        self.now = now
    }

    /// Une suite de tests vit dans l'app installée : l'état sans dossier d'un de ses doubles y restait six heures, et
    /// « Ajouter au Kernel » d'un message disparaissait de l'app à la main. Ses lectures vont à part.
    static func sharedDefaults(environment: [String: String]) -> UserDefaults {
        guard AppDatabase.runsUnderTestHarness(environment: environment) else { return .standard }
        return UserDefaults(suiteName: "meeshy.kernel.keptFolder.tests") ?? .standard
    }

    func verdict(origin: String = GatewayCapabilityMemory.currentOrigin) -> GatewayCapabilityVerdict {
        guard let entry = store.withLockUnchecked({ $0.entries[origin] }) else { return .unknown }
        guard !entry.isServed else { return .served }
        return now().timeIntervalSince(entry.at) < Self.absenceLifetime ? .absent : .unknown
    }

    /// Le serveur le dit dans tous les états, sans coffre compris ; un serveur qui se tait est plus ancien.
    func learn(_ status: KernelStatus, origin: String = GatewayCapabilityMemory.currentOrigin) {
        let isServed = status.keepsMessages
        guard !isServed || verdict(origin: origin) != .served else { return }
        let entry = Entry(isServed: isServed, at: now())
        store.withLockUnchecked { store in
            store.entries[origin] = entry
            if let encoded = try? JSONEncoder().encode(store.entries) { store.defaults.set(encoded, forKey: Self.storageKey) }
        }
    }

    /// À l'ouverture d'une conversation : l'état du coffre se lit une fois si l'on ne sait pas encore, pour que
    /// l'entrée soit là au premier appui long. Le Kernel lui-même peut n'être pas connu : tant que personne n'a ouvert ses
    /// réglages, cette lecture l'apprend aussi. Jamais pour un invité, ni sur un serveur connu pour ne pas l'avoir.
    @MainActor
    func learnIfUnknown(isRegistered: Bool, kernel: GatewayCapabilityVerdict = KernelEntryAvailability.known(),
                        origin: String = GatewayCapabilityMemory.currentOrigin,
                        readStatus: @MainActor () async -> KernelStatus? = { try? await KernelService.shared.status() }) async {
        guard KernelEntryAvailability.offersKeep(kernelAvailable: kernel != .absent, isRegistered: isRegistered),
              kernel == .unknown || verdict(origin: origin) == .unknown, let status = await readStatus() else { return }
        learn(status, origin: origin)
    }
}

/// Posé une fois à la racine : une publication se garde depuis le fil, un réel ou une story, sans qu'aucune conversation ait
/// été ouverte. Le serveur s'apprend donc dès qu'un compte est là, et tant qu'il reste inconnu, au retour du réseau ou de
/// l'app : une lecture manquée hors ligne laissait « Ajouter au Kernel » absent jusqu'à la relance.
struct KernelKeptLearner: ViewModifier {
    /// Le profil, pas le seul compte : c'est lui qui dit si le compte est inscrit.
    @State private var occasions = Self.occasions(
        accounts: AuthManager.shared.$currentUser.map { $0?.id }.removeDuplicates().eraseToAnyPublisher(), network: NetworkMonitor.shared)

    /// Un lancement en réunit plusieurs : une seule question part.
    static func occasions(accounts: AnyPublisher<String?, Never>, network: any NetworkMonitorProviding, center: NotificationCenter = .default,
                          settle: RunLoop.SchedulerTimeType.Stride = .milliseconds(300)) -> AnyPublisher<Void, Never> {
        Publishers.Merge3(
            accounts.filter { $0 != nil }.map { _ in },
            // Livré hors du fil principal.
            network.isOfflinePublisher.receive(on: RunLoop.main).filter { !$0 }.map { _ in },
            center.publisher(for: UIApplication.didBecomeActiveNotification).map { _ in }
        )
        .debounce(for: settle, scheduler: RunLoop.main)
        .eraseToAnyPublisher()
    }

    func body(content: Content) -> some View {
        content.onReceive(occasions) {
            Task { await KernelKeptAvailability.shared.learnIfUnknown(isRegistered: KernelEntryAvailability.accountIsRegistered) }
        }
    }
}
