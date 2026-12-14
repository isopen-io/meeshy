import CoreLocation
import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Ce que les Instants en direct suivent, par expéditeur (#23813, #23815)

/// Nomme une position : « Alfama, Lisbonne ».
nonisolated protocol LivePlaceNaming: Sendable {
    func placeName(latitude: Double, longitude: Double) async -> String?
}

/// Le géocodeur du système, à la maille d'une position exacte : le quartier et la ville.
nonisolated struct SystemLivePlaceNamer: LivePlaceNaming {
    func placeName(latitude: Double, longitude: Double) async -> String? {
        let location = CLLocation(latitude: latitude, longitude: longitude)
        guard let placemark = try? await CLGeocoder().reverseGeocodeLocation(location).first else { return nil }
        let named = [placemark.subLocality, placemark.locality ?? placemark.administrativeArea]
            .compactMap { $0 }.filter { !$0.isEmpty }
        return named.isEmpty ? nil : named.joined(separator: ", ")
    }
}

/// **L'état de chaque expéditeur qui partage sa position en direct dans la conversation**, tel que ses
/// Instants en direct le montrent : sa position, le lieu où il est, son téléphone.
///
/// Il ne sait rien de plus que ce que le partage montre déjà à la conversation : un partage expiré ou arrêté
/// retire l'état, et une conversation chiffrée de bout en bout n'en a aucun (#13365). Le lieu se nomme une
/// fois par déplacement de plus de `renameDistance` mètres : le géocodeur du système ne se sollicite pas à
/// chaque relevé.
@MainActor
final class LiveSenderStates: ObservableObject {
    static let renameDistance: Double = 250

    @Published private(set) var states: [String: StickerSenderState] = [:]

    private struct Named {
        let latitude: Double
        let longitude: Double
        let place: String
    }

    private var named: [String: Named] = [:]
    private var naming: Set<String> = []
    private let namer: LivePlaceNaming

    init(namer: LivePlaceNaming = SystemLivePlaceNamer()) {
        self.namer = namer
    }

    nonisolated deinit {}

    /// Les partages en cours de la conversation remplacent ceux d'avant.
    func update(_ sessions: [ActiveLiveLocation], isEndToEnd: Bool, now: Date = Date()) {
        let live = isEndToEnd ? [] : sessions.filter { $0.expiresAt > now }
        let next = Dictionary(live.map { ($0.userId, state(of: $0)) }, uniquingKeysWith: { _, last in last })
        if next != states { states = next }
        named = named.filter { next[$0.key] != nil }
        live.forEach(nameIfMoved)
    }

    private func state(of session: ActiveLiveLocation) -> StickerSenderState {
        StickerSenderState(latitude: session.latitude, longitude: session.longitude,
                           place: named[session.userId]?.place, device: session.device)
    }

    private func nameIfMoved(_ session: ActiveLiveLocation) {
        guard !naming.contains(session.userId) else { return }
        if let known = named[session.userId],
           Self.distance(known.latitude, known.longitude, session.latitude, session.longitude) < Self.renameDistance {
            return
        }
        naming.insert(session.userId)
        let (userId, latitude, longitude) = (session.userId, session.latitude, session.longitude)
        Task { [weak self, namer] in
            let place = await namer.placeName(latitude: latitude, longitude: longitude)
            self?.didName(userId: userId, latitude: latitude, longitude: longitude, place: place)
        }
    }

    private func didName(userId: String, latitude: Double, longitude: Double, place: String?) {
        naming.remove(userId)
        guard let place, let current = states[userId] else { return }
        named[userId] = Named(latitude: latitude, longitude: longitude, place: place)
        states[userId] = StickerSenderState(latitude: current.latitude, longitude: current.longitude,
                                            place: place, device: current.device)
    }

    private static func distance(_ fromLatitude: Double, _ fromLongitude: Double,
                                 _ toLatitude: Double, _ toLongitude: Double) -> Double {
        CLLocation(latitude: fromLatitude, longitude: fromLongitude)
            .distance(from: CLLocation(latitude: toLatitude, longitude: toLongitude))
    }

    /// Un dessin d'Instant SUIT-il son expéditeur ? Parti en direct, et portant une donnée que le partage écrit.
    static func follows(_ vivant: StickerVivant, slots: [String: String]) -> Bool {
        guard let live = StickerLive.of(slots), live.datum == vivant.livable else { return false }
        return !StickerLive.following(in: vivant.data).isEmpty
    }
}

// MARK: - L'hôte : la conversation pose le registre au-dessus de ses bulles

private struct LiveSenderStatesKey: EnvironmentKey {
    static let defaultValue: LiveSenderStates? = nil
}

extension EnvironmentValues {
    var liveSenderStates: LiveSenderStates? {
        get { self[LiveSenderStatesKey.self] }
        set { self[LiveSenderStatesKey.self] = newValue }
    }
}

/// Le registre vit le temps de la conversation, et suit ses partages en direct.
struct LiveSenderStatesHost: ViewModifier {
    let sessions: [ActiveLiveLocation]
    let isEndToEnd: Bool
    @StateObject private var store = LiveSenderStates()

    func body(content: Content) -> some View {
        content
            .environment(\.liveSenderStates, store)
            .task(id: Self.key(sessions, isEndToEnd: isEndToEnd)) {
                store.update(sessions, isEndToEnd: isEndToEnd)
            }
    }

    /// Ce qui change quand un partage commence, bouge, s'arrête ou que le téléphone change.
    static func key(_ sessions: [ActiveLiveLocation], isEndToEnd: Bool) -> String {
        let parts = sessions.map { session in
            "\(session.userId)@\(session.latitude),\(session.longitude)#\(session.expiresAt.timeIntervalSince1970)"
                + "|\(session.device?.battery ?? -1)\(session.device?.charging == true ? "+" : "")"
                + "\(session.device?.network?.rawValue ?? "")"
        }
        return (isEndToEnd ? "e2ee;" : "") + parts.sorted().joined(separator: ";")
    }
}

/// **Un Instant qui suit son expéditeur** : seule cette vue observe le registre, si bien qu'un relevé de
/// position ne réévalue que les Instants en direct, jamais le fil entier.
struct LiveSenderFollow<Content: View>: View {
    @ObservedObject var store: LiveSenderStates
    let senderId: String
    @ViewBuilder let content: Content

    var body: some View {
        content.environment(\.stickerSenderState, store.states[senderId])
    }
}
