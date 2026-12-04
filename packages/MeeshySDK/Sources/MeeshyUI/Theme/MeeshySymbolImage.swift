import SwiftUI
import UIKit
import MeeshySDK

public extension Image {
    /// Un glyphe Meeshy (`MeeshySymbol`) depuis le catalogue de MeeshyUI, sinon
    /// le SF Symbol du même nom. Il se dimensionne avec la police comme un SF Symbol.
    init(meeshySymbol name: String) {
        if MeeshySymbol.isCustom(name) {
            self.init(name, bundle: .module)
        } else {
            self.init(systemName: name)
        }
    }
}

public extension UIImage {
    convenience init?(meeshySymbol name: String, configuration: UIImage.SymbolConfiguration? = nil) {
        self.init(meeshySymbol: name, withConfiguration: configuration)
    }
}

public extension UIImage {
    convenience init?(meeshySymbol name: String, withConfiguration configuration: UIImage.Configuration?) {
        if MeeshySymbol.isCustom(name) {
            self.init(named: name, in: .module, with: configuration)
        } else {
            self.init(systemName: name, withConfiguration: configuration)
        }
    }
}

public extension Label where Title == Text, Icon == Image {
    init(_ titleKey: LocalizedStringKey, meeshySymbol name: String) {
        self.init { Text(titleKey) } icon: { Image(meeshySymbol: name) }
    }

    @_disfavoredOverload
    init<S: StringProtocol>(_ title: S, meeshySymbol name: String) {
        self.init { Text(title) } icon: { Image(meeshySymbol: name) }
    }
}
