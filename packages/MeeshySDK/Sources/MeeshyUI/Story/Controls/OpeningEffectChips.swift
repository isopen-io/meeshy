import SwiftUI
import MeeshySDK

/// Rangée de chips de sélection de l'animation d'OUVERTURE du slide courant
/// (`effects.opening`, rendue par `StoryRenderer.applyOpening` au passage
/// edit→play et par l'export AVCompositor).
///
/// Partagée entre la sheet ⋯ Transitions (C7) et le panneau Fond du band
/// (C1 — accès gestuel : FAB Fond → band → chips ; swipe-down pour fermer).
/// Une seule UI, une seule source de vérité : `viewModel.openingEffect` —
/// la persistance passe par la chaîne `granularCanvasSync` (pas de callback
/// de sync à câbler par surface).
/// **`public` parce que le composer unifié monte la MÊME vue** (#4403).
///
/// Le panneau « Fond » de l'atelier porte deux choses — les couleurs ET cette
/// rangée. La bande de fond du plateau ne portait que les couleurs : l'effet
/// d'ouverture d'une scène y était inatteignable, et le manque ne se voyait
/// pas en composant, puisque cet effet ne se joue qu'à la LECTURE.
///
/// L'emprunt se fait par EXTRACTION, jamais par copie — règle du #4035 : un
/// corps, deux montages. Cette vue s'y prêtait déjà sans rien changer, ses
/// deux entrées étant opaques (`selection`, `onSelect`) : elle ne connaît ni
/// le ViewModel, ni la surface qui la monte.
public struct OpeningEffectChips: View {
    let selection: StoryTransitionEffect?
    let onSelect: (StoryTransitionEffect?) -> Void

    /// **La surface qui PORTE les puces est-elle sombre en permanence ?**
    ///
    /// Sans ce drapeau, les puces suivent `colorScheme` — le thème de
    /// l'APPAREIL. C'est juste sous l'atelier, dont le band est opaque et suit
    /// le thème ; c'est faux sur le plateau du composer, **sombre en
    /// permanence**. Un appareil en thème CLAIR y peignait alors un texte
    /// `indigo950` sur un fond sombre : les puces non sélectionnées existaient
    /// dans l'arbre d'accessibilité, avec leur libellé et leur cadre, et
    /// n'étaient PAS VISIBLES. Défaut mesuré au simulateur.
    ///
    /// C'est la même règle que `ComposerTopBar` documente pour sa croix de
    /// fermeture : sur une surface qui ne suit pas le thème, une couleur
    /// adaptative peint du sombre sur du sombre dès que l'appareil quitte la
    /// nuit.
    public var onDarkSurface: Bool = false

    /// Ce que la rangée NOMME au lecteur d'écran ; l'ouverture par défaut (la
    /// même vue sert aussi l'effet de sortie).
    let label: String?

    public init(selection: StoryTransitionEffect?,
                onDarkSurface: Bool = false,
                label: String? = nil,
                onSelect: @escaping (StoryTransitionEffect?) -> Void) {
        self.selection = selection
        self.onDarkSurface = onDarkSurface
        self.label = label
        self.onSelect = onSelect
    }

    /// `singleOrNone` parce que retoucher l'effet choisi doit REMONTER à
    /// l'hôte : il rejoue la transition. La sélection reste celle qu'il rend.
    public var body: some View {
        MeeshyChipRow(
            Self.choices.map {
                MeeshyChip(id: $0, title: $0.map(Self.title(for:)) ?? Self.noneTitle)
            },
            selection: [selection],
            label: label ?? Self.defaultLabel,
            mode: .singleOrNone,
            surface: onDarkSurface ? .onMedia : .theme,
            inset: MeeshySpacing.xxs,
            onChange: { _, effet in onSelect(effet) }
        )
    }

    static var choices: [StoryTransitionEffect?] { [nil] + StoryTransitionEffect.allCases }

    private static var noneTitle: String {
        String(localized: "story.composer.openingNone", defaultValue: "Aucune", bundle: .module)
    }

    private static var defaultLabel: String {
        String(localized: "story.composer.openingEffect", defaultValue: "Effet d'ouverture", bundle: .module)
    }

    /// Titre localisé d'un effet — vit ici (MeeshyUI) et pas sur
    /// `StoryTransitionEffect` lui-même (MeeshySDK core, sans bundle de
    /// ressources/catalogue de chaînes) : le modèle reste pur, l'affichage
    /// est un souci UI. Anciennement `StoryTransitionEffect.label`, qui
    /// renvoyait des littéraux FR bruts jamais localisés (« Fondu »/
    /// « Glissement »/« Révélation » visibles quelle que soit la langue
    /// device — même classe de bug que C12/C17).
    static func title(for effect: StoryTransitionEffect) -> String {
        switch effect {
        case .fade:
            return String(localized: "story.composer.opening.fade", defaultValue: "Fondu", bundle: .module)
        case .zoom:
            return String(localized: "story.composer.opening.zoom", defaultValue: "Zoom", bundle: .module)
        case .slide:
            return String(localized: "story.composer.opening.slide", defaultValue: "Glissement", bundle: .module)
        case .reveal:
            return String(localized: "story.composer.opening.reveal", defaultValue: "Révélation", bundle: .module)
        }
    }
}
