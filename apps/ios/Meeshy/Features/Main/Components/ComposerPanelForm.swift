import CoreGraphics

/// Les deux formes du panneau d'ajout : la pièce jointe sous la barre, l'onglet en plein écran.
nonisolated enum ComposerPanelForm: Equatable, Sendable {
    case attachment, whole
}

/// **Passé 10 % de course, le panneau va seul au bout** (#26178), à la montée comme à la descente : aucune forme ne
/// s'arrête en chemin. En deçà, le doigt garde la main. Loi pure, la même pour tous les onglets.
nonisolated enum ComposerPanelFormLaw {
    /// La hauteur de la zone — panneau et barre — jusqu'où le doigt monte librement, en part de la fenêtre.
    static let startRatio: CGFloat = 0.75
    /// La course qui lance l'animation, en part de la fenêtre.
    static let travelRatio: CGFloat = 0.1
    /// La photothèque se monte un peu avant de paraître : elle est prête quand l'animation part.
    static let warmUp: CGFloat = 140

    /// D'où la course se compte en montant : des trois quarts, ou de là où le panneau reposait déjà plus haut.
    /// Un défilement ne porte pas le panneau, il le lance : sa course part toujours d'où le panneau repose.
    static func start(resting: CGFloat, scrolling: Bool = false, in detents: ComposerPanelDetents) -> CGFloat {
        let rested = detents.zone(at: resting)
        return scrolling ? rested : max(detents.startZone(ratio: startRatio), rested)
    }

    /// La forme que le doigt vient de lancer ; `nil`, il garde la main.
    static func launch(height: CGFloat, from detent: ComposerPanelDetent, resting: CGFloat,
                       scrolling: Bool = false, in detents: ComposerPanelDetents) -> ComposerPanelForm? {
        guard detents.offered.contains(.whole) else { return nil }
        let travel = detents.startZone(ratio: travelRatio)
        if detent == .whole { return resting - height >= travel ? .attachment : nil }
        let threshold = min(start(resting: resting, scrolling: scrolling, in: detents) + travel, detents.zone(.whole))
        return height > resting && detents.zone(at: height) >= threshold ? .whole : nil
    }

    static func warmsUp(height: CGFloat, resting: CGFloat, scrolling: Bool = false, in detents: ComposerPanelDetents) -> Bool {
        detents.offered.contains(.whole) && detents.zone(at: height) >= start(resting: resting, scrolling: scrolling, in: detents) - warmUp
    }

    /// VoiceOver ne glisse pas : au-dessus de la moyenne, le plein écran ; en descendant, la forme d'avant.
    static func step(from detent: ComposerPanelDetent, origin: ComposerPanelDetent, up: Bool,
                     in detents: ComposerPanelDetents) -> ComposerPanelDetent {
        guard detents.offered.contains(.whole) else { return detents.step(from: detent, up: up) }
        if up { return detent == .compact ? detents.step(from: detent, up: true) : .whole }
        return detent == .whole ? min(origin, .large) : detents.step(from: detent, up: false)
    }
}
