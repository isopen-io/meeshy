import SwiftUI
import MeeshySDK

/// **La marque de traduction (K51)** : tout contenu traduit porte la même marque
/// discrète, qui dit d'où il vient et rend l'original d'un geste. « Traduit de
/// l'italien · Voir l'original. »
///
/// Elle signale et bascule, elle ne résout rien : elle reçoit un nom de langue déjà
/// accordé et un booléen, jamais un code de langue ni un résolveur du Prisme. Aucun
/// état : `isShowingOriginal` lui est remis, et le même booléen choisit le texte de
/// l'hôte ET le libellé de la marque. Sans traduction, l'hôte ne la monte pas. Sans
/// `onToggle`, elle informe et ne promet aucun geste.
///
/// Avec sa bascule, elle occupe la largeur offerte (contenu calé au bord de début) :
/// c'est cette largeur, et non celle de son propre contenu, qui décide si la bascule
/// passe sous la mention. En `.action`, elle se réduit au glyphe et à son verbe et n'occupe
/// que leur largeur. `verb` : le verbe dit par l'hôte (« Voir en français »). `flag` : en `.action`, le drapeau déjà
/// résolu de la langue que le toucher donne ; il se montre à la place du verbe, qui reste dit (#26779).
///
/// `status` dit ce qui arrive à la version promise (#26426) : un anneau (K09) pendant qu'elle court, un signe et une
/// encre par état. En cours et en attente du réseau un toucher ne fait rien ; la tenir ouvre toujours la feuille.
/// `statusInk` : l'encre des états sur une couleur ou un média, où ni l'encre du texte ni celle d'un échec ne se lisent.
///
/// Un toucher bascule ; tenir la bascule ouvre la feuille de l'hôte (`onExplore`), au seuil qu'il donne
/// (`exploreHoldDuration`, celui du système sans lui), et ce relâcher-là ne bascule pas (`MeeshyHoldLatch`).
public struct MeeshyTranslationMark: View {
    private let sourceLanguageName: String?
    private let originalLanguageName: String?
    private let isShowingOriginal: Bool
    private let onToggle: (() -> Void)?
    private let density: MeeshyTranslationMarkDensity
    private let mode: MeeshyTranslationMarkMode?
    private let announcement: String?
    private let status: MeeshyTranslationMarkStatus
    private let statusInk: Color?
    private let tint: Color?
    private let tone: MeeshyGlassTone?
    private let onExplore: (() -> Void)?
    private let exploreHoldDuration: Double
    private let label: String?
    private let verb: String?
    private let flag: String?

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }
    @Environment(\.locale) private var locale
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: Double = 390
    @State private var hold = MeeshyHoldLatch()

    public init(sourceLanguageName: String?,
                originalLanguageName: String? = nil,
                isShowingOriginal: Bool = false,
                onToggle: (() -> Void)? = nil,
                density: MeeshyTranslationMarkDensity = .line,
                mode: MeeshyTranslationMarkMode? = nil,
                announcement: String? = nil,
                status: MeeshyTranslationMarkStatus = .ready,
                statusInk: Color? = nil,
                tint: Color? = nil,
                tone: MeeshyGlassTone? = nil,
                onExplore: (() -> Void)? = nil,
                exploreHoldDuration: Double = MeeshyTranslationMarkRecipe.defaultExploreHoldDuration,
                label: String? = nil,
                verb: String? = nil,
                flag: String? = nil) {
        self.sourceLanguageName = sourceLanguageName
        self.originalLanguageName = originalLanguageName
        self.isShowingOriginal = isShowingOriginal
        self.onToggle = onToggle
        self.density = density
        self.mode = mode
        self.announcement = announcement
        self.status = status
        self.statusInk = statusInk
        self.tint = tint
        self.tone = tone
        self.onExplore = onExplore
        self.exploreHoldDuration = exploreHoldDuration
        self.label = label
        self.verb = verb
        self.flag = flag
    }

    private var accent: Color { tint ?? .accentColor }

    private func color(_ ink: MeeshyTranslationMarkInk) -> Color {
        let isDark = colorScheme == .dark
        switch ink {
        case .accent: return accent
        case .muted:
            guard status != .ready, let statusInk else { return Color.secondary }
            return statusInk
        case .full: return statusInk ?? MeeshyColors.textPrimary(isDark: isDark)
        case .failure: return statusInk ?? (isDark ? MeeshyColors.error : MeeshyColors.errorInk)
        }
    }

    public var body: some View {
        let resolvedMode = MeeshyTranslationMarkRecipe.resolveMode(mode, isShowingOriginal: isShowingOriginal)
        let recipe = MeeshyTranslationMarkRecipe.resolve(density: density, mode: resolvedMode, hasToggle: onToggle != nil,
                                                         isPressed: false, status: status, width: width,
                                                         reduceMotion: reduceMotion, exploreHold: exploreHoldDuration)
        content(recipe: recipe, mode: resolvedMode)
            .frame(maxWidth: recipe.showsToggle && density != .action ? .infinity : nil, alignment: .leading)
            .background(GeometryReader { proxy in
                Color.clear.preference(key: MeeshyTranslationMarkWidthKey.self, value: Double(proxy.size.width))
            })
            .onPreferenceChange(MeeshyTranslationMarkWidthKey.self) { width = $0 }
    }

    @ViewBuilder
    private func content(recipe: MeeshyTranslationMarkRecipe, mode: MeeshyTranslationMarkMode) -> some View {
        switch density {
        case .icon:
            glyph(recipe: recipe, mode: mode)
        case .line:
            line(recipe: recipe, mode: mode)
        case .legend:
            line(recipe: recipe, mode: mode)
                .padding(.horizontal, MeeshySpacing.sm)
                .padding(.vertical, MeeshySpacing.xs)
                .meeshyGlass(in: RoundedRectangle(cornerRadius: 13, style: .continuous), tone: tone)
        case .action:
            action(recipe: recipe, mode: mode)
        }
    }

    private func glyph(recipe: MeeshyTranslationMarkRecipe, mode: MeeshyTranslationMarkMode) -> some View {
        sign(recipe.glyph, size: recipe.glyphSize, recipe: recipe).meeshyScaledFont(recipe.glyphSize, weight: .semibold)
    }

    /// Le signe à la police qu'on lui donne ; l'anneau suit la taille du texte du lecteur.
    @ViewBuilder
    private func sign(_ glyph: MeeshyTranslationMarkGlyph, size: Double, recipe: MeeshyTranslationMarkRecipe) -> some View {
        if let systemImage = glyph.systemImage {
            Image(systemName: systemImage)
                .foregroundStyle(color(recipe.glyphInk))
                .accessibilityHidden(true)
        } else {
            MeeshyProgressRing(progress: recipe.ringFraction, label: nil,
                               diameter: MeeshyFont.scaledPointSize(CGFloat(size), at: dynamicTypeSize),
                               tint: .solid(color(recipe.glyphInk)), showsPercent: false)
        }
    }

    /// Aux tailles d'accessibilité, le verbe passe à la ligne au lieu de se couper ; ailleurs, la rangée garde sa hauteur.
    static func actionLineLimit(at typeSize: DynamicTypeSize) -> Int { typeSize.isAccessibilitySize ? 2 : 1 }

    /// Le signe et son verbe, sur la hauteur de la cible ; ou le drapeau seul, entouré de ce que sa cible déborde.
    @ViewBuilder
    private func actionFace(recipe: MeeshyTranslationMarkRecipe, mode: MeeshyTranslationMarkMode) -> some View {
        if let flag {
            let side = recipe.tapTarget - 2 * MeeshyTranslationMarkRecipe.actionOverflow
            HStack(spacing: MeeshySpacing.xxs) {
                Text(verbatim: flag)
                    .meeshyScaledFont(MeeshyTranslationMarkRecipe.flagSize, weight: .semibold)
                    .foregroundStyle(color(recipe.toggleInk))
                    .fixedSize()
                if let flagSign = recipe.flagSign {
                    sign(flagSign, size: MeeshyTranslationMarkRecipe.flagSignSize, recipe: recipe)
                        .meeshyScaledFont(MeeshyTranslationMarkRecipe.flagSignSize, weight: .semibold)
                }
            }
            .frame(minWidth: side, minHeight: side)
            .padding(.all, MeeshyTranslationMarkRecipe.actionOverflow)
        } else {
            HStack(spacing: MeeshySpacing.xs) {
                sign(recipe.glyph, size: recipe.glyphSize, recipe: recipe)
                Text(verbatim: words(mode))
                    .lineLimit(Self.actionLineLimit(at: dynamicTypeSize)).multilineTextAlignment(.leading)
                    .foregroundStyle(color(recipe.toggleInk))
            }
            .meeshyScaledFont(recipe.textSize, weight: .semibold)
            .frame(minWidth: recipe.tapTarget, minHeight: recipe.tapTarget, alignment: .leading)
        }
    }

    /// Une seule cible, glyphe compris. Elle fait 44 pt sans pousser sa rangée : le surplus déborde.
    private func action(recipe: MeeshyTranslationMarkRecipe, mode: MeeshyTranslationMarkMode) -> some View {
        Button {
            guard !hold.consumesTap(), recipe.acceptsToggle else { return }
            onToggle?()
        } label: {
            actionFace(recipe: recipe, mode: mode).contentShape(Rectangle())
        }
        .buttonStyle(MeeshyTranslationMarkToggleStyle(recipe: recipe, reduceMotion: reduceMotion, hold: $hold))
        .padding(flag == nil ? Edge.Set.vertical : Edge.Set.all, -MeeshyTranslationMarkRecipe.actionOverflow)
        .accessibilityLabel(label ?? words(mode))
        .modifier(MeeshyTranslationMarkExplore(onExplore: onExplore, holdDuration: recipe.exploreHoldDuration,
                                               hold: $hold))
    }

    private func words(_ mode: MeeshyTranslationMarkMode) -> String {
        verb ?? MeeshyTranslationMarkWords.toggle(mode: mode, locale: locale)
    }

    @ViewBuilder
    private func line(recipe: MeeshyTranslationMarkRecipe, mode: MeeshyTranslationMarkMode) -> some View {
        let mention = mode == .announce ? (announcement ?? "") : MeeshyTranslationMarkWords.mention(
            mode: mode, languageName: mode == .original ? (originalLanguageName ?? sourceLanguageName) : sourceLanguageName,
            locale: locale)
        let layout = recipe.wrapsToggle
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.xxs))
            : AnyLayout(HStackLayout(spacing: recipe.separatorSpacing))
        layout {
            HStack(spacing: MeeshySpacing.xs) {
                glyph(recipe: recipe, mode: mode)
                Text(verbatim: mention)
                    .meeshyScaledFont(recipe.textSize, weight: mode == .announce ? .semibold : .regular)
                    .foregroundStyle(mode == .announce ? accent : Color.secondary)
                    .lineLimit(2)
                    .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: mention)
            }
            .accessibilityElement(children: .combine)
            if recipe.showsSeparator {
                Text(verbatim: "·").foregroundStyle(Color.secondary).accessibilityHidden(true)
            }
            if recipe.showsToggle { toggle(recipe: recipe, mode: mode) }
        }
    }

    private func toggle(recipe: MeeshyTranslationMarkRecipe, mode: MeeshyTranslationMarkMode) -> some View {
        Button {
            guard !hold.consumesTap(), recipe.acceptsToggle else { return }
            onToggle?()
        } label: {
            Text(verbatim: words(mode))
                .meeshyScaledFont(recipe.textSize, weight: .bold)
                .foregroundStyle(color(recipe.toggleInk))
                .frame(minWidth: recipe.tapTarget, minHeight: recipe.tapTarget, alignment: .leading)
        }
        .buttonStyle(MeeshyTranslationMarkToggleStyle(recipe: recipe, reduceMotion: reduceMotion, hold: $hold))
        .accessibilityLabel(label ?? words(mode))
        .accessibilityValue(MeeshyTranslationMarkWords.toggleValue(mode: mode, locale: locale))
        .modifier(MeeshyTranslationMarkExplore(onExplore: onExplore, holdDuration: recipe.exploreHoldDuration,
                                               hold: $hold))
    }
}

private struct MeeshyTranslationMarkWidthKey: PreferenceKey {
    static let defaultValue: Double = 390
    static func reduce(value: inout Double, nextValue: () -> Double) { value = nextValue() }
}

/// À l'appui seule la bascule répond : échelle et encre ; le glyphe et la mention ne bougent pas. L'état pressé dit
/// aussi au loquet qu'un appui commence, comme le bouton de verre : sous iOS 18 l'appui long ne dit pas son début.
struct MeeshyTranslationMarkToggleStyle: ButtonStyle {
    let recipe: MeeshyTranslationMarkRecipe
    let reduceMotion: Bool
    let hold: Binding<MeeshyHoldLatch>

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? MeeshyTranslationMarkRecipe.pressedScale : 1)
            .opacity(configuration.isPressed ? MeeshyTranslationMarkRecipe.pressedInkOpacity : 1)
            .adaptiveOnChange(of: configuration.isPressed) { _, pressed in
                if pressed { hold.wrappedValue.pressBegan() }
            }
    }
}

/// Tenir la bascule ouvre la feuille des langues de l'hôte, au seuil qu'il donne, doublé d'une action nommée. Le geste
/// est simultané : posé sur un bouton, un appui long ordinaire ne gagne jamais, le bouton garde le doigt (#25984). Le
/// bouton reçoit donc aussi le relâcher : le loquet le lui fait ignorer, et le début d'un nouvel appui le réarme, que
/// le geste le dise ou que le style du bouton le dise.
struct MeeshyTranslationMarkExplore: ViewModifier {
    let onExplore: (() -> Void)?
    let holdDuration: Double
    @Binding var hold: MeeshyHoldLatch

    func body(content: Content) -> some View {
        if let onExplore {
            content
                .simultaneousGesture(
                    LongPressGesture(minimumDuration: holdDuration,
                                     maximumDistance: MeeshyTranslationMarkRecipe.exploreHoldSlop)
                        .onChanged { _ in hold.pressBegan() }
                        .onEnded { _ in
                            hold.fire()
                            onExplore()
                        }
                )
                .accessibilityAction(named: Text("kit.translation_mark.explore", bundle: .module), onExplore)
        } else {
            content
        }
    }
}
