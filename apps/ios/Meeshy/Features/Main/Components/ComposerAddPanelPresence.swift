import Foundation

/// **Le panneau d'ajout du (+) se dit ouvert, et le fil peut le fermer**
/// (barre-de-saisie-vue-finale, décision 15) : plus aucun glissé sur la barre ;
/// un lancé fort du fil vers le bas (`KeyboardFirstScrollGate`) cache le clavier
/// ET le panneau, qui occupe sa place.
nonisolated enum ComposerAddPanelPresence {
    static let didChange = Notification.Name("meeshy.composer.addPanel.didChange")
    static let close = Notification.Name("meeshy.composer.addPanel.close")
    static let isOpenKey = "isOpen"

    static func announce(isOpen: Bool, center: NotificationCenter = .default) {
        center.post(name: didChange, object: nil, userInfo: [isOpenKey: isOpen])
    }

    static func requestClose(center: NotificationCenter = .default) {
        center.post(name: close, object: nil)
    }
}
