import Combine
import MeeshySDK
import SwiftUI

// MARK: - 👀 : quelqu'un épie cette conversation, en ce moment (#26257)
//
// Qui épie vit côté app (socket, échéance, blocages). Le SDK reçoit une SOURCE opaque — pour une conversation, le flux de
// ce qu'il y a à dire — et pose 👀 en haut, côté fin, de son avatar. Sans source (extension, aperçu Xcode), rien ne
// s'ajoute. La taille et la place viennent de la loi des badges (`AvatarBadgeLayout`).

/// Ce qu'une conversation épiée montre : 👀, toujours le même, et la phrase que VoiceOver en dit (qui, ou combien).
public nonisolated struct ConversationPeek: Equatable, Sendable {
    public let spoken: String

    public init(spoken: String) {
        self.spoken = spoken
    }
}

/// Ce que l'app fournit : pour une conversation, l'épiage courant puis chacun de ses changements (`nil` : personne).
public struct ConversationPeekSource {
    public let peek: @MainActor (_ conversationId: String) -> AnyPublisher<ConversationPeek?, Never>

    public init(peek: @escaping @MainActor (_ conversationId: String) -> AnyPublisher<ConversationPeek?, Never>) {
        self.peek = peek
    }
}

private struct ConversationPeekSourceKey: EnvironmentKey {
    static let defaultValue: ConversationPeekSource? = nil
}

public extension EnvironmentValues {
    /// La source des épiages reçus ; `nil` : aucun 👀.
    var conversationPeekSource: ConversationPeekSource? {
        get { self[ConversationPeekSourceKey.self] }
        set { self[ConversationPeekSourceKey.self] = newValue }
    }
}

// MARK: - La pastille

/// 👀 dans un rond de la couleur du fond, cerné du liseré de la loi : lisible sur une photo claire comme sombre.
/// Muet pour VoiceOver — l'hôte dit la phrase (`conversationPeekSpeech`).
public struct ConversationPeekBadge: View, Equatable {
    public nonisolated static let glyph = "👀"

    let layout: AvatarBadgeLayout
    let surface: Color

    public init(layout: AvatarBadgeLayout, surface: Color) {
        self.layout = layout
        self.surface = surface
    }

    /// La taille vient de la loi, avec celle du disque : elle ne suit pas Dynamic Type, l'avatar non plus.
    private var glyphFont: Font { Font.system(size: layout.peekGlyph) }

    public var body: some View {
        Text(verbatim: Self.glyph)
            .font(glyphFont)
            .fixedSize()
            .frame(width: layout.peekDiameter, height: layout.peekDiameter)
            .avatarBadgeRim(surface, width: layout.rim)
            .accessibilityHidden(true)
    }
}

/// 👀 posé sur l'avatar d'UNE conversation, d'après la source de l'environnement. À monter dans un `.overlay { }` de
/// l'avatar. L'état vit dans cette feuille : un épiage ne redessine que l'avatar concerné, même derrière une ligne
/// `.equatable()`. Sans `onOpen`, il ne prend jamais le toucher : l'avatar garde le sien. Avec lui (#26295), 👀 est un
/// bouton de 44 pt centré sur le glyphe, nommé par la phrase de l'épiage. Il ne prend que ce qui est plus près de lui que
/// du centre de l'avatar : le visage garde son geste.
public struct ConversationPeekOverlay: View {
    let conversationId: String?
    let avatarSize: CGFloat
    /// Le contour que porte cet avatar : 👀 se pose hors de ce qu'il peint.
    let ring: ServedProfileDecorItem?
    let onOpen: (() -> Void)?
    @Environment(\.conversationPeekSource) private var source

    public init(conversationId: String?, avatarSize: CGFloat, ring: ServedProfileDecorItem? = nil,
                onOpen: (() -> Void)? = nil) {
        self.conversationId = conversationId
        self.avatarSize = avatarSize
        self.ring = ring
        self.onOpen = onOpen
    }

    /// Vrai quand 👀 peut se peindre : une conversation connue, sur un avatar assez grand pour qu'il se lise.
    public nonisolated static func paints(conversationId: String?, avatarSize: CGFloat) -> Bool {
        guard let conversationId, !conversationId.isEmpty else { return false }
        return AvatarBadgeLayout(footprint: avatarSize).drawsPeek
    }

    public var body: some View {
        if let source, let conversationId, Self.paints(conversationId: conversationId, avatarSize: avatarSize) {
            ConversationPeekLive(conversationId: conversationId, layout: .wearing(ring, footprint: avatarSize),
                                 source: source, onOpen: onOpen)
        }
    }
}

/// L'épiage d'une conversation, abonné à sa source : réabonné au changement de conversation, jamais au rendu de l'hôte.
private struct ConversationPeekLive: View {
    let conversationId: String
    let layout: AvatarBadgeLayout
    let source: ConversationPeekSource
    let onOpen: (() -> Void)?

    @State private var peek: ConversationPeek?

    var body: some View {
        ConversationPeekFace(isPeeked: peek != nil, layout: layout)
            .overlay {
                if let peek, let onOpen {
                    ConversationPeekTarget(spoken: peek.spoken, reach: layout.peekReach, open: onOpen)
                        .anchorPreference(key: ConversationPeekDoorKey.self, value: .bounds) {
                            ConversationPeekDoor(spoken: peek.spoken, reach: layout.peekReach, bounds: $0)
                        }
                        .avatarBadge(centeredAt: layout.peekCenter, footprint: layout.footprint)
                }
            }
            .task(id: conversationId) {
                peek = nil
                for await next in source.peek(conversationId).values {
                    peek = next
                }
            }
    }
}

/// 👀 qui paraît et s'en va, à sa place sur l'empreinte. « Réduire les animations » le fait fondre sans l'agrandir.
struct ConversationPeekFace: View {
    let isPeeked: Bool
    let layout: AvatarBadgeLayout
    @ResolvedThemePalette private var theme

    var body: some View {
        ZStack {
            if isPeeked {
                ConversationPeekBadge(layout: layout, surface: theme.backgroundPrimary)
                    .equatable()
                    .meeshyPopTransition()
            }
        }
        .avatarBadge(centeredAt: layout.peekCenter, footprint: layout.footprint)
        .meeshyMotion(.rise, value: isPeeked)
        .allowsHitTesting(false)
    }
}

// MARK: - 👀 qui s'ouvre (#26295)

/// La zone de toucher de 👀 : 44 pt, sans rien peindre, et le bouton que VoiceOver nomme par la phrase de l'épiage.
public struct ConversationPeekTarget: View {
    public nonisolated static let side = MeeshyControlSize.tapTarget

    let spoken: String
    /// L'écart, sur chaque axe, entre 👀 et le centre de l'avatar (`AvatarBadgeLayout.peekReach`).
    let reach: CGFloat
    let open: () -> Void
    @Environment(\.layoutDirection) private var layoutDirection

    public init(spoken: String, reach: CGFloat, open: @escaping () -> Void) {
        self.spoken = spoken
        self.reach = reach
        self.open = open
    }

    public var body: some View {
        Color.clear
            .frame(width: Self.side, height: Self.side)
            .contentShape(ConversationPeekTouchShape(reach: reach, isMirrored: layoutDirection == .rightToLeft))
            .onTapGesture { open() }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { open() }
            .accessibilityIdentifier("conversation.peek.open")
    }
}

/// La part de la zone de 👀 qui est à lui : le carré, moins le coin plus proche du centre de l'avatar que du glyphe. Le
/// visage n'est donc jamais recouvert (même loi qu'Android, `AvatarPeekBadge`).
nonisolated struct ConversationPeekTouchShape: Shape {
    let reach: CGFloat
    let isMirrored: Bool

    /// Le miroir est dit par `isMirrored` : SwiftUI n'en ajoute pas un second.
    @available(iOS 17.0, macOS 14.0, *)
    var layoutDirectionBehavior: LayoutDirectionBehavior { .fixed }

    func path(in rect: CGRect) -> Path {
        // Le glyphe est à 45° : l'écart au centre de l'avatar est le même sur les deux axes.
        let reach = min(reach, rect.width, rect.height)
        let corners = [
            CGPoint(x: rect.minX, y: rect.minY),
            CGPoint(x: rect.maxX, y: rect.minY),
            CGPoint(x: rect.maxX, y: rect.maxY),
            CGPoint(x: rect.maxX - reach, y: rect.maxY),
            CGPoint(x: rect.minX, y: rect.minY + reach),
        ]
        return Path { path in
            path.addLines(isMirrored ? corners.map { CGPoint(x: rect.minX + rect.maxX - $0.x, y: $0.y) } : corners)
            path.closeSubpath()
        }
    }
}

/// Où se touche 👀 sur l'écran, et ce qu'il dit : un hôte qui couvre l'avatar de sa propre couche de gestes, ou qui le
/// tait pour VoiceOver, y repose la cible par-dessus (`ConversationPeekDoorTarget`).
public struct ConversationPeekDoor {
    public let spoken: String
    public let reach: CGFloat
    public let bounds: Anchor<CGRect>
}

public struct ConversationPeekDoorKey: PreferenceKey {
    public static let defaultValue: ConversationPeekDoor? = nil

    public static func reduce(value: inout ConversationPeekDoor?, nextValue: () -> ConversationPeekDoor?) {
        value = value ?? nextValue()
    }
}

/// La cible de 👀 reposée par l'hôte, exactement là où le glyphe est peint ; rien quand personne n'épie.
public struct ConversationPeekDoorTarget: View {
    let door: ConversationPeekDoor?
    let open: () -> Void

    public init(door: ConversationPeekDoor?, open: @escaping () -> Void) {
        self.door = door
        self.open = open
    }

    public var body: some View {
        GeometryReader { proxy in
            if let door {
                let rect = proxy[door.bounds]
                ConversationPeekTarget(spoken: door.spoken, reach: door.reach, open: open)
                    .position(x: rect.midX, y: rect.midY)
            }
        }
    }
}

// MARK: - Ce que VoiceOver en dit

/// L'épiage, dit par la VALEUR de l'élément qui représente la conversation : son libellé est posé en bloc et écrase ce
/// que l'avatar dirait de lui-même.
struct ConversationPeekSpeech: ViewModifier {
    let conversationId: String?
    @Environment(\.conversationPeekSource) private var source
    @State private var spoken: String?

    func body(content: Content) -> some View {
        content
            .accessibilityValue(spoken ?? "")
            .task(id: conversationId) {
                spoken = nil
                guard let source, let conversationId, !conversationId.isEmpty else { return }
                for await peek in source.peek(conversationId).values {
                    spoken = peek?.spoken
                }
            }
    }
}

public extension View {
    /// Fait dire l'épiage de cette conversation à l'élément VoiceOver qui la représente. Pour une ligne qui porte déjà
    /// une valeur, composer les deux dans un seul modificateur : la seconde remplacerait la première.
    func conversationPeekSpeech(conversationId: String?) -> some View {
        modifier(ConversationPeekSpeech(conversationId: conversationId))
    }
}
