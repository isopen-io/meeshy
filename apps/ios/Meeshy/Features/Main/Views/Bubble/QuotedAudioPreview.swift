import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// **L'aperçu d'un vocal CITÉ** (#8230) — un bouton de lecture dans son anneau
/// d'avancement (K09, #21526) et un motif d'onde figé, dans une capsule.
///
/// Une citation d'image montrait l'image, une citation de vocal ne montrait
/// qu'un glyphe dans la bulle et RIEN dans la rangée plate : l'audio cité n'y
/// avait aucune zone média atteignable au doigt. Cette capsule EST cette zone
/// dans les deux peaux ; le geste est posé par la peau qui l'héberge (une zone
/// = un site, loi des zones), jamais ici.
///
/// **Elle JOUE sur place depuis #8320**: le
/// geste de la peau lance l'audio cité par le lecteur PARTAGÉ
/// (`ConversationAudioCoordinator`), et la capsule en montre l'état — le
/// glyphe passe à la pause pendant la lecture, et l'onde se remplit à mesure
/// que l'audio avance. Elle n'écoute le coordinateur que par une projection
/// filtrée sur SON message (`playbackMessageId`) : les citations voisines ne
/// se redessinent pas au rythme de la lecture d'une seule (aucun
/// `@ObservedObject` sur le singleton, § Zero Unnecessary Re-render).
///
/// La cible fait 44 pt de haut (dimension 5) : la capsule dessinée en fait 30,
/// son cadre de toucher porte le reste.
///
/// La durée n'y est pas répétée : la ligne de détails voisine (« 0:42 ·
/// 60 Ko ») la dit déjà, depuis la règle partagée qui la retient pour un
/// média protégé.
///
/// Décorative pour VoiceOver : la peau nomme la zone (« Écouter le message
/// cité »), et la rangée l'offre en action nommée.
///
/// **Elle prend la FORME de l'audio cité** (#21694, `AudioKindPresentation.track`) :
/// l'onde et son anneau pour un vocal, un spectre figé à la palette des
/// fréquences (anneau gardé, même loi que la bulle) pour un talkie, une capsule
/// remplie sans anneau pour un fichier son. Ni le nom ni la durée n'y sont
/// redits : le texte cité (« 🎵 nom.mp3 », « 📻 Talkie ») et la ligne de détails
/// les portent déjà.
struct QuotedAudioPreview: View, Equatable {
    let tint: Color
    /// Vrai quand la zone média est ARMÉE : le bouton de lecture promet une
    /// action, il ne se dessine que si elle existe (loi 4 — un contrôle
    /// existe s'il a un effet). Sinon le glyphe dit le genre, pas l'action.
    let showsPlayGlyph: Bool
    /// Le message cité dont la capsule suit la lecture — `nil` quand la zone
    /// n'est pas armée : rien à suivre, aucun abonnement.
    let playbackMessageId: String?
    /// La nature de l'audio cité, `nil` pour un vocal ou une nature retenue.
    let audioKind: AudioKind?
    private let bars: [CGFloat]
    private let playback: AnyPublisher<QuotedAudioPlaybackState?, Never>

    @State private var state: QuotedAudioPlaybackState?
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.layoutDirection) private var layoutDirection

    init(seed: String, tint: Color, showsPlayGlyph: Bool, playbackMessageId: String? = nil,
         audioKind: AudioKind? = nil, coordinator: ConversationAudioCoordinator = .shared) {
        self.tint = tint
        self.audioKind = audioKind
        self.showsPlayGlyph = showsPlayGlyph
        self.playbackMessageId = showsPlayGlyph ? playbackMessageId : nil
        self.bars = QuotedReplyPresentation.quotedAudioBars(seed: seed)
        self.playback = QuotedAudioPlaybackState.publisher(
            messageId: showsPlayGlyph ? playbackMessageId : nil,
            coordinator: coordinator
        )
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.tint == rhs.tint
            && lhs.showsPlayGlyph == rhs.showsPlayGlyph
            && lhs.playbackMessageId == rhs.playbackMessageId
            && lhs.audioKind == rhs.audioKind
            && lhs.bars == rhs.bars
    }

    private static let barWidth: CGFloat = 2.5
    private static let barMaxHeight: CGFloat = 18
    static let minimumTapHeight: CGFloat = 44

    /// Le disque que l'anneau d'avancement entoure (#21526) : avec la recette,
    /// un anneau de 26 pt qui tient dans la capsule de 30.
    static let glyphDiscDiameter: Double = 20
    /// La capsule d'un fichier son cité : la largeur de l'onde qu'elle remplace.
    static let capsuleSize = CGSize(width: 72, height: 8)

    private var track: AudioKindPresentation.Track { AudioKindPresentation.track(for: audioKind) }

    /// Armée, la zone montre lecture / pause en glyphe PLEIN dans son anneau :
    /// un glyphe cerclé doublerait le cercle de l'anneau. Sinon le glyphe dit le
    /// genre, sans anneau.
    @ViewBuilder
    private var glyph: some View {
        if showsPlayGlyph {
            let ring = AudioProgressRingRecipe.resolve(discDiameter: Self.glyphDiscDiameter)
            ZStack {
                if AudioKindPresentation.Ornaments.of(track).showsPlaybackRing {
                    MeeshyProgressRing(
                        progress: progress, label: nil, diameter: CGFloat(ring.ringDiameter),
                        tint: .solid(tint), showsPercent: false, tone: .theme
                    )
                    .rotationEffect(.degrees(AudioWaveformChipLaw.ringRotationDegrees))
                }
                Image(systemName: state?.isPlaying == true ? "pause.fill" : "play.fill")
                    .font(MeeshyFont.relative(MeeshyIconSize.xxs, weight: .bold))
                    .foregroundStyle(tint)
            }
        } else {
            Image(systemName: "waveform")
                .font(MeeshyFont.relative(MeeshyIconSize.lg, weight: .bold))
                .foregroundStyle(tint)
        }
    }

    private var progress: Double { state?.progress ?? 0 }

    @ViewBuilder
    private var form: some View {
        switch track {
        case .waveform:
            HStack(alignment: .center, spacing: MeeshySpacing.xxs) {
                ForEach(bars.indices, id: \.self) { index in
                    Capsule()
                        .fill(tint.opacity(Double(index) / Double(max(bars.count, 1)) < progress ? 1 : 0.55))
                        .frame(width: Self.barWidth, height: max(4, bars[index] * Self.barMaxHeight))
                }
            }
        case .spectrum:
            AudioSpectrumBars(bars: bars.map { Float($0) }, isDark: colorScheme == .dark)
                .frame(width: CGFloat(bars.count) * (Self.barWidth + 2), height: Self.barMaxHeight)
        case .progressCapsule:
            AudioProgressCapsule(width: Self.capsuleSize.width, fraction: progress, playedColor: tint,
                                 isDark: colorScheme == .dark, isRightToLeft: layoutDirection == .rightToLeft,
                                 height: Self.capsuleSize.height)
        }
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            glyph
            form
        }
        .padding(.horizontal, MeeshySpacing.sm)
        .frame(height: QuotedReplyPresentation.quotedAudioHeight)
        .background(Capsule().fill(tint.opacity(MeeshyOpacity.light)))
        .frame(minHeight: showsPlayGlyph ? Self.minimumTapHeight : nil)
        .contentShape(Rectangle())
        .onReceive(playback) { state = $0 }
        .accessibilityHidden(true)
    }
}

/// L'état de lecture d'UN audio cité, tel que la capsule le montre : joue-t-il,
/// et où en est-il. `nil` ⇒ ce n'est pas lui que le coordinateur joue.
struct QuotedAudioPlaybackState: Equatable {
    let isPlaying: Bool
    /// Arrondie au cinquantième : l'onde n'a que 18 barres, une précision plus
    /// fine redessinerait la citation à chaque tic du moteur pour rien.
    let progress: Double

    static let progressStep: Double = AudioProgressRingRecipe.progressStep

    static func quantized(_ progress: Double) -> Double {
        AudioProgressRingRecipe.quantized(progress)
    }

    /// La projection du coordinateur PARTAGÉ sur le seul message cité. Tant
    /// que ce n'est pas lui qui joue, la chaîne n'émet qu'un `nil` — le tic à
    /// 20 Hz du moteur n'atteint que la citation qui joue.
    static func publisher(messageId: String?, coordinator: ConversationAudioCoordinator) -> AnyPublisher<QuotedAudioPlaybackState?, Never> {
        guard let messageId else { return Just(nil).eraseToAnyPublisher() }
        let isPlaying = coordinator.$isPlaying
        let progress = coordinator.$progress
        return coordinator.$activeContext
            .map { $0?.messageId == messageId }
            .removeDuplicates()
            .map { isActive -> AnyPublisher<QuotedAudioPlaybackState?, Never> in
                guard isActive else { return Just(nil).eraseToAnyPublisher() }
                return isPlaying
                    .combineLatest(progress)
                    .map { QuotedAudioPlaybackState(isPlaying: $0, progress: quantized($1)) }
                    .eraseToAnyPublisher()
            }
            .switchToLatest()
            .removeDuplicates()
            .eraseToAnyPublisher()
    }
}
