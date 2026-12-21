import SwiftUI
import MeeshyUI
import AVFoundation
import Combine
import MeeshySDK

// MARK: - Extracted from UniversalComposerBar.swift

// ============================================================================
// MARK: - Barre d'outils du haut
// ============================================================================
//
// Le repli, la pastille de langue et les portes de la ligne. La rangée
// d'outils n'existe plus (#24353, A1) : la baguette, la photo et le glissé
// de (+) la remplacent.

extension UniversalComposerBar {

    // ========================================================================
    // MARK: - Repli (#8642)
    // ========================================================================

    /// **Le ⌄ vit DANS le verre** (directive porteur 2026-09-29 : « doit être à
    /// l'intérieur, angle à droite de la plaque de verre »). Il flottait au-dessus
    /// de la plaque ; il ferme désormais la rangée d'outils, dont la bande
    /// `trailing` ne défile jamais — Dynamic Type ne peut pas le pousser hors de
    /// l'écran. Glyphe au format des outils (30 pt), cible de 44 pt.
    func foldButton(_ fold: ComposerFoldControl) -> some View {
        Button {
            for step in ComposerFoldTap.steps(panelOpen: showAttachOptions) {
                switch step {
                case .closePanel: closeAttachMenu()
                case .fold: fold.action()
                }
            }
        } label: {
            Image(systemName: fold.symbol)
                .font(.footnote.weight(.bold))
                .foregroundColor(iconTint)
                .frame(width: 30, height: 30)
                .meeshyGlass(in: Circle(), tone: .theme, isInteractive: true)
                .frame(width: ComposerBottomClearance.doorDiameter, height: ComposerBottomClearance.doorDiameter)
                .contentShape(Rectangle())
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .padding(.vertical, -7)
        .accessibilityLabel(fold.label)
        .accessibilityHint(fold.hint ?? "")
    }

    // ========================================================================
    // MARK: - Language Selector Pill
    // ========================================================================

    func languageSelectorPill(onPresentationChange: @escaping (Bool) -> Void) -> some View {
        ComposerLanguageMenu(options: availableLanguages, current: currentLangOption, tint: iconTint,
                             glassTint: style == .dark ? nil : iconTint.opacity(0.18), onChoose: chooseLanguage,
                             onPresentationChange: onPresentationChange)
    }

    private func chooseLanguage(_ lang: LanguageOption) {
        currentLanguage = lang.code
        onLanguageChange?(lang.code)
        if let detected = DetectedLanguage.find(code: lang.code) { textAnalyzer.lockToLanguage(detected) }
    }

}

// MARK: - Portes de la ligne

/// **Le ⌄ pendant une prise vocale** (#9893). La barre d'outils, qui le porte,
/// s'efface pendant l'enregistrement. Un hôte qui le demande
/// (`ComposerFoldControl.survivesRecording`) garde le ⌄ seul, tout à droite,
/// sur une rangée à lui ; les autres (fils, posts) gardent la barre nue.
nonisolated enum ComposerFoldPlacement {
    static func rowDuringRecording(isRecording: Bool, survivesRecording: Bool) -> Bool {
        isRecording && survivesRecording
    }
}

/// Le trait des portes de la ligne (#9173) : `.regular`, la même épaisseur perçue que les icônes du champ.
nonisolated enum ComposerGlassDoors {
    static let glyphWeight: Font.Weight = .regular
}

/// Le glyphe d'une porte de la bande (#9082) : 30 pt au trait des outils,
/// cible de 44 pt, à la couleur servie.
struct ComposerGlassDoorGlyph: View {
    let symbol: String
    let tint: Color
    /// Dans le champ, les portes se serrent (`ComposerBarMetrics.fieldDoorWidth`) ; ailleurs, 44 pt.
    var width: CGFloat = ComposerBottomClearance.doorDiameter

    var body: some View {
        Image(systemName: symbol)
            .font(.callout.weight(ComposerGlassDoors.glyphWeight))
            .foregroundColor(tint)
            .frame(width: min(width, 30), height: 30)
            .frame(width: width, height: ComposerBottomClearance.doorDiameter)
            .contentShape(Rectangle())
    }
}

/// **Le micro et la caméra : deux disques de verre du kit** (#24651), à la hauteur de la pastille de langue :
/// le micro avant la baguette, la caméra au bout du champ. Le verre est l'entrée du kit (`meeshyGlass`, Liquid
/// Glass sur iOS 26, dessiné avant), teinté comme la pastille ; le glyphe lit la loi de la barre (`iconTint`).
/// Sa cible de 44 pt de haut déborde du champ sans le grandir.
struct ComposerFieldGlassDisc: View {
    let symbol: String
    let tint: Color

    /// La hauteur de la pastille de langue : une ligne `caption2` et ses deux marges `xs`, qui suit Dynamic Type.
    @ScaledMetric(relativeTo: .caption2) private var side: CGFloat = ComposerFieldGlassDisc.pillSide
    static let pillSide: CGFloat = ComposerBarMetrics.fieldDiscSide

    var body: some View {
        Image(systemName: symbol)
            .font(.caption.weight(.semibold))
            .foregroundColor(tint)
            .frame(width: side, height: side)
            .meeshyGlass(in: Circle(), tone: .theme, tint: tint.opacity(0.18))
            .frame(width: max(side, ComposerBarMetrics.fieldDoorWidth), height: MeeshyControlSize.tapTarget)
            .contentShape(Rectangle())
            .padding(.vertical, -(MeeshyControlSize.tapTarget - ComposerBarMetrics.controlSide) / 2)
    }
}

/// **La caméra de l'angle, deux gestes** (#22113) : le toucher ouvre la
/// caméra ; l'appui long, la photothèque. Le relâcher d'un appui long n'ouvre
/// pas AUSSI la caméra (`ComposerHoldLatch`).
nonisolated enum ComposerCameraPress {
    static let longPressDuration: Double = 0.5
    static let longPressMaxMovement: CGFloat = 10
}

/// La porte caméra : un toucher, un appui long (si l'hôte sait ouvrir la
/// photothèque) et, pour VoiceOver, l'action nommée qui le double (loi 1).
struct ComposerCameraDoorButton: View {
    let tint: Color
    let onInteraction: (() -> Void)?
    let onCamera: () -> Void
    let onLongPress: (() -> Void)?
    var symbol = "camera.fill"
    var label: String? = nil

    @State private var hold = ComposerHoldLatch()

    var body: some View {
        Button(action: tap) {
            ComposerFieldGlassDisc(symbol: symbol, tint: tint)
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .modifier(ComposerCameraLongPress(perform: onLongPress.map { open in { fireLongPress(open) } },
                                          onPressBegan: { hold.pressBegan() }))
        .accessibilityLabel(label ?? String(localized: "composer.attach.camera", defaultValue: "Caméra", bundle: .main))
        .modifier(ComposerCameraLibraryAction(perform: onLongPress.map { open in { onInteraction?(); open() } }))
    }

    private func tap() {
        guard !hold.consumesTap() else { return }
        onInteraction?()
        onCamera()
    }

    private func fireLongPress(_ open: () -> Void) {
        hold.fire()
        onInteraction?()
        HapticFeedback.medium()
        open()
    }
}

private struct ComposerCameraLongPress: ViewModifier {
    let perform: (() -> Void)?
    let onPressBegan: () -> Void

    @ViewBuilder
    func body(content: Content) -> some View {
        if let perform {
            content.simultaneousGesture(
                LongPressGesture(minimumDuration: ComposerCameraPress.longPressDuration,
                                 maximumDistance: ComposerCameraPress.longPressMaxMovement)
                    .onChanged { _ in onPressBegan() }
                    .onEnded { _ in perform() }
            )
        } else {
            content
        }
    }
}

private struct ComposerCameraLibraryAction: ViewModifier {
    let perform: (() -> Void)?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let perform {
            content.accessibilityAction(named: Text(String(localized: "composer.a11y.openFullLibrary",
                                                           defaultValue: "Ouvrir toute la photothèque",
                                                           bundle: .main)), perform)
        } else {
            content
        }
    }
}

/// **La pastille de langue : « 🇫🇷 FR » sur une ligne, sans chevron** (#10366,
/// directive porteur 2026-10-12, qui remplace la pile drapeau/code de #9954).
/// Le toucher ouvre le menu des langues : la pastille n'a pas à l'annoncer par
/// un ⌄. Polices sémantiques, la pastille suit Dynamic Type ; la bande d'outils
/// défile si elle ne tient plus.
///
/// **Dans le champ, le code seul** (#23181) : le drapeau reste dans le
/// listing des langues du menu, la puce du champ le perd.
struct ComposerLanguagePillLabel: View {
    let flag: String
    let code: String
    var showsFlag = true

    init(flag: String, code: String, showsFlag: Bool = true) {
        self.flag = flag
        self.code = code
        self.showsFlag = showsFlag
    }

    static func parts(flag: String, code: String, showsFlag: Bool) -> [String] {
        (showsFlag ? [flag] : []) + [code.uppercased()]
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.xxs) {
            if showsFlag {
                Text(flag)
                    .font(.caption)
            }
            Text(code.uppercased())
                .font(.caption2).fontWeight(.semibold)
        }
        .lineLimit(1)
        .fixedSize()
        .padding(.horizontal, MeeshySpacing.sm)
        .padding(.vertical, MeeshySpacing.xs)
    }
}

/// Le repli qu'un hôte confie à la barre (#8642) : son glyphe, son libellé
/// VoiceOver et son geste. La barre le pose ; l'hôte décide QUAND il existe.
struct ComposerFoldControl {
    let symbol: String
    let label: String
    var hint: String? = nil
    /// Le ⌄ reste visible pendant une prise vocale (`ComposerFoldPlacement`).
    var survivesRecording: Bool = false
    /// Le ⌄ reste visible panneau d'ajout ouvert (`ComposerToolbarRowLaw.survivors`).
    var survivesPanel: Bool = true
    let action: () -> Void
}
