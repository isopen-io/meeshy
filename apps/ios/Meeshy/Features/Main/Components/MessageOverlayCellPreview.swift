import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La face de l'aperçu se lit au mode de lecture du fil

/// **L'aperçu d'appui long d'un message suit le mode de lecture de la
/// conversation, Focal compris** (#11208, décision #11204).
///
/// La décision supplante la directive du 2026-08-23 (« en Focal, afficher le
/// message normal »), dont le grief était la CAPTURE de la cellule Focal : ses
/// pixels, bornés au cadre de la cellule, tranchaient l'identité et la méta
/// posées à cheval sur lui. L'aperçu ne capture plus rien — il rend la rangée
/// du fil elle-même, entière. En Script et en Focal, c'est la rangée plate ; en
/// Bulles, en Rivière et dans le Résumé, la bulle — en Rivière, celle du
/// couloir, que l'hôte remet (`RiverOverlayFace`, #12630).
enum MessageOverlayPreviewKind: Equatable {
    case flatRow
    case bubble

    static func resolve(readingMode: ConversationReadingMode) -> MessageOverlayPreviewKind {
        readingMode.usesFlatRow ? .flatRow : .bubble
    }

    /// La densité de la rangée, celle que la cellule reçoit (`focalRowInput`).
    static func density(for readingMode: ConversationReadingMode) -> FocalRowInput.Density {
        readingMode == .script ? .script : .focal
    }
}

// MARK: - La bulle de la Rivière, remise à l'aperçu (#12630)

/// **Ce que la Rivière remet à l'aperçu de l'appui long** : la bulle pressée
/// telle que son couloir la peint (le contenu résolu par la projection, Prisme
/// compris) et la largeur à laquelle l'aperçu la pose. L'hôte la tient le temps
/// du menu (`ConversationOverlayState.overlayRiverFace`) et la pose dans
/// l'environnement de l'overlay ; hors Rivière, `nil`.
struct RiverOverlayFace: Equatable {
    let content: RiverBubbleContent
    let contentWidth: CGFloat

    var messageId: String { content.bubble.messageId }
}

private struct RiverOverlayFaceKey: EnvironmentKey {
    static let defaultValue: RiverOverlayFace? = nil
}

extension EnvironmentValues {
    var riverOverlayFace: RiverOverlayFace? {
        get { self[RiverOverlayFaceKey.self] }
        set { self[RiverOverlayFaceKey.self] = newValue }
    }
}

// MARK: - La cellule du fil, rendue dans l'aperçu

/// **L'aperçu est la cellule visible elle-même** (#11208). Il rendait une bulle
/// GÉNÉRIQUE reconstruite pour l'occasion — sans citation, ni lien, ni sondage,
/// un lieu dessiné comme un fichier. Il monte désormais les composants du fil :
/// `FocalRow` pour une rangée plate, `ThemedMessageBubble` pour une bulle, avec
/// les mêmes entrées que la cellule.
///
/// La protection reste EN AMONT des deux faces (#8009) : un message à vue
/// unique montre sa forme protégée, jamais son contenu — l'appui long ne
/// consomme pas. Un message flouté, lui, se montre en clair (#18856) : la face
/// est construite sur `Message.unveiledForPreview`.
///
/// Rendu à l'échelle 1 et sans flou : la rangée se pose comme une carte, à
/// `flatRowMargin` des bords de l'écran, son contenu gardant les marges que la
/// rangée porte dans le fil.
struct MessageOverlayCellPreview: View {
    enum Face: Equatable {
        case flatRow(FocalRowInput)
        case bubble(ThemedMessageBubble)
        /// La bulle de la Rivière, telle que son couloir la peint (#12630).
        case river(RiverOverlayFace)

        static func == (lhs: Face, rhs: Face) -> Bool {
            switch (lhs, rhs) {
            case let (.flatRow(left), .flatRow(right)):
                return left == right
            case let (.bubble(left), .bubble(right)):
                return left == right
            case let (.river(left), .river(right)):
                return left == right
            default:
                return false
            }
        }
    }

    /// **La face MONTRÉE** (#12630) : en Rivière, la cellule pressée n'est pas
    /// une `ThemedMessageBubble` mais une `RiverBubbleView` — couleur de
    /// couloir, en-tête d'identité, largeur de couloir. L'hôte de la Rivière la
    /// remet (`riverOverlayFace`) ; elle remplace la bulle du fil pour CE
    /// message, sous ses deux identités (`cid_…` accusé compris). Une rangée
    /// plate reste une rangée plate : la Rivière n'en a pas. Un message flouté
    /// garde la bulle du fil, voile levé : celle du couloir porte le voile (#18856).
    static func displayedFace(_ face: Face, river: RiverOverlayFace?, message: Message) -> Face {
        guard case .bubble = face, let river, !message.holdsBlur,
              river.messageId == message.id || river.messageId == message.clientMessageId else { return face }
        return .river(river)
    }

    /// La rangée plate se pose à 16 pt des bords de l'écran.
    static let flatRowMargin: CGFloat = 16
    /// **La bulle respire aussi : 16 pt de marge** de chaque côté de l'aperçu,
    /// la même que la rangée plate. Collée au bord de sa cellule, elle se lisait
    /// comme coupée dès que le facteur d'échelle la rapprochait de l'écran.
    static let bubbleMargin: CGFloat = flatRowMargin

    let face: Face
    let message: Message
    let isDark: Bool
    let accentHex: String
    /// **Lire un vocal depuis l'aperçu** (#11339) : le bouton du lecteur de la
    /// cellule appelle ici, comme dans le fil. Exclu d'`Equatable`.
    var onPlayAudio: ((String) -> Void)? = nil

    /// Les heures d'une rangée au repos ne se montrent qu'au défilement
    /// (`FocalRevealedTime`) : l'aperçu porte son propre révélé, fermé, comme
    /// la rangée immobile qu'on vient de presser.
    @StateObject private var timestampReveal = FocalTimestampRevealState()
    @Environment(\.riverOverlayFace) private var riverFace

    var body: some View {
        let protection = OverlayPreviewProtection.form(for: message)
        if protection != .clear {
            OverlayProtectedPreview(form: protection, message: message, isDark: isDark, accentHex: accentHex)
                .frame(maxWidth: .infinity, alignment: message.isMe ? .trailing : .leading)
                .padding(.horizontal, Self.flatRowMargin)
        } else {
            faceView
                .environment(\.carouselPresentation, .preview)
        }
    }

    @ViewBuilder
    private var faceView: some View {
        switch Self.displayedFace(face, river: riverFace, message: message) {
        case .flatRow(let input):
            FocalRow(input: input, actions: rowActions)
                .environmentObject(timestampReveal)
                .fixedSize(horizontal: false, vertical: true)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.xl, style: .continuous)
                        .fill(MeeshyColors.backgroundPrimary(isDark: isDark))
                )
                .padding(.horizontal, Self.flatRowMargin)
        case .bubble(let bubble):
            bubble
                .equatable()
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, Self.bubbleMargin)
        case .river(let river):
            // Les 16 pt des bords sont déjà dans le cadre que l'hôte a posé
            // (`RiverPressedCell.windowFrame`) : la bulle a la largeur de ce
            // cadre, et son cadre publié ne remonte pas jusqu'au suivi du fil.
            RiverBubbleView(content: river.content, contentWidth: river.contentWidth, drawsTopSeam: false)
                .equatable()
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
                .transformPreference(MessageFramePreferenceKey.self) { $0 = [:] }
        }
    }

    /// La rangée plate ne reçoit que la lecture (#11339) : le reste de ses
    /// rappels reste vide, l'aperçu n'est pas le fil.
    private var rowActions: FocalRowActions {
        var actions = FocalRowActions()
        actions.onPlayAudio = onPlayAudio
        return actions
    }
}

// MARK: - Le masque de l'aperçu : tout sauf la lecture (#11339)

/// **Le masque posé sur l'aperçu** : il prend chaque toucher HORS des zones de
/// lecture — un toucher y ferme le menu, comme le voile ; un glissement remonte
/// au geste du cluster —, et laisse passer ceux qui tombent DANS une zone
/// jusqu'au lecteur de la cellule. Un tracé pair-impair : le cadre plein, les
/// zones en trous.
struct MessageOverlayPreviewTouchMask: View {
    let holes: [CGRect]
    let onTapOutside: () -> Void

    var body: some View {
        Color.clear
            .contentShape(MessageOverlayPreviewTouchShape(holes: holes), eoFill: true)
            .onTapGesture(perform: onTapOutside)
            .accessibilityHidden(true)
    }
}

nonisolated struct MessageOverlayPreviewTouchShape: Shape {
    let holes: [CGRect]

    func path(in rect: CGRect) -> Path {
        holes.reduce(into: Path(rect)) { path, hole in path.addRect(hole) }
    }
}

// MARK: - La rangée plate se construit une fois par jeu d'entrées

/// **La rangée plate de l'aperçu, mémorisée le temps d'une présentation**
/// (#11208). Le corps de l'overlay se réévalue à chaque image du glissement ;
/// le portillon `.equatable()` protège le RENDU, pas la construction — qui
/// résout la piste audio du Prisme, lit la présence et bâtit une
/// `BubbleContent` (balayage des liens du texte compris). Elle ne se rejoue que
/// si ce que la rangée montre a changé.
///
/// Une classe, et non un `@State` de valeur : la mémoire s'écrit pendant
/// l'évaluation du corps, ce qu'aucun état observé ne permet ; rien ne
/// l'observe, donc l'écrire ne provoque aucun rendu.
final class MessageOverlayFlatRowMemo {
    struct Key: Equatable {
        let messageId: String
        let updatedAt: Date
        let content: String
        let effects: MessageEffectFlags
        let reactionCount: Int
        let translations: [MessageTranslation]
        let served: MessageTranslation?
        let selection: ConversationViewModel.BubbleLanguageSelection?
        var translationOffer: TranslationOffer? = nil
        let transcription: MessageTranscription?
        let translatedAudios: [MessageTranslatedAudio]
        let readingMode: ConversationReadingMode
        let senderStoryRing: StoryRingState
        let senderMoodEmoji: String?
        let isDark: Bool
        let isRightToLeft: Bool
        let availableWidth: CGFloat
    }

    private var stored: (key: Key, row: FocalRowInput)?

    nonisolated deinit {}

    func row(for key: Key, build: () -> FocalRowInput) -> FocalRowInput {
        if let stored, stored.key == key { return stored.row }
        let row = build()
        stored = (key, row)
        return row
    }
}

/// Gate de re-rendu : pendant le glissement (60 fps), le corps de l'overlay se
/// réévalue à chaque image ; les entrées de l'aperçu, elles, ne bougent pas.
extension MessageOverlayCellPreview: @MainActor Equatable {
    static func == (lhs: MessageOverlayCellPreview, rhs: MessageOverlayCellPreview) -> Bool {
        lhs.face == rhs.face
            && lhs.isDark == rhs.isDark
            && lhs.accentHex == rhs.accentHex
            && OverlayPreviewProtection.form(for: lhs.message) == OverlayPreviewProtection.form(for: rhs.message)
    }
}

// MARK: - L'échelle de l'aperçu a un plancher

/// **L'aperçu ne se réduit JAMAIS sous 60 %.** Il se réduisait jusqu'à 40 % :
/// un long message devenait une vignette illisible, alors que l'appui long sert
/// à le lire. Sous le plancher, l'aperçu garde sa lisibilité et se BORNE à la
/// hauteur qui reste : le surplus se parcourt par un défilement interne.
nonisolated enum MessageOverlayPreviewFit {
    static let scaleFloor: CGFloat = 0.6
    /// La hauteur minimale offerte à l'aperçu, quelle que soit la place.
    static let minimumRoom: CGFloat = 60

    struct Result: Equatable {
        /// Le facteur appliqué à l'aperçu, dans `[scaleFloor, 1]`.
        let scale: CGFloat
        /// La hauteur que l'aperçu occupe à l'écran, jamais au-delà de la place.
        let visibleHeight: CGFloat
        /// Le contenu réduit dépasse encore la place : il défile dans son cadre.
        let scrollsInternally: Bool
    }

    static func resolve(naturalHeight: CGFloat, chromeHeight: CGFloat, available: CGFloat) -> Result {
        let natural = max(1, naturalHeight)
        let room = max(minimumRoom, available - chromeHeight)
        let scale = max(scaleFloor, min(1, room / natural))
        let scaled = natural * scale
        return Result(scale: scale, visibleHeight: min(scaled, room), scrollsInternally: scaled > room + 0.5)
    }
}

// MARK: - Le cadre de l'aperçu

/// **Le cadre où l'aperçu réduit se pose** : à `naturalSize × scale`, ancré à
/// son bord natif, borné à `visibleHeight`. Quand le contenu réduit dépasse
/// encore, il défile à l'intérieur — le contenu ne reçoit de toucher que dans
/// ses zones de lecture (#11339), seul le cadre défile ; un fondu en pied dit
/// qu'il y a une suite.
struct MessageOverlayPreviewViewport<Content: View>: View {
    let scale: CGFloat
    let naturalSize: CGSize
    let visibleHeight: CGFloat
    let scrolls: Bool
    let isTrailing: Bool
    /// L'aperçu porte une zone de lecture (#11339) : son contenu reçoit les
    /// touchers, que le masque de l'aperçu trie. Sinon, une image inerte.
    var interactive: Bool = false
    @ViewBuilder let content: Content

    private static var fadeHeight: CGFloat { 24 }
    private static var scrollSpace: String { "messageOverlayPreviewScroll" }

    /// Le défilement déjà parcouru : le fondu n'existe que tant qu'il reste une
    /// suite SOUS le cadre. Arrivé au bout, la dernière ligne est NETTE.
    @State private var scrolledOffset: CGFloat = 0

    private struct ScrollOffsetKey: PreferenceKey {
        static var defaultValue: CGFloat { 0 }
        static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
    }

    /// Reste-t-il du contenu sous le cadre ? Pure, testable sans rendu.
    static func hasContentBelow(contentHeight: CGFloat, visibleHeight: CGFloat, scrolledOffset: CGFloat) -> Bool {
        contentHeight - scrolledOffset - visibleHeight > 1
    }

    var body: some View {
        let width = naturalSize.width * scale
        let alignment: Alignment = isTrailing ? .topTrailing : .topLeading
        let anchor: UnitPoint = isTrailing ? .topTrailing : .topLeading
        let scaled = content
            .allowsHitTesting(interactive)
            .scaleEffect(scale, anchor: anchor)
            .frame(width: width, height: naturalSize.height * scale, alignment: alignment)
        if scrolls {
            ScrollView(.vertical, showsIndicators: false) {
                scaled.background(
                    GeometryReader { proxy in
                        Color.clear.preference(
                            key: ScrollOffsetKey.self,
                            value: -proxy.frame(in: .named(Self.scrollSpace)).minY)
                    }
                )
            }
            .coordinateSpace(name: Self.scrollSpace)
            .onPreferenceChange(ScrollOffsetKey.self) { scrolledOffset = $0 }
            .frame(width: width, height: visibleHeight)
            .mask(bottomFade(active: Self.hasContentBelow(
                contentHeight: naturalSize.height * scale, visibleHeight: visibleHeight, scrolledOffset: scrolledOffset)))
        } else {
            scaled.frame(width: width, height: visibleHeight, alignment: alignment)
        }
    }

    private func bottomFade(active: Bool) -> some View {
        VStack(spacing: 0) {
            Rectangle().fill(Color.black)
            LinearGradient(colors: [.black, active ? .clear : .black], startPoint: .top, endPoint: .bottom)
                .frame(height: Self.fadeHeight)
        }
    }
}
