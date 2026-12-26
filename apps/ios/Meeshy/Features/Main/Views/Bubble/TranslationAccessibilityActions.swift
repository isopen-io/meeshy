import MeeshyUI
import MeeshySDK
import SwiftUI

/// **Le geste de la marque, en actions nommées** (#26430, loi 8). Une bulle est un seul élément pour VoiceOver : la marque
/// qu'elle contient s'y tait, et ce sont ces actions qui l'offrent, avec ses mots. Ce qu'un toucher ne peut pas faire
/// (une demande qui court ou qui attend le réseau) ne s'offre pas.
struct TranslationAccessibilityActions: View {
    enum Offer: Hashable {
        /// `language` à `nil` : l'original.
        case show(name: String, language: String?)
        case explore(name: String)

        var name: String {
            switch self {
            case .show(let name, _), .explore(let name): name
            }
        }
    }

    let action: TranslationAction
    let onToggle: ((String?) -> Void)?
    let onExplore: (() -> Void)?

    @Environment(\.locale) private var locale

    init(action: TranslationAction, onToggle: ((String?) -> Void)?, onExplore: (() -> Void)?) {
        self.action = action
        self.onToggle = onToggle
        self.onExplore = onExplore
    }

    static let none = TranslationAccessibilityActions(action: .none, onToggle: nil, onExplore: nil)

    /// Le même mot que la marque du kit, qui ne le remet pas encore à l'app.
    static var exploreName: String {
        String(localized: "a11y.translation.explore", defaultValue: "Explorer les langues", bundle: .main)
    }

    var body: some View {
        ForEach(offers(locale: locale), id: \.self) { offer in
            Button(offer.name) { perform(offer) }
        }
    }

    func offers(locale: Locale) -> [Offer] {
        guard let reading = TranslationMarkReading(action, locale: locale) else { return [] }
        let explore: [Offer] = onExplore == nil ? [] : [.explore(name: Self.exploreName)]
        guard case .show(let language) = reading.tap, onToggle != nil else { return explore }
        return [.show(name: reading.spokenVerb(locale: locale), language: language)] + explore
    }

    func perform(_ offer: Offer) {
        switch offer {
        case .show(_, let language): onToggle?(language)
        case .explore: onExplore?()
        }
    }
}
