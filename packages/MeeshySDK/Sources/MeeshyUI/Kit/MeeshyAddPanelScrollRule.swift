import CoreGraphics

/// Un repère de la poignée de défilement rapide : une date, une période, une
/// lettre, un pack. `label` est ce que la bulle annonce, déjà traduit ;
/// `section` (l'année d'un mois, par exemple) se pose LE LONG de la piste, au
/// premier repère qui la porte.
public nonisolated struct MeeshyAddPanelMark: Identifiable, Equatable, Sendable {
    public let id: String
    public let label: String
    public let section: String?

    public init(id: String, label: String, section: String? = nil) {
        self.id = id
        self.label = label
        self.section = section
    }
}

/// Une section posée le long de la piste : son libellé et la place de son
/// premier repère, de 0 (haut) à 1 (bas).
public nonisolated struct MeeshyAddPanelSectionLabel: Equatable, Sendable {
    public let label: String
    public let fraction: CGFloat
}

/// **La loi de la poignée de défilement rapide (K56, loi 1)** : pure. La piste
/// couvre la hauteur de la liste ; le repère sous le doigt se lit à sa place
/// sur la piste, bornée à ses deux bouts ; VoiceOver avance d'un repère à la fois.
public nonisolated enum MeeshyAddPanelScrollRule {
    /// En deçà, la liste n'est pas longue : pas de poignée.
    public static let minimumMarks = 2
    public static let trackWidth: CGFloat = 5
    public static let thumbWidth: CGFloat = 9
    public static let thumbHeight: CGFloat = 36
    /// La largeur que le doigt saisit : une MARGE réservée à droite de la
    /// liste, que la piste ne partage avec aucune tuile ni aucun bouton.
    public static let touchWidth: CGFloat = 28
    /// L'écart minimal entre deux sections posées le long de la piste ; une
    /// section plus proche de la précédente se tait (la bulle la dit).
    public static let sectionGap: CGFloat = 18

    public static func showsHandle(markCount: Int) -> Bool {
        markCount >= minimumMarks
    }

    /// Le repère sous le doigt ; `nil` sans repère.
    public static func index(atLocation y: CGFloat, height: CGFloat, count: Int) -> Int? {
        guard count > 0 else { return nil }
        guard height > 0, count > 1 else { return 0 }
        let fraction = min(max(y / height, 0), 1)
        return Int((fraction * CGFloat(count - 1)).rounded())
    }

    /// La place du curseur sur la piste, de 0 (haut) à 1 (bas).
    public static func fraction(ofIndex index: Int, count: Int) -> CGFloat {
        guard count > 1 else { return 0 }
        return min(max(CGFloat(index) / CGFloat(count - 1), 0), 1)
    }

    /// Le repère suivant ou précédent ; sans repère courant, le premier ou le
    /// dernier ; `nil` au-delà d'un bout.
    public static func stepped(from index: Int?, count: Int, forward: Bool) -> Int? {
        guard count > 0 else { return nil }
        guard let index else { return forward ? 0 : count - 1 }
        let next = forward ? index + 1 : index - 1
        return (0..<count).contains(next) ? next : nil
    }

    /// Le repère que la poignée montre : celui sous le doigt tant qu'il existe
    /// encore (les repères changent pendant le geste quand la liste change),
    /// sinon celui de la liste.
    public static func shown(dragged: Int?, current: Int?, count: Int) -> Int? {
        guard let dragged, (0..<count).contains(dragged) else { return current }
        return dragged
    }

    /// Les sections posées le long de la piste : une au premier repère de
    /// chaque section, sauf si elle tombe à moins de `sectionGap` de la
    /// précédente posée ; aucune sans section ou sans hauteur.
    public static func sections(_ sections: [String?], height: CGFloat,
                                gap: CGFloat = sectionGap) -> [MeeshyAddPanelSectionLabel] {
        guard height > 0 else { return [] }
        var placed: [MeeshyAddPanelSectionLabel] = []
        var previous: String?
        for (index, section) in sections.enumerated() {
            defer { previous = section }
            guard let section, section != previous else { continue }
            let fraction = self.fraction(ofIndex: index, count: sections.count)
            if let last = placed.last, (fraction - last.fraction) * height < gap { continue }
            placed.append(MeeshyAddPanelSectionLabel(label: section, fraction: fraction))
        }
        return placed
    }
}
