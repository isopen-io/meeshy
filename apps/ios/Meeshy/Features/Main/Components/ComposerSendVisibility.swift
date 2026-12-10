import CoreGraphics

/// **Envoyer ne paraît que sans clavier logiciel** (#23181) : clavier à l'écran, sa touche Retour envoie
/// (`.submitLabel(.send)`) et la barre ne double pas l'envoi ; clavier caché, panneau (+) ouvert ou clavier
/// MATÉRIEL, le disque Envoyer porte l'envoi dès qu'il y a quelque chose à envoyer. Le clavier se lit sur
/// l'observateur que la barre tient déjà (`ComposerKeyboardSource`).
nonisolated enum ComposerSendVisibility {
    /// Sous cette hauteur, la trame levée n'est que la barre de raccourcis d'un clavier matériel (iPad).
    static let softwareKeyboardFloor: CGFloat = 120

    static func shows(hasContent: Bool, softwareKeyboardShown: Bool) -> Bool {
        hasContent && !softwareKeyboardShown
    }

    static func softwareKeyboardShown(keyboardHeight: CGFloat) -> Bool {
        keyboardHeight >= softwareKeyboardFloor
    }

    /// La place à droite du champ, Envoyer retiré tant que le clavier logiciel le remplace. Le sticker ne
    /// part que pour laisser sa place à Envoyer (retour porteur) : Envoyer caché, il revient.
    static func visible(_ items: [ComposerTrailingSlot.Item], softwareKeyboardShown: Bool,
                        hasSticker: Bool = false) -> [ComposerTrailingSlot.Item] {
        guard items.contains(.send), !shows(hasContent: true, softwareKeyboardShown: softwareKeyboardShown) else { return items }
        let kept = items.filter { $0 != .send }
        return hasSticker && !kept.contains(.sticker) ? kept + [.sticker] : kept
    }
}
