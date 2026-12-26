import CoreGraphics

/// Les hauteurs du panneau d'ajout (#22694, écran P de
/// `panneau-d-ajout-vue-finale.md`), et au-dessus d'elles toute la galerie (#24358).
nonisolated enum ComposerPanelDetent: Int, CaseIterable, Comparable, Sendable {
    /// La hauteur du clavier : la rangée du champ ne bouge pas au va-et-vient.
    case compact
    case medium
    /// Le composeur reste visible au-dessus (`chromeReserve`).
    case large
    /// **L'onglet ouvert en entier** (G3, #24358, #26142) : au plus haut, continuer de glisser fait grandir
    /// l'onglet COURANT sur toute la fenêtre, sans la barre ni la rangée d'onglets — la poignée et son nom.
    case whole

    static func < (lhs: Self, rhs: Self) -> Bool { lhs.rawValue < rhs.rawValue }

    /// Une page qui a besoin de place (le pavé du Kernel, K1) monte le panneau, jamais ne le baisse.
    func raised(to needed: ComposerPanelDetent) -> ComposerPanelDetent { max(self, needed) }
}

/// Ce que décide le relâcher de la poignée : la hauteur où le doigt s'est arrêté, telle quelle, ou la fermeture.
nonisolated enum ComposerPanelRelease: Equatable, Sendable {
    case rest(CGFloat)
    case close
}

/// Les hauteurs d'une fenêtre et la loi du relâcher — pure, testée dans `ComposerPanelDetentsTests`. **Le doigt ne
/// connaît aucun palier** (#26142) : là où il s'arrête, le panneau reste. Les détentes ne servent qu'à ce qui pose
/// une hauteur sans doigt : l'ouverture, le clavier, une sélection, VoiceOver.
nonisolated struct ComposerPanelDetents: Equatable, Sendable {
    let compact: CGFloat
    private let largeHeight: CGFloat
    /// La marge du bas que la grande hauteur laisse libre, et que le clavier couvre ; zéro sous une barre, dont le panneau descend au bord.
    private let reservedBottom: CGFloat
    /// La moyenne posée par l'hôte (la barre : la moitié du viewport, #23181) ; `nil`, le milieu des deux autres.
    private var mediumHeight: CGFloat?
    /// La fenêtre sous sa zone sûre du haut, quand l'hôte sert la galerie (#24358) ; `nil`, pas de galerie entière.
    private var galleryZone: CGFloat?
    /// La barre mesurée, qui reste au-dessus du panneau tant que le doigt le porte.
    private var chrome: CGFloat = 0
    /// La hauteur de la fenêtre de l'hôte ; `nil` hors d'une barre.
    private var windowHeight: CGFloat?

    /// Le (+) ouvre le panneau à la MOITIÉ du viewport : la barre remonte au-dessus et la
    /// navigation dans les pièces garde de la place (#23181).
    static let openingViewportRatio: CGFloat = 0.5
    /// La poignée monte TOUTE la zone — panneau et barre — jusqu'à 90 % du viewport (#23181).
    static let largeZoneRatio: CGFloat = 0.9
    /// Entrer en sélection dans la Galerie monte la zone à au moins 4/5 de la fenêtre (#25154).
    static let selectionZoneRatio: CGFloat = 0.8

    /// En deçà, la grande hauteur ne se distingue pas de la compacte : une
    /// seule détente reste (paysage, fenêtre courte).
    static let minimumSpan: CGFloat = 120
    /// `chromeReserve` : ce qui reste visible au-dessus du panneau à la grande
    /// hauteur — la barre MESURÉE (pièces jointes, réponse, Dynamic Type) et
    /// l'en-tête de l'écran (`ComposerPanelHeightLaw.chromeReserve`).
    init(compact: CGFloat, windowHeight: CGFloat, safeAreaTop: CGFloat, safeAreaBottom: CGFloat,
         chromeReserve: CGFloat = ComposerPanelHeightLaw.composerChromeReserve) {
        self.compact = compact
        let usable = windowHeight - safeAreaTop - safeAreaBottom - chromeReserve
        self.largeHeight = max(compact, usable)
        self.reservedBottom = safeAreaBottom
    }

    /// Les détentes d'une barre : compacte = la hauteur de repos de
    /// `ComposerPanelHeightLaw` (le clavier, sous plancher et plafond), la
    /// grande laisse visible la barre MESURÉE et l'en-tête de l'hôte. Une
    /// largeur « regular » passe un plancher plus haut pour la grille aérée des récents.
    ///
    /// **La barre (#23181)** : la compacte reste le clavier (le retour à la frappe s'y pose), la
    /// moyenne est la moitié du viewport (le (+) y ouvre), la grande porte la zone ENTIÈRE à 90 %
    /// du viewport sans jamais passer la barre sous la zone sûre du haut.
    ///
    /// **Toute la galerie (#24358)** : quand la barre sert la grille des médias, une quatrième
    /// hauteur couvre la fenêtre sous sa zone sûre du haut, la barre retirée.
    ///
    /// **Jusqu'à l'en-tête (#24592)** : un hôte qui déclare son en-tête (`hostZone`, la place entre le
    /// bas de la barre et le bas de l'en-tête MESURÉ) remplace les 90 % : la grande hauteur amène la
    /// zone exactement sous l'en-tête.
    static func forComposer(lastKeyboardHeight: CGFloat, contentFloor: CGFloat, windowHeight: CGFloat,
                            safeAreaTop: CGFloat, safeAreaBottom: CGFloat, measuredChrome: CGFloat,
                            offersGallery: Bool = false, hostZone: CGFloat? = nil) -> Self {
        let resting = ComposerPanelHeightLaw.restingHeight(
            lastKeyboardHeight: max(lastKeyboardHeight, 260), contentFloor: contentFloor,
            windowHeight: windowHeight, safeAreaTop: safeAreaTop, safeAreaBottom: safeAreaBottom)
        let zone = (hostZone ?? (windowHeight * largeZoneRatio).rounded(.down)) - measuredChrome
        let large = min(zone, windowHeight - safeAreaTop - measuredChrome)
        var detents = Self(compact: resting, windowHeight: windowHeight, safeAreaTop: 0, safeAreaBottom: 0,
                           chromeReserve: windowHeight - large)
        detents.mediumHeight = min(max((windowHeight * openingViewportRatio).rounded(), resting), detents.largeHeight)
        detents.chrome = measuredChrome
        detents.galleryZone = offersGallery ? windowHeight - safeAreaTop : nil
        detents.windowHeight = windowHeight
        return detents
    }

    /// **La détente d'une sélection de la Galerie** (#25154) : la plus basse dont la zone — panneau et barre —
    /// couvre au moins 4/5 de la fenêtre ; à défaut, la grande. La sélection ne fait que MONTER le panneau
    /// (`raised(to:)`), jamais le baisser.
    var selectionDetent: ComposerPanelDetent {
        let fallback: ComposerPanelDetent = offered.contains(.large) ? .large : (offered.last ?? .compact)
        guard let windowHeight, windowHeight > 0 else { return fallback }
        let target = windowHeight * Self.selectionZoneRatio
        return offered.first { zone($0) >= target } ?? fallback
    }

    /// La zone — panneau et ce qui reste de la barre — d'une détente.
    func zone(_ detent: ComposerPanelDetent) -> CGFloat { zone(at: height(detent)) }

    /// La zone d'une hauteur vivante, sous le doigt.
    func zone(at height: CGFloat) -> CGFloat { height + chrome * (1 - barYield(height: height)) }

    /// Une part de la fenêtre, sans jamais passer le haut de la course.
    func startZone(ratio: CGFloat) -> CGFloat { min((windowHeight ?? 0) * ratio, zone(.whole)) }

    /// La détente où le (+) ouvre le panneau : la moyenne quand elle est offerte, sinon la seule.
    var opening: ComposerPanelDetent { offered.contains(.medium) ? .medium : .compact }

    /// La hauteur posée du panneau : au-dessus, il est agrandi et le champ de recherche s'ouvre (#26246).
    var openingHeight: CGFloat { height(opening) }

    var offered: [ComposerPanelDetent] {
        guard largeHeight - compact >= Self.minimumSpan else { return [.compact] }
        let panel: [ComposerPanelDetent] = [.compact, .medium, .large]
        guard let galleryZone, galleryZone - largeHeight >= ComposerPanelHandleLaw.closeThreshold else { return panel }
        return panel + [.whole]
    }

    /// Le plus haut que le doigt porte le panneau : la fenêtre quand elle est offerte, sinon la grande.
    var ceiling: CGFloat { height(offered.contains(.whole) ? .whole : .large) }

    /// Relâché plus bas, le panneau se ferme : la moitié de la compacte.
    var closing: CGFloat { (compact / 2).rounded() }

    /// La détente dont une hauteur libre tient lieu : la plus haute qu'elle atteint. Ce qui lit une détente (la grille
    /// qui s'aère, une page qui a besoin de place) suit donc la hauteur réelle.
    func band(at height: CGFloat) -> ComposerPanelDetent {
        offered.last { self.height($0) <= height + 1 } ?? .compact
    }

    func release(at height: CGFloat) -> ComposerPanelRelease {
        height < closing ? .close : .rest(min(height, ceiling))
    }

    /// Ce que la barre cède au panneau qui monte, de 0 (entière) à 1 (sortie) : elle n'est poussée que lorsque la
    /// fenêtre n'a plus la place pour les deux, point pour point.
    func barYield(height: CGFloat) -> CGFloat {
        guard offered.contains(.whole), chrome > 0 else { return height >= ceiling && offered.contains(.whole) ? 1 : 0 }
        return min(max((height + chrome - self.height(.whole)) / chrome, 0), 1)
    }

    /// La hauteur où le haut de la barre touche le haut de la fenêtre : l'en-tête de l'hôte y a tout cédé.
    var barReachesTop: CGFloat { max(height(.large), height(.whole) - chrome) }

    func height(_ detent: ComposerPanelDetent) -> CGFloat {
        guard offered.contains(detent) else { return compact }
        switch detent {
        case .compact: return compact
        case .medium: return mediumHeight ?? ((compact + largeHeight) / 2).rounded()
        case .large: return largeHeight
        case .whole: return galleryZone ?? largeHeight
        }
    }

    /// La hauteur que garde le panneau quand un champ EN LUI prend le clavier.
    /// Le clavier couvre la marge du bas, là où la grande hauteur en réserve une : la place restante est la grande
    /// hauteur, plus cette marge, moins le clavier — la barre MESURÉE (zone de
    /// pièces jointes comprise) et la rangée d'onglets restent à l'écran. Une
    /// rangée de vignettes reste toujours atteignable. En plein écran, la barre et l'en-tête ont cédé : le panneau
    /// prend tout ce que le clavier laisse (#26577).
    func height(_ detent: ComposerPanelDetent, besideKeyboard keyboard: CGFloat) -> CGFloat {
        let room = (detent == .whole ? ceiling : largeHeight) + reservedBottom - keyboard
        let floor = min(ComposerPanelHandleLaw.minimumHeight, compact)
        return max(floor, min(height(detent), room))
    }

    func step(from detent: ComposerPanelDetent, up: Bool) -> ComposerPanelDetent {
        let ladder = offered
        guard let index = ladder.firstIndex(of: detent) else { return .compact }
        let next = up ? min(index + 1, ladder.count - 1) : max(index - 1, 0)
        return ladder[next]
    }
}
