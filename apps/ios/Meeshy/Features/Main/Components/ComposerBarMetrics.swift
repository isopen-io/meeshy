import CoreGraphics

/// **Les cotes de la barre de saisie** (retour porteur du 2026-12-10, #23181) : une barre plus
/// fine, dont le champ, le (+), Envoyer, le sticker suggéré et le micro partagent UNE cote —
/// celle de la puce de langue posée dans le champ. Le placeholder est plus petit que le texte.
nonisolated enum ComposerBarMetrics {
    static let controlSide: CGFloat = 36
    static let fieldMinHeight: CGFloat = controlSide
    static let fieldVerticalPadding: CGFloat = 8
    static let textSize: CGFloat = 16
    static let placeholderSize: CGFloat = 15
}
