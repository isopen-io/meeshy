import Combine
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
/// `.equatable()`. Il ne prend jamais le toucher : l'avatar garde le sien.
public struct ConversationPeekOverlay: View {
    let conversationId: String?
    let avatarSize: CGFloat
    @Environment(\.conversationPeekSource) private var source

    public init(conversationId: String?, avatarSize: CGFloat) {
        self.conversationId = conversationId
        self.avatarSize = avatarSize
    }

    /// Vrai quand 👀 peut se peindre : une conversation connue, sur un avatar assez grand pour qu'il se lise.
    public nonisolated static func paints(conversationId: String?, avatarSize: CGFloat) -> Bool {
        guard let conversationId, !conversationId.isEmpty else { return false }
        return AvatarBadgeLayout(footprint: avatarSize).drawsPeek
    }

    public var body: some View {
        if let source, let conversationId, Self.paints(conversationId: conversationId, avatarSize: avatarSize) {
            ConversationPeekLive(conversationId: conversationId, layout: AvatarBadgeLayout(footprint: avatarSize), source: source)
        }
    }
}

/// L'épiage d'une conversation, abonné à sa source : réabonné au changement de conversation, jamais au rendu de l'hôte.
private struct ConversationPeekLive: View {
    let conversationId: String
    let layout: AvatarBadgeLayout
    let source: ConversationPeekSource

    @State private var isPeeked = false

    var body: some View {
        ConversationPeekFace(isPeeked: isPeeked, layout: layout)
            .task(id: conversationId) {
                isPeeked = false
                for await peek in source.peek(conversationId).values {
                    isPeeked = peek != nil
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
