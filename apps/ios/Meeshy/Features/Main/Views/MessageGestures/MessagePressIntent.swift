import Foundation

/// **Ce que le geste demande** (#25118) : l'appui long d'une bulle, ou son
/// MENU. Bêta allumée, tenir une bulle y répond ; le menu Meeshy s'ouvre alors
/// au double toucher et par les actions VoiceOver « Actions du message » et
/// « Options de cette pièce ».
///
/// Ces gestes rejoignent le chemin unique de l'appui long — la cellule calcule
/// le cadre, la couche du fil applique ses gardes, l'aiguillage décide — en
/// déclarant leur intention le temps de l'appel. L'appel est synchrone de bout
/// en bout : l'intention revient à `.hold` dès qu'il rend la main, même si une
/// garde l'a arrêté en route.
enum MessagePressIntent: Equatable {
    case hold
    case menu

    private(set) static var current: MessagePressIntent = .hold

    /// Exécute `body` comme une demande de menu.
    static func asMenu(_ body: () -> Void) {
        let previous = current
        current = .menu
        defer { current = previous }
        body()
    }

    /// Ouvre le menu : le clavier se baisse d'abord, comme avant l'appui long
    /// qui présentait le menu — la surcouche paraîtrait derrière lui.
    static func openMenu(_ body: () -> Void) {
        MessageMenuKeyboard.dismiss()
        asMenu(body)
    }
}
