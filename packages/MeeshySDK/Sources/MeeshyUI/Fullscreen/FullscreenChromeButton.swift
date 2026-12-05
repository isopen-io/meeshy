import SwiftUI

/// **La teinte d'un bouton posé sur un média.**
public nonisolated enum FullscreenChromeTone: Equatable, Sendable {
    /// Glyphe `mediaChromeForeground`, verre teinté `mediaChromeFill` : lisible sur
    /// n'importe quelle image, sans mesure. Le défaut.
    case onMedia
    /// Glyphe `glassControlForeground()`, verre nu : suit le `colorScheme` de
    /// l'environnement. Pour l'hôte qui pose ce schéma d'après la luminance du média
    /// (#6693) — sans lui, le glyphe serait indigo sur une image sombre en thème clair.
    case adaptive
}

/// **Le disque du chrome plein écran — ce qu'on VOIT** (#8878).
///
/// Un glyphe figé dans un disque de verre de `FullscreenChromeMetrics.discDiameter`,
/// entouré d'une cible pleine de `FullscreenChromeMetrics.tapTarget`. Sert de libellé
/// à un `Button` (`FullscreenChromeButton`) comme à un `Menu` (`FullscreenMoreMenu`).
public struct FullscreenChromeDisc: View {

    private let systemImage: String
    private let badgeSystemImage: String?
    private let tone: FullscreenChromeTone
    private let activeTint: Color?
    private let isBusy: Bool

    public init(systemImage: String,
                badgeSystemImage: String? = nil,
                tone: FullscreenChromeTone = .onMedia,
                activeTint: Color? = nil,
                isBusy: Bool = false) {
        self.systemImage = systemImage
        self.badgeSystemImage = badgeSystemImage
        self.tone = tone
        self.activeTint = activeTint
        self.isBusy = isBusy
    }

    public var body: some View {
        glyph
            .overlay(alignment: .topTrailing) { badge }
            .opacity(isBusy ? 0 : 1)
            .overlay { busyRing }
            .frame(width: FullscreenChromeMetrics.discDiameter,
                   height: FullscreenChromeMetrics.discDiameter)
            .meeshyGlass(in: Circle(),
                         tint: tone == .onMedia ? MeeshyColors.mediaChromeFill : nil,
                         isInteractive: true)
            // Le pointeur d'iPad soulève le disque (règle 8) ; le toucher n'y voit rien.
            .meeshyPointerLift(in: Circle())
            .meeshyMotion(.rise, value: isBusy)
            .frame(width: FullscreenChromeMetrics.tapTarget,
                   height: FullscreenChromeMetrics.tapTarget)
            .contentShape(Rectangle())
    }

    private var glyph: some View {
        Image(systemName: systemImage)
            .font(.system(size: FullscreenChromeMetrics.discGlyphSize, weight: .semibold))
            .modifier(FullscreenChromeInk(tone: tone, activeTint: activeTint))
    }

    /// **Une opération en cours garde la FORME** (#21858) : l'anneau du kit se
    /// pose DANS le disque, au lieu d'un indicateur nu qui faisait sauter le
    /// bouton. Muet : le nom du contrôle ne change pas.
    @ViewBuilder
    private var busyRing: some View {
        if isBusy {
            MeeshyProgressRing(progress: nil, label: nil,
                               diameter: FullscreenChromeMetrics.discDiameter, showsPercent: false)
                .accessibilityHidden(true)
                .meeshyTransition(.opacity)
        }
    }

    @ViewBuilder
    private var badge: some View {
        if let badgeSystemImage {
            Image(systemName: badgeSystemImage)
                .font(.system(size: MeeshyIconSize.xxs, weight: .black))
                .modifier(FullscreenChromeInk(tone: tone, activeTint: activeTint))
                .offset(x: MeeshySpacing.xsPlus, y: -MeeshySpacing.xs)
                .accessibilityHidden(true)
        }
    }
}

/// L'encre d'un glyphe du chrome : la teinte d'un état ACTIF d'abord, la tonalité sinon.
struct FullscreenChromeInk: ViewModifier {
    let tone: FullscreenChromeTone
    let activeTint: Color?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let activeTint {
            content.foregroundStyle(activeTint)
        } else if tone == .onMedia {
            content.foregroundStyle(MeeshyColors.mediaChromeForeground)
        } else {
            content.glassControlForeground()
        }
    }
}

/// **Un bouton du chrome plein écran** : le disque, son geste, son libellé VoiceOver.
public struct FullscreenChromeButton: View {

    private let systemImage: String
    private let label: String
    private let hint: String?
    private let badgeSystemImage: String?
    private let tone: FullscreenChromeTone
    private let isActive: Bool
    private let activeTint: Color?
    private let action: () -> Void

    public init(systemImage: String,
                label: String,
                hint: String? = nil,
                badgeSystemImage: String? = nil,
                tone: FullscreenChromeTone = .onMedia,
                isActive: Bool = false,
                activeTint: Color? = nil,
                action: @escaping () -> Void) {
        self.systemImage = systemImage
        self.label = label
        self.hint = hint
        self.badgeSystemImage = badgeSystemImage
        self.tone = tone
        self.isActive = isActive
        self.activeTint = activeTint
        self.action = action
    }

    public var body: some View {
        Button {
            HapticFeedback.light()
            action()
        } label: {
            FullscreenChromeDisc(systemImage: systemImage,
                                 badgeSystemImage: badgeSystemImage,
                                 tone: tone,
                                 activeTint: isActive ? activeTint : nil)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityHint(hint ?? "")
        .accessibilityAddTraits(isActive ? [.isSelected] : [])
        .accessibilityShowsLargeContentViewer {
            Label { Text(label) } icon: { Image(systemName: systemImage) }
        }
    }
}

public nonisolated enum FullscreenExitStyle: Sendable, Equatable {
    case close
    case back

    public var systemImage: String {
        switch self {
        case .close: FullscreenChromeSymbol.close
        case .back: FullscreenChromeSymbol.back
        }
    }

    public var labelKey: String {
        switch self {
        case .close: "common.close"
        case .back: "common.back"
        }
    }
}

/// **La porte de sortie** — `xmark`, ou `chevron.backward` pour une navigation qu'on quitte aussi par le bord (#9931), au bord de DÉBUT de lecture de la barre haute
/// (à gauche, à droite en arabe), la même dans chaque visualiseur.
public struct FullscreenCloseButton: View {

    private let tone: FullscreenChromeTone
    private let exit: FullscreenExitStyle
    private let hint: String?
    private let action: () -> Void

    public init(tone: FullscreenChromeTone = .onMedia,
                exit: FullscreenExitStyle = .close,
                hint: String? = nil,
                action: @escaping () -> Void) {
        self.tone = tone
        self.exit = exit
        self.hint = hint
        self.action = action
    }

    private var label: String {
        switch exit {
        case .close: String(localized: "common.close", defaultValue: "Fermer", bundle: .module)
        case .back: String(localized: "common.back", defaultValue: "Retour", bundle: .module)
        }
    }

    public var body: some View {
        FullscreenChromeButton(
            systemImage: exit.systemImage,
            label: label,
            hint: hint,
            tone: tone,
            action: action
        )
    }
}

/// **Le nom du ⋯ plein écran — UN, porté par l'atome** (#8918). Aucune
/// visionneuse ne le recouvre : le même contrôle s'annonçait « Autres actions »
/// dans la galerie et « Options de la story » dans la story.
public enum FullscreenMoreMenuLabel {
    public static var text: String {
        String(localized: "media.video.more_options", defaultValue: "Plus d'options", bundle: .module)
    }
}

/// **Le menu « Plus d'options »** — `ellipsis`, au bord de FIN de la barre haute.
/// Le contenu (copier, partager, enregistrer, signaler…) reste à l'hôte.
public struct FullscreenMoreMenu<Content: View>: View {

    private let tone: FullscreenChromeTone
    private let isBusy: Bool
    private let onPresentationChange: ((Bool) -> Void)?
    private let content: Content

    /// `onPresentationChange` dit l'ouverture (`true`) et la fermeture
    /// (`false`) du menu : un `Menu` n'a aucun état observable, mais son
    /// contenu n'apparaît qu'à l'ouverture et disparaît à la fermeture. Un
    /// lecteur qui doit savoir que son menu est ouvert (une story qui boucle
    /// au lieu d'avancer, #9821) l'écoute.
    public init(tone: FullscreenChromeTone = .onMedia,
                isBusy: Bool = false,
                onPresentationChange: ((Bool) -> Void)? = nil,
                @ViewBuilder content: () -> Content) {
        self.tone = tone
        self.isBusy = isBusy
        self.onPresentationChange = onPresentationChange
        self.content = content()
    }

    public var body: some View {
        Menu {
            content
                .onAppear { onPresentationChange?(true) }
                .onDisappear { onPresentationChange?(false) }
        } label: {
            FullscreenChromeDisc(systemImage: FullscreenChromeSymbol.more, tone: tone, isBusy: isBusy)
        }
        .accessibilityLabel(FullscreenMoreMenuLabel.text)
        .accessibilityShowsLargeContentViewer {
            Label { Text(FullscreenMoreMenuLabel.text) } icon: { Image(systemName: FullscreenChromeSymbol.more) }
        }
    }
}
