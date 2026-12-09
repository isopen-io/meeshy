import SwiftUI

public struct EmojiCategory: Identifiable, Sendable {
    public var id: String { name }
    public let name: String
    public let icon: String
    public let emojis: [String]

    public init(name: String, icon: String, emojis: [String]) {
        self.name = name; self.icon = icon; self.emojis = emojis
    }

    public static let all: [EmojiCategory] = [
        EmojiCategory(name: String(localized: "emoji.category.reactions", defaultValue: "Réactions", bundle: .module), icon: "🔥", emojis: [
            "❤️", "😂", "🔥", "👏", "😮", "😢", "🥰", "😍",
            "💯", "🙏", "🤣", "😭", "✨", "🎉", "💪", "👍",
            "😊", "💕", "🤩", "😘", "❤️‍🔥", "🥺", "😎", "👀",
            "🫶", "💖", "😅", "🤔", "🥳", "💀", "😏", "🙌",
        ]),
        EmojiCategory(name: String(localized: "emoji.category.faces", defaultValue: "Visages", bundle: .module), icon: "😀", emojis: [
            "😀", "😃", "😄", "😁", "😆", "🥹", "😊", "😇",
            "🙂", "😉", "😌", "😍", "🥰", "😘", "😗", "😙",
            "🥲", "😋", "😛", "😜", "🤪", "😝", "🤑", "🤗",
            "🤭", "🫢", "🫣", "🤫", "🤔", "🫡", "🤐", "🤨",
            "😐", "😑", "😶", "🫥", "😏", "😒", "🙄", "😬",
            "😮‍💨", "🤥", "🫨", "😞", "😔", "😪", "🤤", "😴",
            "😷", "🤒", "🤕", "🤢", "🤮", "🥵", "🥶", "🥴",
            "😵", "🤯", "🤠", "🥳", "🥸", "😎", "🤓", "🧐",
        ]),
        EmojiCategory(name: String(localized: "emoji.category.gestures", defaultValue: "Gestes", bundle: .module), icon: "👋", emojis: [
            "👍", "👎", "👏", "🙌", "🫶", "🙏", "💪", "✊",
            "👊", "🤛", "🤜", "🤝", "👋", "🤚", "🖐️", "✋",
            "🖖", "🫱", "🫲", "🫳", "🫴", "👌", "🤌", "🤏",
            "✌️", "🤞", "🫰", "🤟", "🤘", "🤙", "👈", "👉",
            "👆", "🖕", "👇", "☝️", "🫵", "👐", "🤲", "🦾",
        ]),
        EmojiCategory(name: String(localized: "emoji.category.hearts", defaultValue: "Coeurs", bundle: .module), icon: "❤️", emojis: [
            "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍",
            "🤎", "💔", "❤️‍🔥", "❤️‍🩹", "❣️", "💕", "💞", "💓",
            "💗", "💖", "💘", "💝", "💟", "♥️", "🫀", "💋",
        ]),
        EmojiCategory(name: String(localized: "emoji.category.animals", defaultValue: "Animaux", bundle: .module), icon: "🐶", emojis: [
            "🐶", "🐱", "🐭", "🐹", "🐰", "🦊", "🐻", "🐼",
            "🐻‍❄️", "🐨", "🐯", "🦁", "🐮", "🐷", "🐸", "🐵",
            "🙈", "🙉", "🙊", "🐔", "🐧", "🐦", "🐤", "🦄",
            "🐝", "🦋", "🐌", "🐙", "🦑", "🐠", "🐡", "🐬",
        ]),
        EmojiCategory(name: String(localized: "emoji.category.objects", defaultValue: "Objets", bundle: .module), icon: "🎁", emojis: [
            "🎁", "🎈", "🎉", "🎊", "🎂", "🍰", "🥂", "🍾",
            "🏆", "🥇", "🎯", "🎮", "🎲", "🎭", "🎬", "🎤",
            "🎧", "🎵", "🎶", "🎸", "🥁", "🎺", "🎨", "🖌️",
            "📸", "📱", "💻", "⌚", "💡", "🔮", "💎", "🪄",
        ]),
    ]
}

/// Cadres des tuiles d'une barre scrubbable, indexés par position (le « + »
/// terminal porte l'index `count`). Publiés dans le coordinateSpace nommé
/// fourni par l'appelant via `scrubFrameSpace` — le SDK reste agnostique :
/// il publie des cadres, l'app décide quoi en faire (hit-testing du scrub).
public nonisolated struct ScrubTileFramesKey: PreferenceKey {
    public static let defaultValue: [Int: CGRect] = [:]
    public static func reduce(value: inout [Int: CGRect], nextValue: () -> [Int: CGRect]) {
        value.merge(nextValue()) { _, new in new }
    }
}

/// **L'habillage de la barre de réaction rapide — une décision de l'HÔTE.**
///
/// La capsule `QuickReactionStripChrome` était une propriété du composant : tout
/// appelant recevait la pilule, sans moyen de la refuser. Elle est juste partout
/// où la barre flotte AU-DESSUS d'un contenu qu'elle doit trancher (liste de
/// messages) — elle y sépare la rangée de ce qu'elle survole. Elle a tort sur
/// une story plein écran, où la scène EST le fond et où la pilule ajoute un
/// cadre que la directive porteur refuse (#6083, 2026-09-11 : « pas de
/// contour ») — et, (#9043), sur le voile de l'appui long
/// d'un message, « sans cadre comme pour les story ».
///
/// `nonisolated` : un habillage est une VALEUR. Le paquet est sous
/// `defaultIsolation(MainActor)` ; sans ce mot-clé, décider de l'habillage hors
/// du main actor serait impossible alors que rien dans le type ne touche l'UI.
nonisolated public enum EmojiReactionPickerChrome: Equatable, Sendable {
    /// La pilule flottante (Liquid Glass sur iOS 26, voile de matière avant) —
    /// le DÉFAUT, pour que les sites existants ne changent pas d'un pixel.
    case capsule
    /// Ni capsule ni fond : la rangée se pose nue sur ce qui est déjà là.
    case none
}

public struct EmojiReactionPicker: View {
    public var quickEmojis: [String]
    public enum Style { case dark, light }
    public var style: Style
    /// Facteur d'échelle appliqué à TOUTES les tailles de la rangée.
    ///
    /// **Le défaut EST la taille de Meeshy** (1,5 — directive porteur du
    /// 2026-09-12 : « agrandi les barres de reaction de x1.4 au moins, en
    /// profiter pour aligner cette taille partout où on peut réagir — story,
    /// message, image, commentaire, attachement »).
    ///
    /// Il valait 1,0, et sept hôtes le montaient sous TROIS échelles — 0,78 en
    /// grille média, 1,0 pour quatre d'entre eux, 2 en plein écran et au rail
    /// de story. Un rapport de 2,56 entre la plus petite et la plus grande,
    /// pour le même geste sur le même objet, et aucune des trois valeurs n'était
    /// justifiée ailleurs que par le site qui la portait.
    ///
    /// **La valeur 1,5 n'est pas choisie ici, elle est REPRISE** : le porteur
    /// l'a arrêtée le matin même sur capture (« ×0,75, elles sont trop
    /// grosses », #6112, qui a ramené la story et le plein écran de 2 à 1,5).
    /// Entre deux valeurs qui satisfont « ×1,4 au moins », prendre celle qu'une
    /// décision a déjà produite — une constante neuve, même conforme, oblige à
    /// rejouer l'arbitrage qui l'a fixée.
    ///
    /// **Surcharger ce paramètre est désormais une EXCEPTION**, et une
    /// exception s'écrit — donc se justifie. Il n'y en a aucune à justifier
    /// aujourd'hui : garde `ReactionBarScaleParityTests`.
    public var scale: CGFloat
    /// When true, the emoji strip is wrapped in a horizontal ScrollView so callers can
    /// pass more emojis than fit on-screen and let the user swipe to access the rest.
    /// The capsule background is rendered around the visible viewport so the strip
    /// keeps its anchored "pill" look even with overflow content.
    public var scrollable: Bool
    /// Habillage de la rangée. `.capsule` par défaut — cf.
    /// `EmojiReactionPickerChrome`.
    public var chrome: EmojiReactionPickerChrome
    public var onReact: ((String) -> Void)?
    public var onDismiss: (() -> Void)?
    /// When nil, the "+" expand button is hidden.
    public var onExpandFullPicker: (() -> Void)?
    /// **Une tuile d'action posée APRÈS le « + »** — un glyphe et une action que l'hôte
    /// nomme ; le composant ne sait pas ce qu'elle fait (il reste agnostique : la
    /// conversation y met « Imager », une autre surface y mettra autre chose). Même
    /// disque que le « + », même vague d'entrée, un cran après lui. Elle ne publie pas
    /// de cadre de scrub : on la touche, on ne glisse pas dessus.
    /// `nonisolated` : une tuile est une VALEUR que l'hôte compose où il veut (même règle
    /// que `EmojiReactionPickerChrome`) ; seul le composant, sur le MainActor, l'appelle.
    public nonisolated struct ExtraTile {
        public let symbol: String
        public let accessibilityLabel: String
        public let accessibilityIdentifier: String?
        public let action: () -> Void
        public init(symbol: String, accessibilityLabel: String, accessibilityIdentifier: String? = nil, action: @escaping () -> Void) {
            self.symbol = symbol; self.accessibilityLabel = accessibilityLabel
            self.accessibilityIdentifier = accessibilityIdentifier; self.action = action
        }
    }
    public var extraTile: ExtraTile?
    /// Index de la tuile survolée par le scrub (piloté par l'app) — ×1.35 rebond.
    public var highlightedIndex: Int?
    /// Nom du coordinateSpace dans lequel publier les cadres des tuiles.
    public var scrubFrameSpace: String?
    /// Reçoit les cadres publiés (index → cadre, « + » inclus).
    public var onTileFrames: (([Int: CGRect]) -> Void)?

    @State private var reactedEmoji: String?
    /// Pilote l'entree en vague sinusoidale des tuiles : `false` au montage,
    /// passe a `true` dans `onAppear` ce qui declenche, tuile par tuile et
    /// avec un decalage croissant, la montee de chaque emoji.
    @State private var hasEntered = false

    public init(
        quickEmojis: [String] = ["❤️", "😂", "😮", "🔥", "😢", "👏"],
        style: Style = .dark,
        scale: CGFloat = 1.5,
        scrollable: Bool = false,
        chrome: EmojiReactionPickerChrome = .capsule,
        onReact: ((String) -> Void)? = nil,
        onDismiss: (() -> Void)? = nil,
        onExpandFullPicker: (() -> Void)? = nil,
        highlightedIndex: Int? = nil,
        scrubFrameSpace: String? = nil,
        onTileFrames: (([Int: CGRect]) -> Void)? = nil,
        extraTile: ExtraTile? = nil
    ) {
        self.extraTile = extraTile
        self.quickEmojis = quickEmojis; self.style = style; self.scale = scale
        self.scrollable = scrollable
        self.chrome = chrome
        self.onReact = onReact; self.onDismiss = onDismiss
        self.onExpandFullPicker = onExpandFullPicker
        self.highlightedIndex = highlightedIndex
        self.scrubFrameSpace = scrubFrameSpace
        self.onTileFrames = onTileFrames
    }

    public var body: some View {
        Group {
            if scrollable {
                scrollableQuickEmojiStrip
            } else {
                quickEmojiStrip
            }
        }
        // Declenche l'entree en vague une seule fois, a l'ouverture de la
        // barre de quick-reaction. Chaque tuile lit `hasEntered` + son index
        // pour calculer son propre delai (cf. `WaveTileModifier`).
        .onAppear {
            guard !hasEntered else { return }
            hasEntered = true
        }
        .onPreferenceChange(ScrubTileFramesKey.self) { frames in
            onTileFrames?(frames)
        }
        .settling($reactedEmoji, to: nil, after: .milliseconds(300), animation: .default)
    }

    /// Les tuiles sont construites ICI, sur le fil principal : la barre est
    /// montée dans le rail d'une story, candidat d'un `ViewThatFits` que le
    /// rendu asynchrone d'iOS 26 mesure — un `ForEach` n'y appelle aucune
    /// fermeture isolée (#9456, `AsyncRenderRow`).
    private var emojiList: some View {
        HStack(spacing: 6 * scale) {
            ForEach(quickEmojis.enumerated().map { AsyncRenderRow(id: $0.element, content: emojiTile(index: $0.offset, emoji: $0.element)) },
                    content: asyncRenderRowContent)
        }
    }

    private func emojiTile(index: Int, emoji: String) -> some View {
        Button {
            reactToEmoji(emoji)
        } label: {
            Text(emoji)
                .font(.system(size: (reactedEmoji == emoji ? 28 : 22) * scale))
                .scaleEffect(tileScale(for: index, reactedTo: emoji))
                .animation(.spring(response: 0.25, dampingFraction: 0.5), value: reactedEmoji)
                .animation(.spring(response: 0.25, dampingFraction: 0.5), value: highlightedIndex)
                .background(tileFrameReader(index: index))
        }
        // Entree en vague sinusoidale : la tuile `index` apparait
        // apres celles a sa gauche, en suivant une courbe d'ease
        // ondulante (cf. `WaveTileModifier`).
        .modifier(WaveTileModifier(index: index, hasEntered: hasEntered))
    }

    @ViewBuilder
    private var expandButton: some View {
        if let onExpandFullPicker {
            Button {
                HapticFeedback.light()
                onExpandFullPicker()
            } label: {
                ZStack {
                    Circle()
                        .fill(style == .dark ? Color.white.opacity(MeeshyOpacity.light) : Color.gray.opacity(MeeshyOpacity.light))
                        .frame(width: 32 * scale, height: 32 * scale)
                    Image(systemName: "plus")
                        .font(.system(size: 14 * scale, weight: .bold))
                        .foregroundColor(style == .dark ? .white.opacity(MeeshyOpacity.intense) : .gray)
                }
                .scaleEffect(highlightedIndex == quickEmojis.count ? 1.35 : 1.0)
                .animation(.spring(response: 0.25, dampingFraction: 0.5), value: highlightedIndex)
                .background(tileFrameReader(index: quickEmojis.count))
            }
            .accessibilityLabel(String(localized: "reaction.picker.more.a11y", bundle: .module))
            // Le « + » entre avec les premières tuiles (#18812) : fermer la vague
            // le faisait attendre 0,36 s à huit emojis.
            .modifier(WaveTileModifier(index: ReactionStripWave.trailingRank(quickCount: quickEmojis.count), hasEntered: hasEntered))
        }
    }

    /// La tuile supplémentaire de l'hôte, à droite du « + » : même disque, un cran plus
    /// tard dans la vague ; elle répond à l'appui par le style du kit.
    @ViewBuilder
    private var extraTileButton: some View {
        if let extraTile {
            Button {
                HapticFeedback.light()
                extraTile.action()
            } label: {
                ZStack {
                    Circle()
                        .fill(style == .dark ? Color.white.opacity(MeeshyOpacity.light) : Color.gray.opacity(MeeshyOpacity.light))
                        .frame(width: 32 * scale, height: 32 * scale)
                    Image(meeshySymbol: extraTile.symbol)
                        .font(MeeshyFont.relative(14 * scale, weight: .bold))
                        .foregroundStyle(style == .dark ? Color.white.opacity(MeeshyOpacity.intense) : Color.gray)
                }
            }
            .buttonStyle(PressableButtonStyle())
            .accessibilityLabel(extraTile.accessibilityLabel)
            .accessibilityIdentifier(extraTile.accessibilityIdentifier ?? "")
            .modifier(WaveTileModifier(index: ReactionStripWave.trailingRank(quickCount: quickEmojis.count) + 1, hasEntered: hasEntered))
        }
    }

    /// **Le point de décision UNIQUE de l'habillage.** Les deux rangées passent
    /// par lui — sans quoi `chrome: .none` retirerait la capsule d'une seule des
    /// deux, et le défaut ne se verrait que dans le mode qu'on n'a pas relu.
    @ViewBuilder
    private func chromed<Content: View>(_ content: Content) -> some View {
        switch chrome {
        case .capsule:
            content.modifier(QuickReactionStripChrome(style: style))
        case .none:
            content
        }
    }

    private var quickEmojiStrip: some View {
        chromed(
            HStack(spacing: 6 * scale) {
                emojiList
                expandButton
                extraTileButton
            }
            .padding(.horizontal, 10 * scale)
            .padding(.vertical, 6 * scale)
        )
    }

    private var scrollableQuickEmojiStrip: some View {
        // Layout : emojis dans un ScrollView horizontal qui occupe toute
        // la place restante, bouton "+" fige a droite hors du ScrollView
        // pour qu'il reste accessible meme apres avoir scrolle. Un fade
        // mask sur le bord droit du ScrollView indique visuellement qu'il
        // y a plus de contenu apres.
        chromed(
            HStack(spacing: 6 * scale) {
                ScrollView(.horizontal, showsIndicators: false) {
                    emojiList
                        .padding(.vertical, 6 * scale)
                        .padding(.leading, 10 * scale)
                        .padding(.trailing, 4 * scale)
                }
                .mask(
                    LinearGradient(
                        stops: [
                            .init(color: .black, location: 0),
                            .init(color: .black, location: 0.92),
                            .init(color: .black.opacity(0.0), location: 1.0)
                        ],
                        startPoint: .leading,
                        endPoint: .trailing
                    )
                )

                HStack(spacing: 6 * scale) {
                    expandButton
                    extraTileButton
                }
                .padding(.trailing, 10 * scale)
            }
        )
    }

    private func reactToEmoji(_ emoji: String) {
        HapticFeedback.light()
        withAnimation(.spring(response: 0.3, dampingFraction: 0.5)) { reactedEmoji = emoji }
        onReact?(emoji)
    }

    private func tileScale(for index: Int, reactedTo emoji: String) -> CGFloat {
        if highlightedIndex == index { return 1.35 }
        return reactedEmoji == emoji ? 1.3 : 1.0
    }

    @ViewBuilder
    private func tileFrameReader(index: Int) -> some View {
        if let scrubFrameSpace {
            GeometryReader(content: FramePreferenceProbe(ScrubTileFramesKey.self,
                                                         in: .named(scrubFrameSpace)) { [index: $0] }.content)
        }
    }
}

// MARK: - Quick-reaction capsule chrome (Liquid Glass on iOS 26)

/// Floating chrome of the quick-reaction capsule (the pill behind the emoji
/// strip). On iOS 26 it renders real Liquid Glass via the shared `adaptiveGlass`
/// atom — the capsule samples whatever sits behind it (the message list, the
/// long-press scrim, a full-screen story), so it adapts to any backdrop without
/// the manual dark veil. Pre-iOS-26 keeps the exact style-driven material so the
/// forced-`.dark` contexts (e.g. the story sidebar in a light-mode system) stay
/// dark. The elevation shadow lives outside the glass — a floating-overlay cue,
/// as on `ContextActionMenu` / `FloatingCallPillView` (no-shadow flatten rule
/// excepted for floating chrome).
private struct QuickReactionStripChrome: ViewModifier {
    let style: EmojiReactionPicker.Style

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content
                .adaptiveGlass(in: Capsule())
                .shadow(
                    color: .black.opacity(style == .dark ? 0.3 : 0.08),
                    radius: style == .dark ? 12 : 8,
                    y: style == .dark ? 4 : 2
                )
        } else {
            content.background(legacyBackground)
        }
    }

    @ViewBuilder
    private var legacyBackground: some View {
        if style == .dark {
            Capsule().fill(.ultraThinMaterial)
                .overlay(Capsule().fill(Color.black.opacity(0.2)))
                .overlay(Capsule().stroke(Color.white.opacity(MeeshyOpacity.light), lineWidth: MeeshyBorder.hairline))
                .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 12, y: 4)
        } else {
            Capsule().fill(.regularMaterial)
                .overlay(Capsule().stroke(Color.gray.opacity(MeeshyOpacity.light), lineWidth: MeeshyBorder.hairline))
                .shadow(color: .black.opacity(MeeshyOpacity.subtle), radius: 8, y: 2)
        }
    }
}

public extension View {
    /// Applique le chrome flottant de la barre de quick-réaction (la capsule
    /// Liquid Glass sur iOS 26, voile de matière avant) — pour qu'une autre bande
    /// horizontale compacte (p. ex. la barre rapide de langues de la story) ait
    /// EXACTEMENT la même pilule que la barre de réaction. Un seul point de vérité
    /// pour ce chrome, partagé au lieu d'être dupliqué.
    func quickReactionStripChrome(style: EmojiReactionPicker.Style) -> some View {
        modifier(QuickReactionStripChrome(style: style))
    }
}

// MARK: - Sinusoidal wave entrance

/// Entree en vague sinusoidale d'une tuile d'emoji de la quick-reaction bar.
///
/// Quand la barre s'ouvre, `hasEntered` passe a `true` ; chaque tuile joue
/// alors son animation d'entree avec un delai proportionnel a son `index`
/// (~0.045s/tuile) — d'ou l'apparition en cascade gauche -> droite. La courbe
/// d'entree combine fade + montee verticale (la tuile arrive depuis le bas),
/// l'easing `.spring` rebondissant donnant l'ondulation "wave-like" propre a
/// chaque tuile au moment de se poser.
/// La vague d'entrée de la barre : un décalage par rang, et la queue (« + »,
/// tuile de l'hôte) qui entre avec les premières tuiles plutôt qu'après la
/// dernière (#18812).
nonisolated enum ReactionStripWave {
    static let step = 0.045
    static let trailingRankCap = 2

    static func delay(rank: Int) -> Double { Double(max(rank, 0)) * step }

    static func trailingRank(quickCount: Int) -> Int { min(max(quickCount, 0), trailingRankCap) }
}

private struct WaveTileModifier: ViewModifier {
    let index: Int
    let hasEntered: Bool

    /// `t` va de 0 (tuile cachee, sous la ligne) a 1 (tuile posee).
    @State private var t: CGFloat = 0

    private var staggerDelay: Double { ReactionStripWave.delay(rank: index) }

    // La tuile arrive depuis ~16pt sous sa position finale.
    private var riseOffset: CGFloat { 16 * (1 - t) }

    // Demarre legerement reduite pour un "pop" a l'arrivee.
    private var entranceScale: CGFloat { 0.55 + 0.45 * t }

    func body(content: Content) -> some View {
        content
            .opacity(Double(t))
            .scaleEffect(entranceScale)
            .offset(y: riseOffset)
            .adaptiveOnChange(of: hasEntered) { _, entered in
                guard entered else { return }
                animateIn()
            }
            .onAppear {
                // Cas ou `hasEntered` est deja vrai au montage de la tuile
                // (recomposition) : on joue quand meme l'entree.
                guard hasEntered, t == 0 else { return }
                animateIn()
            }
    }

    private func animateIn() {
        // Ressort rebondissant declenche apres le delai de cascade : le
        // rebond de la tuile, decale d'une tuile a l'autre, dessine la
        // vague sinusoidale qui parcourt la barre de gauche a droite.
        withAnimation(
            .spring(response: 0.42, dampingFraction: 0.62)
                .delay(staggerDelay)
        ) {
            t = 1
        }
    }
}

public struct EmojiFullPickerSheet: View {
    public enum Style { case dark, light }
    public var style: Style
    public var onReact: ((String) -> Void)?
    public var onDismiss: (() -> Void)?

    @State private var selectedCategory = 0
    @State private var reactedEmoji: String?
    @State private var sheetHeight: CGFloat = 340
    @State private var dragOffset: CGFloat = 0
    @State private var dismissal: Task<Void, Never>?
    /// Dernière hauteur du conteneur lue dans le `GeometryReader` du body.
    /// Captée ici parce que `sheetDragGesture` et `dismiss()` tournent en
    /// dehors du scope du `GeometryReader` (computed properties) et ont
    /// besoin de `maxHeight(for: containerHeight)` pour borner `sheetHeight`
    /// / `dragOffset` proprement sur iPhone comme iPad.
    @State private var containerHeight: CGFloat = 340

    private let minHeight: CGFloat = 340

    public init(style: Style = .dark, onReact: ((String) -> Void)? = nil, onDismiss: (() -> Void)? = nil) {
        self.style = style; self.onReact = onReact; self.onDismiss = onDismiss
    }

    private func maxHeight(for containerHeight: CGFloat) -> CGFloat {
        // On large screens (iPad) cap the picker to avoid towering above
        // the message it reacts to.
        min(containerHeight * 0.85, 620)
    }

    private func currentHeight(for containerHeight: CGFloat) -> CGFloat {
        min(max(sheetHeight - dragOffset, minHeight), maxHeight(for: containerHeight))
    }

    public var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .bottom) {
                Color.black.opacity(0.4).ignoresSafeArea().meeshyTapAction(label: String(localized: "common.close", bundle: .module)) { dismiss() }
                VStack(spacing: 0) {
                    dragHandle
                    categoryTabs
                    emojiGrid
                }
                .frame(height: currentHeight(for: geo.size.height))
                .frame(maxWidth: min(geo.size.width, 560))
                .background(sheetBackground)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous))
                .gesture(sheetDragGesture)
                .transition(.move(edge: .bottom))
            }
            .frame(maxWidth: .infinity)
            .onAppear { containerHeight = geo.size.height }
            .adaptiveOnChange(of: geo.size.height) { _, newValue in
                containerHeight = newValue
            }
        }
        .ignoresSafeArea()
        .settling($reactedEmoji, to: nil, after: .milliseconds(300), animation: .default)
    }

    private var dragHandle: some View {
        VStack(spacing: MeeshySpacing.sm) {
            Capsule()
                .fill(style == .dark ? Color.white.opacity(MeeshyOpacity.medium) : Color.gray.opacity(MeeshyOpacity.medium))
                .frame(width: 36, height: 4).padding(.top, MeeshySpacing.smPlus)
            Text(String(localized: "emoji.picker.title", defaultValue: "Réactions", bundle: .module))
                .font(.system(size: MeeshyFont.bodySize, weight: .semibold))
                .foregroundStyle(style == .dark ? .white.opacity(MeeshyOpacity.intense) : Color.primary)
                .padding(.bottom, MeeshySpacing.xs)
        }
    }

    private var categoryTabs: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.xxs) {
                ForEach(Array(EmojiCategory.all.enumerated()), id: \.element.id) { index, category in
                    Button {
                        withAnimation(.spring(response: 0.25, dampingFraction: 0.7)) { selectedCategory = index }
                    } label: {
                        VStack(spacing: MeeshySpacing.xxs) {
                            Text(category.icon).font(MeeshyFont.relative(MeeshyFont.title3Size))
                            Text(category.name)
                                .meeshyScaledFont(MeeshyFont.microSize, weight: .medium)
                                .foregroundColor(selectedCategory == index
                                    ? (style == .dark ? .white : MeeshyColors.brandPrimary)
                                    : (style == .dark ? .white.opacity(MeeshyOpacity.strong) : .gray))
                        }
                        .padding(.horizontal, MeeshySpacing.smPlus).padding(.vertical, MeeshySpacing.xsPlus)
                        .background(
                            RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                                .fill(selectedCategory == index
                                    ? (style == .dark ? Color.white.opacity(MeeshyOpacity.light) : MeeshyColors.brandPrimary.opacity(MeeshyOpacity.light))
                                    : Color.clear)
                        )
                    }
                }
            }.padding(.horizontal, MeeshySpacing.md)
        }.padding(.bottom, MeeshySpacing.xsPlus)
    }

    private var emojiGrid: some View {
        let category = EmojiCategory.all[selectedCategory]
        return ScrollView {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: MeeshySpacing.xxs), count: 8), spacing: MeeshySpacing.smPlus) {
                ForEach(category.emojis, id: \.self) { emoji in
                    Button { selectEmoji(emoji) } label: {
                        Text(emoji).font(.system(size: MeeshyFont.displaySize)).frame(maxWidth: .infinity)
                            .scaleEffect(reactedEmoji == emoji ? 1.35 : 1.0)
                            .animation(.spring(response: 0.2, dampingFraction: 0.5), value: reactedEmoji)
                    }
                }
            }.padding(.horizontal, MeeshySpacing.smPlus).padding(.vertical, MeeshySpacing.sm)
        }
    }

    private var sheetBackground: some View {
        Group {
            if style == .dark {
                RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous).fill(.ultraThinMaterial)
                    .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous).fill(Color.black.opacity(MeeshyOpacity.strong)))
                    .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous).stroke(Color.white.opacity(MeeshyOpacity.subtle), lineWidth: MeeshyBorder.hairline))
            } else {
                RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous).fill(.regularMaterial)
                    .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous).stroke(Color.gray.opacity(MeeshyOpacity.subtle), lineWidth: MeeshyBorder.hairline))
                    .shadow(color: .black.opacity(MeeshyOpacity.light), radius: 20, y: -5)
            }
        }
    }

    private var sheetDragGesture: some Gesture {
        DragGesture()
            .onChanged { value in dragOffset = value.translation.height }
            .onEnded { value in
                let dy = value.translation.height
                let velocity = value.predictedEndTranslation.height
                withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) {
                    if dy > 100 || velocity > 300 {
                        if sheetHeight > minHeight + 50 { sheetHeight = minHeight }
                        else { dismiss(); return }
                    } else if dy < -80 || velocity < -300 { sheetHeight = maxHeight(for: containerHeight) }
                    dragOffset = 0
                }
            }
    }

    private func selectEmoji(_ emoji: String) {
        HapticFeedback.light()
        withAnimation(.spring(response: 0.3, dampingFraction: 0.5)) { reactedEmoji = emoji }
        onReact?(emoji)
    }

    private func dismiss() {
        withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { dragOffset = maxHeight(for: containerHeight) }
        dismissal = Task { await DelayedUI.perform(after: .milliseconds(300)) { onDismiss?() } }
    }
}

/// Picker de réactions CATÉGORISÉ présenté en `.sheet` — titre « Reactions »,
/// onglets `EmojiCategory` (Reactions / Visages / Gestes / Cœurs / Animaux /
/// Objets) + grille. VOLONTAIREMENT sans bouton « Close » ni champ de recherche
/// (contrairement au picker clavier standard) et verre du kit
/// (`meeshyGlass`). Réutilise le tableau `EmojiCategory` (SSOT des catégories),
/// partagé avec `EmojiFullPickerSheet` / `EmojiKeyboardPanel`. Pensé pour un
/// `.sheet(item:)` avec `presentationDetents` fournis par l'appelant.
public struct CategorizedEmojiPickerSheet: View {
    public enum Style { case dark, light }
    public var style: Style
    public var onReact: ((String) -> Void)?

    @State private var selectedCategory = 0
    @State private var reactedEmoji: String?
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    public init(style: Style = .dark, onReact: ((String) -> Void)? = nil) {
        self.style = style; self.onReact = onReact
    }

    public var body: some View {
        VStack(spacing: MeeshySpacing.smPlus) {
            // Titre seul — pas de bouton Close (dismiss via drag/detent) ni recherche.
            Text(String(localized: "emoji.picker.title", defaultValue: "Réactions", bundle: .module))
                .font(.system(size: MeeshyFont.bodySize, weight: .semibold))
                .foregroundStyle(style == .dark ? .white.opacity(MeeshyOpacity.intense) : Color.primary)
                .padding(.top, MeeshySpacing.lg)
                .padding(.bottom, MeeshySpacing.xxs)
            categoryTabs
            emojiGrid
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        // Verre du kit — la feuille translucide (`adaptiveSheetGlassBackground`)
        // laisse le verre échantillonner le fond.
        .meeshyGlass(in: Rectangle())
        .adaptiveSheetGlassBackground()
        .settling($reactedEmoji, to: nil, after: .milliseconds(300), animation: .default)
    }

    private var categoryTabs: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.xxs) {
                ForEach(Array(EmojiCategory.all.enumerated()), id: \.element.id) { index, category in
                    Button {
                        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { selectedCategory = index }
                    } label: {
                        VStack(spacing: MeeshySpacing.xxs) {
                            Text(category.icon).font(MeeshyFont.relative(MeeshyFont.title3Size))
                            Text(category.name)
                                .meeshyScaledFont(MeeshyFont.microSize, weight: .medium)
                                .foregroundColor(selectedCategory == index
                                    ? (style == .dark ? .white : MeeshyColors.brandPrimary)
                                    : (style == .dark ? .white.opacity(MeeshyOpacity.strong) : .gray))
                        }
                        .padding(.horizontal, MeeshySpacing.smPlus).padding(.vertical, MeeshySpacing.xsPlus)
                        .background(
                            RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                                .fill(selectedCategory == index
                                    ? (style == .dark ? Color.white.opacity(MeeshyOpacity.light) : MeeshyColors.brandPrimary.opacity(MeeshyOpacity.light))
                                    : Color.clear)
                        )
                    }
                }
            }.padding(.horizontal, MeeshySpacing.md)
        }.padding(.bottom, MeeshySpacing.xs)
    }

    private var emojiGrid: some View {
        let category = EmojiCategory.all[selectedCategory]
        return ScrollView {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: MeeshySpacing.xxs), count: 8), spacing: MeeshySpacing.smPlus) {
                ForEach(category.emojis, id: \.self) { emoji in
                    Button { selectEmoji(emoji) } label: {
                        Text(emoji).font(.system(size: MeeshyFont.displaySize)).frame(maxWidth: .infinity)
                            .scaleEffect(reactedEmoji == emoji ? 1.35 : 1.0)
                            .meeshyMotion(.morph, value: reactedEmoji)
                    }
                }
            }.padding(.horizontal, MeeshySpacing.smPlus).padding(.vertical, MeeshySpacing.sm)
        }
    }

    private func selectEmoji(_ emoji: String) {
        HapticFeedback.light()
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { reactedEmoji = emoji }
        onReact?(emoji)
    }
}

/// La grille d'emojis du clavier. `showsBackground: false` la pose sur la
/// surface d'un hôte qui a déjà son fond (le tiroir du (+), #22112). Ses
/// mouvements lisent les deux interrupteurs de mouvement réduit, et la taille
/// de ses emojis suit Dynamic Type.
public struct EmojiKeyboardPanel: View {
    public enum Style { case dark, light }
    public var style: Style
    public var showsBackground: Bool
    public var onSelect: ((String) -> Void)?

    @State private var selectedCategory = 0
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    public init(style: Style = .dark, showsBackground: Bool = true, onSelect: ((String) -> Void)? = nil) {
        self.style = style; self.showsBackground = showsBackground; self.onSelect = onSelect
    }

    public var body: some View {
        VStack(spacing: 0) {
            Rectangle().fill(style == .dark ? Color.white.opacity(MeeshyOpacity.subtle) : Color.gray.opacity(MeeshyOpacity.light)).frame(height: 0.5)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: MeeshySpacing.xxs) {
                    ForEach(Array(EmojiCategory.all.enumerated()), id: \.element.id) { index, category in
                        Button {
                            meeshyWithMotion(.morph, reduceMotion: reduceMotion) { selectedCategory = index }
                        } label: {
                            VStack(spacing: MeeshySpacing.xxs) {
                                Text(category.icon).font(MeeshyFont.relative(MeeshyFont.title3Size))
                                Text(category.name)
                                    .meeshyScaledFont(MeeshyFont.microSize, weight: .medium)
                                    .foregroundColor(selectedCategory == index
                                        ? (style == .dark ? .white : MeeshyColors.brandPrimary)
                                        : (style == .dark ? .white.opacity(0.4) : .gray))
                            }
                            .padding(.horizontal, MeeshySpacing.smPlus).padding(.vertical, MeeshySpacing.xsPlus)
                            .background(
                                RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                                    .fill(selectedCategory == index
                                        ? (style == .dark ? Color.white.opacity(MeeshyOpacity.light) : MeeshyColors.brandPrimary.opacity(MeeshyOpacity.light))
                                        : Color.clear)
                            )
                        }
                    }
                }.padding(.horizontal, MeeshySpacing.md)
            }.padding(.vertical, MeeshySpacing.xsPlus)
            EmojiGridPage(emojis: EmojiCategory.all[selectedCategory].emojis) { onSelect?($0) }
        }
        .background(Group {
            if !showsBackground {
                Color.clear
            } else if style == .dark {
                Rectangle().fill(.ultraThinMaterial).overlay(Rectangle().fill(Color.black.opacity(MeeshyOpacity.strong)))
            } else {
                Rectangle().fill(.regularMaterial)
            }
        })
    }
}

/// **La grille d'emojis** du clavier et de l'onglet Emoji du panneau d'ajout
/// (écran P5, #22112) : huit colonnes, l'emoji touché rebondit, sa taille suit
/// Dynamic Type et son mouvement lit les deux interrupteurs de mouvement réduit.
/// L'hôte choisit ce qu'elle montre (une catégorie, les récents) ; elle ne garde
/// que le rebond.
public struct EmojiGridPage: View {
    public let emojis: [String]
    public let onSelect: (String) -> Void

    @State private var tappedEmoji: String?
    @ScaledMetric(relativeTo: .largeTitle) private var emojiSize: CGFloat = MeeshyFont.displaySize
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    public init(emojis: [String], onSelect: @escaping (String) -> Void) {
        self.emojis = emojis
        self.onSelect = onSelect
    }

    public var body: some View {
        ScrollView {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: MeeshySpacing.xxs), count: 8), spacing: MeeshySpacing.sm) {
                ForEach(emojis, id: \.self) { emoji in
                    Button {
                        HapticFeedback.light()
                        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { tappedEmoji = emoji }
                        onSelect(emoji)
                    } label: {
                        Text(emoji).font(.system(size: emojiSize)).frame(maxWidth: .infinity, minHeight: 44)
                            .scaleEffect(tappedEmoji == emoji ? 1.3 : 1.0)
                            .meeshyMotion(.morph, value: tappedEmoji)
                    }
                    .accessibilityLabel(emoji)
                }
            }.padding(.horizontal, MeeshySpacing.smPlus).padding(.vertical, MeeshySpacing.xs)
        }
        .settling($tappedEmoji, to: nil, after: .milliseconds(150), animation: .default)
    }
}
