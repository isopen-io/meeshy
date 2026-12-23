import Combine
import SwiftUI
import MeeshySDK

// MARK: - La durée d'un média, quand elle sert

/// **Le signal « les durées se montrent »** (#26102). Un hôte qui défile le
/// pose sur ses rangées et y écrit quand la fenêtre s'ouvre et se ferme ; le SDK
/// ne sait ni ce qui défile ni combien de temps elle dure. Seule la feuille qui
/// écrit la durée l'observe : la rangée ne se redessine pas.
public final class MediaDurationReveal: ObservableObject {
    // iOS 26.1 : deinit synthétisée isolée, démontage hors tâche.
    nonisolated deinit {}

    @Published public private(set) var isRevealed = false

    public init() {}

    public func set(_ revealed: Bool) {
        guard revealed != isRevealed else { return }
        isRevealed = revealed
    }
}

private struct MediaDurationRevealKey: EnvironmentKey {
    static let defaultValue: MediaDurationReveal? = nil
}

public extension EnvironmentValues {
    /// Posé par un fil sur ses rangées ; `nil` (partout ailleurs) ⇒ les durées
    /// sont toujours écrites.
    var mediaDurationReveal: MediaDurationReveal? {
        get { self[MediaDurationRevealKey.self] }
        set { self[MediaDurationRevealKey.self] = newValue }
    }
}

public nonisolated enum MediaDurationRevealLaw {
    /// Pendant le défilement du fil, ou pendant la lecture de CE média.
    public static func isShown(revealed: Bool, isPlaying: Bool) -> Bool {
        revealed || isPlaying
    }
}

public extension View {
    /// Une durée de média : elle garde sa place et ne change que d'opacité, la
    /// mise en page ne bouge donc jamais.
    func revealedMediaDuration(isPlaying: Bool) -> some View {
        modifier(MediaDurationRevealed(isPlaying: isPlaying))
    }
}

private struct MediaDurationRevealed: ViewModifier {
    let isPlaying: Bool
    @Environment(\.mediaDurationReveal) private var reveal

    @ViewBuilder
    func body(content: Content) -> some View {
        if let reveal {
            MediaDurationRevealedLeaf(reveal: reveal, isPlaying: isPlaying, content: content)
        } else {
            content
        }
    }
}

private struct MediaDurationRevealedLeaf<Content: View>: View {
    @ObservedObject var reveal: MediaDurationReveal
    let isPlaying: Bool
    let content: Content

    var body: some View {
        let isShown = MediaDurationRevealLaw.isShown(revealed: reveal.isRevealed, isPlaying: isPlaying)
        content
            .opacity(isShown ? 1 : 0)
            .meeshyMotion(.rise, value: isShown)
    }
}

// MARK: - Le badge de durée d'une vidéo

/// La durée en bas, au début de ligne : le coin opposé reste au pied de la bulle
/// (heure d'envoi, état de remise). Ne prend aucun toucher.
struct MediaDurationBadge: View {
    let text: String
    var isPlaying: Bool = false

    var body: some View {
        VStack {
            Spacer()
            HStack {
                Text(text)
                    .meeshyScaledFont(MeeshyFont.captionSize, weight: .semibold, design: .monospaced)
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, MeeshySpacing.xs)
                    .padding(.vertical, MeeshySpacing.xxs)
                    .background(Capsule().fill(Color.black.opacity(0.6)))
                Spacer()
            }
            .padding(.leading, MeeshySpacing.xs)
            .padding(.bottom, MeeshySpacing.xs)
        }
        .allowsHitTesting(false)
        .revealedMediaDuration(isPlaying: isPlaying)
    }
}
