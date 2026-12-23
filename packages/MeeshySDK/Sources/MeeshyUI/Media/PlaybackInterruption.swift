import Combine

/// **L'hôte réclame l'audio pour lui seul, le temps d'une interruption.**
///
/// La raison est opaque au SDK (côté app : un appel qui sonne ou se tient).
/// Les lecteurs qui ont une TIMELINE — le canvas d'une story et le compte à
/// rebours de sa slide — s'y GÈLENT pendant l'interruption et reprennent en
/// place à sa fin, sans saut ni slide perdue sous la vue qui les recouvre.
///
/// Un état et non une notification : un lecteur monté PENDANT l'interruption
/// doit la voir, pas seulement ceux qui écoutaient à son début.
///
/// Plusieurs hôtes peuvent la tenir à la fois (un appel qui sonne au-dessus
/// d'une feuille) : elle ne finit que quand le DERNIER la rend.
@MainActor
public final class PlaybackInterruption: ObservableObject {
    nonisolated deinit {}
    public static let shared = PlaybackInterruption()

    @Published public private(set) var isActive = false

    private var holders: Set<String> = []

    public init() {}

    public func begin(by holder: String = "host") {
        holders.insert(holder)
        settle()
    }

    public func end(by holder: String = "host") {
        holders.remove(holder)
        settle()
    }

    private func settle() {
        let held = !holders.isEmpty
        guard isActive != held else { return }
        isActive = held
    }
}
