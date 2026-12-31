import SwiftUI

/// Métriques du header repliable. TOUT y est `nonisolated` : ce sont des
/// constantes de layout et une courbe pure, lisibles depuis n'importe quel
/// contexte — y compris les suites de tests, qui tournent hors du MainActor
/// alors que `MeeshyUI` isole tout dessus par défaut (SE-0466).
public enum CollapsibleHeaderMetrics {
    nonisolated public static var expandedHeight: CGFloat { 64 }
    nonisolated public static var collapsedHeight: CGFloat { 44 }

    /// Marge horizontale de la rangée de la barre.
    nonisolated public static var barHorizontalPadding: CGFloat { 12 }

    /// Gouttière des chromes RONDS du header. Un disque n'occupe pas son
    /// carré : sa marge optique se mesure au point le plus proche du bord,
    /// pas à un cadre. À la marge de texte (16 pt) il affleure. Alignée à
    /// l'origine sur celle des boutons flottants isolés
    /// (`FreeFloatingButtonsContainer.minEdgePadding` = 20 pt), mais un
    /// troisième signalement (2026-08-16, (+) de la liste de conversation)
    /// a montré que 20 pt ne suffit pas pour la PAIRE de disques que
    /// `AdaptiveGlassContainer` fond en un seul halo `GlassEffectContainer`
    /// (iOS 26) — le reflet spéculaire du groupe déborde visuellement le
    /// frame de layout, réduisant l'écart perçu. Portée désormais PROPRE au
    /// header (ne touche plus les boutons flottants isolés, jamais signalés).
    nonisolated public static var roundChromeEdgeGutter: CGFloat { 28 }

    /// Marge SUPPLÉMENTAIRE réservée aux boutons d'action, à droite. S'ajoute
    /// à `barHorizontalPadding` pour atteindre `roundChromeEdgeGutter` : à
    /// 12 pt puis à 16 pt, un cercle de verre de 40 pt affleurait encore le
    /// bord de l'écran (retours user 2026-08-14 puis 2026-08-15 sur (+) de la
    /// liste et (map) du feed).
    ///
    /// Vit ICI et pas dans chaque écran : posée par call site, elle dérive —
    /// le feed iPad portait son propre `.padding(.trailing, 12)`, la liste de
    /// conversations rien du tout, et c'est cette dérive qui a laissé deux
    /// boutons au bord.
    nonisolated public static var trailingActionsInset: CGFloat {
        roundChromeEdgeGutter - barHorizontalPadding
    }

    /// Diamètre des chromes RONDS du header — le retour à gauche, les actions à
    /// droite (#6480). Un seul chiffre pour les deux bords d'une même barre.
    nonisolated public static var roundChromeDiameter: CGFloat { 40 }

    /// Marge SUPPLÉMENTAIRE du retour, à gauche : le MIROIR de
    /// `trailingActionsInset` (#6480, directive porteur 2026-09-14 : « (<) en
    /// Liquid Glass, bien aligné »). Devenu un disque de verre, le retour a les
    /// mêmes raisons que les actions de ne pas affleurer le bord ; une gouttière
    /// posée d'un seul côté se voit.
    nonisolated public static var leadingBackInset: CGFloat { trailingActionsInset }

    /// Écart entre la fente du titre (ou la trail qui l'occupe) et la grappe
    /// d'actions. Porté par les ACTIONS, JAMAIS par un `Spacer` frère : la
    /// fente réclame `maxWidth: .infinity` avec `layoutPriority(1)` et se sert
    /// avant les priorités 0, à qui il ne reste alors rien à proposer — or un
    /// `Spacer` à qui l'on propose 0 rend quand même son `minLength`, et la
    /// rangée dépasse d'autant la largeur proposée. Réservé avec les actions
    /// (priorité 2), cet écart ne peut rien faire déborder.
    nonisolated public static var titleActionsGap: CGFloat { 8 }

    /// Courbe de révélation [0, 1] d'une rangée qui se pose SOUS la barre une
    /// fois le contenu défilé (la bande compacte de stories, quand le grand
    /// rail est passé sous l'en-tête). `scrollOffset` est l'offset négatif que
    /// l'en-tête consomme déjà (0 au repos, plus négatif à mesure que le contenu
    /// monte) ; `start` / `end` sont les distances de défilement (points
    /// positifs) où la rangée commence et finit de paraître. Pure, donc
    /// testable hors du MainActor sous l'isolation par défaut de MeeshyUI.
    nonisolated public static func pinnedAccessoryReveal(
        scrollOffset: CGFloat,
        start: CGFloat,
        end: CGFloat
    ) -> CGFloat {
        let scrolled = -scrollOffset
        guard end > start else { return scrolled >= end ? 1 : 0 }
        return min(1, max(0, (scrolled - start) / (end - start)))
    }

    /// Distance de défilement (points) où la bande épinglée commence à
    /// paraître sous la barre. Dérivée de la mise en page : le grand rail
    /// (120 pt + 8 pt de marge haute) vit sous l'en-tête déployé de 64 pt et
    /// a disparu derrière la barre repliée après ~148 pt de course — la bande
    /// se révèle sur les ~70 derniers points.
    nonisolated public static var pinnedBandRevealStart: CGFloat { 78 }

    /// Distance de défilement (points) où la bande épinglée est entièrement
    /// posée sous la barre.
    nonisolated public static var pinnedBandRevealEnd: CGFloat { 148 }

    /// Hauteur de la bande une fois entièrement révélée : une rangée d'anneaux
    /// `.storyTrayCompact` (avatar de 36 pt + 6 pt d'anneau de story) et sa
    /// respiration. Partagée avec la bande côté app, pour que l'en-tête et son
    /// contenu ne dérivent jamais l'un de l'autre.
    ///
    /// 56 → 48 le 2026-08-22, avec le passage des anneaux de 44 à 36 : la
    /// bande réservait plus de hauteur que son contenu n'en occupait.
    /// 48 → 54 avec #20532 : l'humeur d'un avatar décoré se pose hors de son
    /// cadre, donc plus bas ; à 48, la bande la rognait.
    nonisolated public static var pinnedBandHeight: CGFloat { 54 }

    /// Hauteur du chrome ÉPINGLÉ une fois le contenu défilé : la barre repliée
    /// et, sous elle, la bande révélée (#24573). C'est la cote sous laquelle
    /// une ligne d'épinglage (en-têtes de section collants) doit se poser pour
    /// ne jamais passer sous la bande.
    ///
    /// Elle DÉPASSE `expandedHeight`, et c'est voulu : le titre et ses actions
    /// ne cèdent plus leur rangée à la bande (directive porteur, #24573),
    /// donc la bande s'AJOUTE à la barre. Ce que l'écran rend au contenu, c'est
    /// le grand rail, qui part avec lui.
    nonisolated public static var pinnedChromeHeight: CGFloat {
        collapsedHeight + pinnedBandHeight
    }

    /// Courbe de révélation de la bande épinglée sur son intervalle canonique.
    /// Source unique : l'en-tête n'en fait rien (sa rangée ne cède rien), la
    /// bande côté app s'y dimensionne.
    nonisolated public static func pinnedBandReveal(scrollOffset: CGFloat) -> CGFloat {
        pinnedAccessoryReveal(
            scrollOffset: scrollOffset,
            start: pinnedBandRevealStart,
            end: pinnedBandRevealEnd
        )
    }
}

public struct CollapsibleHeader<LeadingContent: View, TitleContent: View, TrailingContent: View, CenterContent: View>: View {
    let title: String
    let subtitle: String?
    let scrollOffset: CGFloat
    let showBackButton: Bool
    let onBack: (() -> Void)?
    let titleColor: Color
    let backArrowColor: Color
    let backgroundColor: Color
    let leading: (() -> LeadingContent)?
    let titleView: (() -> TitleContent)?
    let trailing: () -> TrailingContent
    let centerReveal: (() -> CenterContent)?
    /// Contenu optionnel rendu DANS l'en-tête, sous la barre du titre et des
    /// actions, sur la même surface. Deux usages, une seule fente :
    /// une rangée PERMANENTE (les sous-onglets du hub de découverte), ou une
    /// rangée qui ne paraît qu'une fois le contenu défilé (la bande compacte
    /// de stories, qui porte elle-même sa hauteur révélée).
    ///
    /// La barre ne lui cède RIEN (#24573, directive porteur) :
    /// le titre et ses actions restent visibles, lisibles par VoiceOver et
    /// touchables à tout défilement. Il a existé une seconde fente,
    /// `titleAccessory`, qui échangeait le titre contre la bande ; elle est
    /// partie avec l'échange.
    ///
    /// Effacé de type (`AnyView`) pour ne pas ajouter un cinquième paramètre
    /// générique à chaque site d'appel ; c'est une fente unique et stable,
    /// rendue une fois — pas une cellule de liste.
    let accessory: (() -> AnyView)?

    /// Ce que le disque de tête DIT : revenir dans une pile, ou fermer une
    /// feuille (#16676). Un écran présenté en feuille ne remonte nulle part ;
    /// un chevron « Retour » y promettrait une pile qui n'existe pas.
    var leadingGlyph: CollapsibleHeaderBackGlyph = .back

    public static var expandedHeight: CGFloat { 64 }
    public static var collapsedHeight: CGFloat { 44 }

    public init(
        title: String,
        subtitle: String? = nil,
        scrollOffset: CGFloat,
        showBackButton: Bool = true,
        onBack: (() -> Void)? = nil,
        titleColor: Color,
        backArrowColor: Color,
        backgroundColor: Color,
        @ViewBuilder leading: @escaping () -> LeadingContent,
        @ViewBuilder titleView: @escaping () -> TitleContent,
        @ViewBuilder trailing: @escaping () -> TrailingContent = { EmptyView() },
        accessory: (() -> AnyView)? = nil
    ) where CenterContent == EmptyView {
        self.title = title
        self.subtitle = subtitle
        self.scrollOffset = scrollOffset
        self.showBackButton = showBackButton
        self.onBack = onBack
        self.titleColor = titleColor
        self.backArrowColor = backArrowColor
        self.backgroundColor = backgroundColor
        self.leading = leading
        self.titleView = titleView
        self.trailing = trailing
        self.centerReveal = nil
        self.accessory = accessory
    }

    public var progress: CGFloat {
        min(1, max(0, -scrollOffset / 60))
    }

    /// Reveal curve for the centered slot. Stays fully hidden during the first
    /// 60% of the collapse, then fades linearly to fully visible at full
    /// collapse — gives the "author appears once the inline header scrolled
    /// away" feel (style X). Pure + `nonisolated` so it is testable off the
    /// MainActor under MeeshyUI's default isolation.
    nonisolated public static func revealOpacity(forProgress progress: CGFloat) -> CGFloat {
        let start: CGFloat = 0.6
        guard progress > start else { return 0 }
        return min(1, (progress - start) / (1 - start))
    }

    /// `true` when a centered reveal slot (e.g. the post-author chip) is supplied.
    private var hasReveal: Bool { centerReveal != nil }

    /// Hauteur repliée — 1,3× les 44 pt standard quand une révélation centrée
    /// est présente, pour que la pastille insérée (avatar + nom + compteurs)
    /// ait sa place et se centre sur la partie opaque du dégradé. Sinon la
    /// hauteur standard : la rangée du titre ne grandit plus pour héberger une
    /// bande, qui a sa rangée à elle sous la barre.
    private var effectiveCollapsedHeight: CGFloat {
        hasReveal ? Self.collapsedHeight * 1.3 : Self.collapsedHeight
    }

    private var headerHeight: CGFloat {
        lerp(Self.expandedHeight, effectiveCollapsedHeight, progress)
    }

    private var titleSize: CGFloat {
        lerp(24, 17, progress)
    }

    private var titleWeight: Font.Weight {
        progress < 0.5 ? .bold : .semibold
    }

    private var titleBottomPadding: CGFloat {
        lerp(6, 0, progress)
    }

    private var backArrowSize: CGFloat {
        lerp(18, 16, progress)
    }

    private var showExpandedSubtitle: Bool {
        subtitle != nil && progress < 0.7
    }

    private var showCollapsedSubtitle: Bool {
        subtitle != nil && progress > 0.7
    }

    private func lerp(_ a: CGFloat, _ b: CGFloat, _ t: CGFloat) -> CGFloat {
        a + (b - a) * t
    }

    private func makeSubtitleText(_ text: String, size: CGFloat, opacity: Double) -> Text {
        Text(text)
            .font(.system(size: size))
            .foregroundColor(titleColor.opacity(opacity))
    }

    public var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .center, spacing: 0) {
                if showBackButton {
                    backButton
                }

                if let leading {
                    leading()
                        .scaleEffect(lerp(1.0, 0.8, progress), anchor: .leading)
                        .padding(.leading, showBackButton ? 0 : 8)
                }

                // Le titre. Il se réduit avec le repli de la barre et ne cède
                // sa place à rien : la bande de stories a sa rangée, sous la
                // barre (`accessory`).
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    if let titleView {
                        titleView()
                            .scaleEffect(lerp(1.0, 0.65, progress), anchor: .leading)
                    } else {
                        Text(title)
                            .font(.system(size: titleSize, weight: titleWeight, design: .rounded))
                            .foregroundStyle(titleColor)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                            // Un EN-TÊTE pour le rotor de VoiceOver (#6481) : les pages
                            // de Réglages le posaient sur leur titre fait main, et le
                            // perdaient en montant ce composant.
                            .accessibilityAddTraits(.isHeader)
                    }

                    if showExpandedSubtitle {
                        makeSubtitleText(subtitle ?? "", size: lerp(15, 12, progress), opacity: 0.6)
                            .lineLimit(1)
                            .opacity(Double(1.0 - min(1.0, progress / 0.6)))
                    }
                }
                .padding(.leading, showBackButton ? 0 : 16)

                if showCollapsedSubtitle {
                    makeSubtitleText(subtitle ?? "", size: 12, opacity: 0.5)
                        .lineLimit(1)
                        .padding(.leading, MeeshySpacing.sm)
                        .opacity(max(0, (progress - 0.7) / 0.3))
                        .allowsHitTesting(false)
                }

                // `minLength: 0` — l'écart titre ↔ actions est porté par les
                // actions (`titleActionsGap`). Ce `Spacer` ne sert qu'à pousser
                // les actions à droite ; toute longueur minimale ici ferait
                // déborder la rangée dès que le titre est élastique.
                Spacer(minLength: 0)

                // Chrome de taille FIXE, servi avant le titre. La priorité et
                // la gouttière sont ce qui a sorti le (+) de la liste et le
                // (map) du feed de derrière le bord (retour user 2026-08-14,
                // trois signalements) : un titre élastique ne les repousse pas.
                trailing()
                    .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
                    .layoutPriority(2)
                    // L'écart avec le titre appartient
                    // aux ACTIONS, pas au `Spacer` : réservé avec elles au titre
                    // de la priorité 2, il ne peut pas élargir la rangée — et il
                    // ne se glisse pas entre le titre et son sous-titre replié,
                    // ce qu'un padding porté par la fente aurait fait.
                    .padding(.leading, CollapsibleHeaderMetrics.titleActionsGap)
                    .padding(.trailing, CollapsibleHeaderMetrics.trailingActionsInset)
            }
            .padding(.horizontal, CollapsibleHeaderMetrics.barHorizontalPadding)
            .padding(.bottom, titleBottomPadding)
            // With a reveal the chip is vertically centered in the taller header
            // (the bottom edge stays faded/transparent); otherwise the title sits
            // at the bottom, near the scroll content, as before.
            .frame(height: headerHeight, alignment: hasReveal ? .center : .bottom)
            .overlay(alignment: hasReveal ? .center : .bottom) {
                if let centerReveal {
                    centerReveal()
                        .padding(.horizontal, 48)   // réserve l'espace du back button (gauche) + trailing (droite)
                        .padding(.bottom, hasReveal ? 0 : titleBottomPadding)
                        .opacity(Double(Self.revealOpacity(forProgress: progress)))
                        .offset(y: lerp(6, 0, Self.revealOpacity(forProgress: progress)))
                        .allowsHitTesting(Self.revealOpacity(forProgress: progress) > 0.5)
                        .accessibilityHidden(Self.revealOpacity(forProgress: progress) < 0.5)
                }
            }

            // La rangée sous la barre, sur la même surface : des sous-onglets
            // permanents, ou la bande compacte de stories une fois le contenu
            // défilé. Elle n'a aucun voisin dans sa rangée : c'est elle qui
            // décide de sa largeur et de sa hauteur.
            if let accessory {
                accessory()
            }

            Divider()
                .opacity(Double(progress) * 0.3)
        }
        .frame(maxWidth: .infinity)
        .background(headerBackground)
    }

    /// Header surface — generalised for ALL screens using this header: an
    /// `.ultraThinMaterial` blur + a `backgroundColor` tint, both masked to fade
    /// from a readable blur at the top to fully transparent at the bottom edge, so
    /// the scroll content (list rows, etc.) passing under the lower edge stays
    /// visible instead of being clipped by an opaque bar.
    ///
    /// Le fondu est un fondu ALPHA du verre : la surface est donc composée hors
    /// écran, et cette couche est recomposée de façon instable — le header
    /// clignote entre gris opaque et transparent ~toutes les 1,5 s, sans le
    /// moindre re-render SwiftUI (mesuré au simulateur iOS 18.2 : 3 bascules en
    /// 5 s, amplitude 1,2 de luminance ; `.compositingGroup()` divise l'amplitude
    /// par deux sans supprimer les bascules). Ce dégradé est CONSERVÉ tel quel
    /// par choix produit — clignotement assumé, ne pas « corriger » en peignant
    /// le fondu : cela alourdit le bas du header.
    private var headerBackground: some View {
        Rectangle()
            .fill(.ultraThinMaterial)
            .overlay(
                LinearGradient(
                    stops: [
                        .init(color: backgroundColor.opacity(MeeshyOpacity.heavy), location: 0),
                        .init(color: backgroundColor.opacity(MeeshyOpacity.strong), location: 0.5),
                        .init(color: backgroundColor.opacity(0.0), location: 1.0),
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                )
            )
            .mask(
                Rectangle().fill(
                    LinearGradient(
                        stops: [
                            .init(color: .black, location: 0),
                            .init(color: .black, location: 0.5),
                            .init(color: .clear, location: 1.0),
                        ],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
            )
            .ignoresSafeArea(edges: .top)
            .allowsHitTesting(false)
    }

    /// Le retour est un DISQUE DE VERRE (#6480), du diamètre des actions de
    /// droite et sur leur gouttière miroir. Il était un chevron nu : les deux
    /// bords d'une même barre ne se ressemblaient pas. La cible reste de 44 pt.
    private var backButton: some View {
        Button {
            onBack?()
        } label: {
            Image(systemName: leadingGlyph.systemImage)
                .font(.system(size: backArrowSize, weight: .semibold))
                .foregroundStyle(backArrowColor)
                .frame(width: CollapsibleHeaderMetrics.roundChromeDiameter, height: CollapsibleHeaderMetrics.roundChromeDiameter)
                .adaptiveGlass(in: Circle(), interactive: true)
                .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .padding(.leading, CollapsibleHeaderMetrics.leadingBackInset)
        .padding(.trailing, CollapsibleHeaderMetrics.titleActionsGap)
        .accessibilityLabel(leadingGlyph.accessibilityLabel)
    }

    /// Le même en-tête, dont le disque de tête FERME au lieu de revenir.
    public func backGlyph(_ glyph: CollapsibleHeaderBackGlyph) -> Self {
        var header = self
        header.leadingGlyph = glyph
        return header
    }
}

/// Le geste que porte le disque de tête d'un `CollapsibleHeader`.
public enum CollapsibleHeaderBackGlyph: Equatable {
    /// Revenir à l'écran d'en dessous, dans une pile de navigation.
    case back
    /// Fermer la feuille que l'écran occupe.
    case close

    public var systemImage: String {
        switch self {
        case .back: return "chevron.backward"
        case .close: return "xmark"
        }
    }

    public var accessibilityLabel: String {
        switch self {
        case .back: return String(localized: "common.back", defaultValue: "Retour", bundle: .module)
        case .close: return String(localized: "common.close", defaultValue: "Fermer", bundle: .module)
        }
    }
}

// MARK: - Convenience init (no custom titleView, no leading — backward compatible)

extension CollapsibleHeader where LeadingContent == EmptyView, TitleContent == EmptyView, CenterContent == EmptyView {
    public init(
        title: String,
        subtitle: String? = nil,
        scrollOffset: CGFloat,
        showBackButton: Bool = true,
        onBack: (() -> Void)? = nil,
        titleColor: Color,
        backArrowColor: Color,
        backgroundColor: Color,
        @ViewBuilder trailing: @escaping () -> TrailingContent = { EmptyView() },
        accessory: (() -> AnyView)? = nil
    ) {
        self.title = title
        self.subtitle = subtitle
        self.scrollOffset = scrollOffset
        self.showBackButton = showBackButton
        self.onBack = onBack
        self.titleColor = titleColor
        self.backArrowColor = backArrowColor
        self.backgroundColor = backgroundColor
        self.leading = nil
        self.titleView = nil
        self.trailing = trailing
        self.centerReveal = nil
        self.accessory = accessory
    }
}

// MARK: - Convenience init (custom titleView, no leading)

extension CollapsibleHeader where LeadingContent == EmptyView, CenterContent == EmptyView {
    public init(
        title: String,
        subtitle: String? = nil,
        scrollOffset: CGFloat,
        showBackButton: Bool = true,
        onBack: (() -> Void)? = nil,
        titleColor: Color,
        backArrowColor: Color,
        backgroundColor: Color,
        @ViewBuilder titleView: @escaping () -> TitleContent,
        @ViewBuilder trailing: @escaping () -> TrailingContent = { EmptyView() },
        accessory: (() -> AnyView)? = nil
    ) {
        self.title = title
        self.subtitle = subtitle
        self.scrollOffset = scrollOffset
        self.showBackButton = showBackButton
        self.onBack = onBack
        self.titleColor = titleColor
        self.backArrowColor = backArrowColor
        self.backgroundColor = backgroundColor
        self.leading = nil
        self.titleView = titleView
        self.trailing = trailing
        self.centerReveal = nil
        self.accessory = accessory
    }
}

// MARK: - Convenience init (centered reveal slot, no leading, no left title)

extension CollapsibleHeader where LeadingContent == EmptyView, TitleContent == EmptyView {
    public init(
        title: String = "",
        subtitle: String? = nil,
        scrollOffset: CGFloat,
        showBackButton: Bool = true,
        onBack: (() -> Void)? = nil,
        titleColor: Color,
        backArrowColor: Color,
        backgroundColor: Color,
        @ViewBuilder centerReveal: @escaping () -> CenterContent,
        @ViewBuilder trailing: @escaping () -> TrailingContent = { EmptyView() }
    ) {
        self.title = title
        self.subtitle = subtitle
        self.scrollOffset = scrollOffset
        self.showBackButton = showBackButton
        self.onBack = onBack
        self.titleColor = titleColor
        self.backArrowColor = backArrowColor
        self.backgroundColor = backgroundColor
        self.leading = nil
        self.titleView = nil
        self.trailing = trailing
        self.centerReveal = centerReveal
        self.accessory = nil
    }
}
