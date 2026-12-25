import CoreGraphics

/// Niveau de résistance du swipe latéral d'une bulle.
/// `.resistant` = bulle audio/vidéo avec curseur de lecture : le swipe
/// Répondre/Transférer doit être « forcé » pour ne pas gêner le scrubbing.
enum SwipeResistance { case normal, resistant }

/// Logique pure des seuils de swipe. Aucune dépendance UI — testable.
enum BubbleSwipeResistance {
    static func minimumDistance(_ r: SwipeResistance) -> CGFloat {
        switch r { case .normal: return 22; case .resistant: return 48 }
    }

    static func horizontalDominanceRatio(_ r: SwipeResistance) -> CGFloat {
        switch r { case .normal: return 3; case .resistant: return 4 }
    }

    /// Vrai si le drag doit engager le swipe (déplacer la bulle).
    /// Faux pendant un scrubbing actif ou tant que le geste n'est pas un
    /// swipe horizontal franc dépassant le seuil du niveau de résistance.
    static func shouldEngage(translationWidth h: CGFloat, translationHeight v: CGFloat,
                             isScrubbing: Bool, resistance: SwipeResistance) -> Bool {
        if isScrubbing { return false }
        let absH = abs(h)
        let absV = abs(v)
        guard absH > absV * horizontalDominanceRatio(resistance) else { return false }
        guard absH > minimumDistance(resistance) else { return false }
        return true
    }

    /// **La piste du glissé latéral**, partagée par la bulle et le commentaire
    /// (#8582). Jusque-là inscrite en dur dans `BubbleSwipeContainer` : la zone
    /// d'action (72 pt) où la ligne suit le doigt exactement, l'élastique au-delà
    /// (15 % de la course en trop) et le seuil de validation (66 pt, ~92 % de la
    /// zone). Un commentaire qui répond au glissé doit se sentir EXACTEMENT comme
    /// une bulle — d'où une seule source, et non deux jeux de constantes.
    static let actionZone: CGFloat = 72
    static let rubberBandFactor: CGFloat = 0.15
    static let commitDistance: CGFloat = 66

    /// Décalage affiché pour une translation du doigt : identique dans la zone
    /// d'action, freiné par l'élastique au-delà. Symétrique en signe.
    static func trackedOffset(translation h: CGFloat) -> CGFloat {
        let absH = abs(h)
        guard absH > actionZone else { return h }
        let sign: CGFloat = h > 0 ? 1 : -1
        return sign * (actionZone + (absH - actionZone) * rubberBandFactor)
    }

    /// Vrai si un décalage ORIENTÉ dans le sens de l'action (positif = vers
    /// l'action) a atteint le seuil de validation.
    static func commits(offset: CGFloat) -> Bool {
        offset >= commitDistance
    }

    /// Résultat d'un pas de drag vis-à-vis du seuil de validation :
    /// `crossed` = état courant, `firesHaptic` = vrai UNIQUEMENT au passage
    /// de sous-seuil à sur-seuil (une fois par franchissement).
    struct ThresholdCrossing: Equatable {
        let crossed: Bool
        let firesHaptic: Bool
    }

    static func crossing(wasCrossed: Bool, offset: CGFloat) -> ThresholdCrossing {
        let crossed = commits(offset: abs(offset))
        return ThresholdCrossing(crossed: crossed, firesHaptic: crossed && !wasCrossed)
    }

    /// Direction du swipe REPLY (signe de la translation qui commite une
    /// réponse). Rangée plate (Script, `uniformFlatRow`) : géométrie
    /// UNIFORME — tous les messages étant alignés pareil, reply = glisser à
    /// DROITE (+1) et forward = glisser à GAUCHE, indépendamment de
    /// l'expéditeur. Bulles: convention
    /// historique — le côté qui « pointe vers l'expéditeur »
    /// (`isMine ? -1 : +1`), inchangée bit-à-bit.
    static func replyDirection(uniformFlatRow: Bool, isMine: Bool) -> CGFloat {
        uniformFlatRow ? 1 : (isMine ? -1 : 1)
    }

    /// Bord où l'indicateur (icône reply/forward, tampon date) apparaît.
    /// Rangée plate : le bord que la rangée LIBÈRE en glissant — gauche
    /// quand on glisse à droite (reply, icône à GAUCHE), droite quand on
    /// glisse à gauche (forward, icône à DROITE). Bulles : bord historique
    /// fixe selon l'expéditeur.
    enum IndicatorEdge { case leading, trailing }
    static func indicatorEdge(uniformFlatRow: Bool, isMine: Bool, offset: CGFloat) -> IndicatorEdge {
        guard uniformFlatRow else { return isMine ? .trailing : .leading }
        return offset < 0 ? .trailing : .leading
    }

    /// Vrai si un widget descendant possède déjà le glissement horizontal —
    /// scrubbing média (waveform/seek bar, `MediaScrubbingPreferenceKey`) OU
    /// carrousel inline ouvert (`BubbleInlinePagingPreferenceKey`) — auquel
    /// cas le swipe reply/forward doit rester désengagé. Combinaison OR :
    /// un seul des deux suffit.
    ///
    /// `menuOpen` : le menu de l'appui long présente cette rangée, et le doigt qui l'a ouvert n'est pas encore levé. S'il
    /// dérive, il ne répond ni ne transfère sous le menu (#26055).
    static func isGestureOwnershipClaimed(mediaScrubbing: Bool, inlinePaging: Bool, menuOpen: Bool = false) -> Bool {
        mediaScrubbing || inlinePaging || menuOpen
    }
}
