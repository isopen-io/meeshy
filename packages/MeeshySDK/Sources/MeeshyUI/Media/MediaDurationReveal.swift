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

// MARK: - La pastille de durée d'une vidéo

/// **La durée d'une vidéo, la même sur toutes les vignettes** (#26894) : bulle, fil, médias d'une conversation, pellicule,
/// Kernel. Le triangle dit « vidéo » là où la vignette ne porte pas de bouton de lecture. Une vidéo sans durée connue
/// garde son triangle. L'hôte la pose en bas, au début de ligne, à `MediaDurationPill.inset` du bord.
public struct MediaDurationPill: View, Equatable {
    public nonisolated static let inset: CGFloat = MeeshySpacing.xs

    private let text: String?

    public init(text: String?) {
        self.text = text
    }

    public init(seconds: Double?) {
        self.init(text: Self.label(seconds: seconds))
    }

    public nonisolated static func label(seconds: Double?) -> String? {
        guard let seconds, seconds.isFinite, seconds > 0 else { return nil }
        return MediaFormat.duration(seconds)
    }

    public nonisolated static func == (lhs: MediaDurationPill, rhs: MediaDurationPill) -> Bool { lhs.text == rhs.text }

    public var body: some View {
        HStack(spacing: MeeshySpacing.xxs) {
            Image(systemName: "play.fill")
            if let text { Text(text).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6) }
        }
        .font(.caption2.weight(.semibold))
        .foregroundStyle(MeeshyColors.mediaChromeForeground)
        .padding(.horizontal, MeeshySpacing.xsPlus)
        .padding(.vertical, MeeshySpacing.xxs)
        .background(Capsule().fill(MeeshyColors.mediaScrim))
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
                MediaDurationPill(text: text)
                Spacer()
            }
            .padding(.leading, MediaDurationPill.inset)
            .padding(.bottom, MediaDurationPill.inset)
        }
        .allowsHitTesting(false)
        .revealedMediaDuration(isPlaying: isPlaying)
    }
}
