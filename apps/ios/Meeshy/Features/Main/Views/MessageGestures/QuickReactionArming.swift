import CoreGraphics

/// **La barre d'emojis ARMÉE par l'appui long** (#25117) : elle attend
/// au-dessus de la bulle pendant que la réponse est posée et que le clavier
/// monte. Présente ⇒ la barre a été ouverte par l'appui long, et choisir un
/// emoji RÉPOND (la citation et le clavier se retirent, décision D2) ; absente
/// ⇒ c'est la barre du « + », inchangée. Elle vit autant que la barre :
/// `ConversationOverlayState` la retire quand la barre se ferme.
struct QuickReactionArming: Equatable {
    /// La pièce visée, à laquelle la barre réagit ; `nil` ⇒ le message entier.
    let pieceId: String?
    let keyboardHeightAtCapture: CGFloat
    let composerHeightAtCapture: CGFloat

    /// L'ancre de la bulle, suivie pendant que le clavier et la bannière de
    /// réponse montent. Le fil est inversé et garde son bas visuel : chaque
    /// bulle remonte de ce que le clavier et le composeur ont gagné.
    func anchor(_ captured: CGRect?, keyboardHeight: CGFloat, composerHeight: CGFloat) -> CGRect? {
        let rise = (keyboardHeight - keyboardHeightAtCapture) + (composerHeight - composerHeightAtCapture)
        return captured?.offsetBy(dx: 0, dy: -rise)
    }

    /// La hauteur, au bas de l'écran, que le fond de la barre ne couvre pas :
    /// le composeur et le clavier (ou l'indicateur d'accueil) restent au doigt,
    /// on écrit pendant que la barre attend.
    static func composerClearance(composerHeight: CGFloat, keyboardHeight: CGFloat, safeAreaBottom: CGFloat) -> CGFloat {
        composerHeight + max(keyboardHeight, safeAreaBottom)
    }
}
