import MeeshySDK
import MeeshyUI
import SwiftUI

/// Le battement figé d'une scène : une photo, un aperçu.
private struct KernelSceneBeatKey: EnvironmentKey {
    static let defaultValue: Int? = nil
}

extension EnvironmentValues {
    var kernelSceneBeat: Int? {
        get { self[KernelSceneBeatKey.self] }
        set { self[KernelSceneBeatKey.self] = newValue }
    }
}

/// Joue une scène battement par battement. L'horloge n'existe que pour la page que l'on regarde, app au premier plan :
/// ailleurs, aucune tâche ne tourne. Animations réduites : le dernier battement, qui raconte tout, sans mouvement.
struct KernelScenePlayer<Scene: View>: View {
    let beats: Int
    let isCurrent: Bool
    @ViewBuilder let scene: (Int) -> Scene

    @State private var beat = 0
    @Environment(\.kernelSceneBeat) private var frozenBeat
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    private var isPlaying: Bool {
        frozenBeat == nil && KernelSceneClock.plays(isCurrent: isCurrent, isActive: scenePhase == .active, reduceMotion: reduceMotion)
    }

    private var shownBeat: Int {
        if let frozenBeat { return min(frozenBeat, beats - 1) }
        return reduceMotion ? KernelSceneClock.firstBeat(of: beats, reduceMotion: true) : beat
    }

    var body: some View {
        KernelSceneCanvas { scene(shownBeat) }
            .task(id: isPlaying) { await play() }
    }

    private func play() async {
        guard isPlaying else { return }
        beat = KernelSceneClock.firstBeat(of: beats, reduceMotion: false)
        while true {
            guard await KernelSceneClock.waited(KernelSceneClock.hold(on: beat, of: beats)) else { return }
            meeshyWithMotion(.travel, reduceMotion: false) { beat = KernelSceneClock.next(after: beat, of: beats) }
        }
    }
}

/// La toile d'une scène : dessinée une fois à 320 × 250, mise à l'échelle de la place reçue. Son texte suit la toile,
/// pas la taille de texte du téléphone : le titre et la phrase, eux, la suivent.
private struct KernelSceneCanvas<Content: View>: View {
    static var size: CGSize { CGSize(width: 320, height: 250) }
    @ViewBuilder let content: () -> Content

    var body: some View {
        GeometryReader { proxy in
            let scale = min(proxy.size.width / Self.size.width, proxy.size.height / Self.size.height)
            content()
                .dynamicTypeSize(.large)
                .frame(width: Self.size.width, height: Self.size.height)
                .scaleEffect(scale)
                .position(x: proxy.size.width / 2, y: proxy.size.height / 2)
        }
    }
}

/// Le coffre : quatre cases derrière une porte qui pivote. Le même dessin sert la présentation, la création et l'arrivée.
struct KernelVaultArt: View {
    var side: CGFloat = 160
    /// Les cases déjà remplies, dans l'ordre de `KernelCategory`.
    var filled: Int = KernelCategory.allCases.count
    var isClosed = true
    var symbol = "lock.fill"
    /// La porte à mi-course, de 0 à 1 (#26080) ; `isClosed` seul sinon.
    var openness: Double?
    /// La case « Conversations », dès que ce serveur sait garder un message : jamais une case vide.
    var holdsConversations = false

    static func slotOffset(_ index: Int, side: CGFloat) -> CGSize {
        CGSize(width: (index.isMultiple(of: 2) ? -1 : 1) * side * 0.19, height: (index < 2 ? -1 : 1) * side * 0.19)
    }

    static let perspective: CGFloat = 0.45
    static let corner: CGFloat = 0.26

    /// Ce que la porte qui pivote dépasse, au plus, en haut comme en bas du coffre.
    static func overhang(side: CGFloat) -> CGFloat { side * 0.28 }

    private var swing: Double { openness ?? (isClosed ? 0 : 1) }

    var body: some View {
        ZStack {
            shell(LinearGradient(colors: [MeeshyColors.indigo800, MeeshyColors.indigo950], startPoint: .top, endPoint: .bottom))
            ForEach(Array(KernelCategory.allCases.enumerated()), id: \.offset) { index, category in
                slot(category, isFilled: index < filled).offset(Self.slotOffset(index, side: side))
            }
            // Au croisement des quatre dossiers : un message y range son texte, ses pièces vont dans les leurs.
            if holdsConversations { KernelKeptDisc(kind: .message, side: side) }
            door.rotation3DEffect(.degrees(-108 * swing), axis: (x: 0, y: 1, z: 0), anchor: .leading, perspective: Self.perspective)
        }
        .frame(width: side, height: side)
    }

    private func shell(_ fill: LinearGradient) -> some View {
        MeeshyRadius.card(side * Self.corner).fill(fill)
            .overlay(MeeshyRadius.card(side * Self.corner).strokeBorder(MeeshyColors.indigo300.opacity(0.55), lineWidth: side * 0.014))
    }

    private func slot(_ category: KernelCategory, isFilled: Bool) -> some View {
        MeeshyRadius.card(side * 0.09)
            .fill(isFilled ? KernelCategoryLabel.tint(category) : Color.white.opacity(0.08))
            .overlay {
                if isFilled {
                    Image(systemName: KernelCategoryLabel.icon(category)).font(MeeshyFont.relative(side * 0.14, weight: .semibold)).foregroundStyle(.white)
                }
            }
            .frame(width: side * 0.32, height: side * 0.32)
    }

    private var door: some View {
        shell(LinearGradient(colors: [MeeshyColors.indigo400.opacity(0.86), MeeshyColors.indigo700.opacity(0.9)],
                             startPoint: .topLeading, endPoint: .bottomTrailing))
            .overlay {
                Circle().fill(.white)
                    .frame(width: side * 0.4, height: side * 0.4)
                    .overlay(Image(systemName: symbol).font(MeeshyFont.relative(side * 0.18, weight: .bold)).foregroundStyle(MeeshyColors.indigo600))
                    .opacity(1 - min(1, swing * 1.6))
            }
    }
}

/// Ce qui se garde entier ou par son lien : un rond, au centre du coffre.
struct KernelKeptDisc: View {
    let kind: KernelIntroKind
    let side: CGFloat

    var body: some View {
        Circle().fill(kind.tint)
            .overlay(Circle().strokeBorder(MeeshyColors.indigo950, lineWidth: side * 0.02))
            .overlay(Image(systemName: kind.symbol).font(MeeshyFont.relative(side * 0.11, weight: .semibold)).foregroundStyle(.white))
            .frame(width: side * 0.27, height: side * 0.27)
    }
}
