import SwiftUI

/// **« Réduire les animations », lu d'un seul geste** : le réglage du système
/// OU la préférence de l'app (`meeshyForceReduceMotion`). Une vue qui doit
/// DÉCIDER sous réduction déclare `@MeeshyReduceMotion private var reduceMotion`
/// au lieu de ne lire que la moitié système.
@propertyWrapper
public struct MeeshyReduceMotion: DynamicProperty {
    @Environment(\.accessibilityReduceMotion) private var system
    @Environment(\.meeshyForceReduceMotion) private var forced

    public init() {}

    public var wrappedValue: Bool {
        MeeshyMotion.shouldReduce(system: system, userForced: forced)
    }
}

public extension MeeshyMotion {
    /// L'animation d'un DÉPLACEMENT (défilement, cadrage, glissé qui se range) :
    /// le ressort du jeton, et rien sous réduction. Le fondu court de
    /// `animation(_:reduce:)` convient à ce qui paraît ; appliqué à une
    /// position, il ferait encore glisser l'écran.
    nonisolated static func displacement(_ token: MeeshyMotionToken, reduce: Bool) -> Animation? {
        reduce ? nil : animation(token, reduce: false)
    }
}

/// Joue un DÉPLACEMENT déclenché par du code (défilement programmé, glissé qui
/// se range) : le ressort du jeton, un changement sec sous réduction.
public func meeshyWithDisplacement<Result>(
    _ token: MeeshyMotionToken,
    reduceMotion: Bool,
    _ body: () throws -> Result
) rethrows -> Result {
    try meeshyWithAnimation(
        MeeshyMotion.displacement(token, reduce: false),
        reduced: MeeshyMotion.displacement(token, reduce: true),
        reduceMotion: reduceMotion,
        body
    )
}
