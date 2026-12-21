import MapKit
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit

/// LA ZONE D'UNE VILLE D'ORIGINE sur la carte des publications (spec « ville des publications » § 1). Une publication
/// sans lieu est plantée sur la ville d'où elle est partie : elle se dessine comme une pastille au nom de la ville,
/// posée au centre de son halo diffus, jamais comme une épingle — une épingle se lirait comme une adresse.
final class UnifiedMapOriginZoneView: MKAnnotationView {
    static let reuseIdentifier = "unified-origin-zone"

    nonisolated deinit {}

    private let label = UILabel()
    private static let padding = UIEdgeInsets(top: 4, left: 10, bottom: 4, right: 10)

    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        label.font = UIFont.preferredFont(forTextStyle: .caption1).withTraits(.traitBold)
        label.adjustsFontForContentSizeCategory = true
        label.textColor = .white
        label.textAlignment = .center
        backgroundColor = UIColor(MeeshyColors.indigo700).withAlphaComponent(0.88)
        layer.borderColor = UIColor.white.withAlphaComponent(0.6).cgColor
        layer.borderWidth = 1
        addSubview(label)
        collisionMode = .rectangle
        displayPriority = .defaultHigh
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { return nil }

    /// Le nom de la ville, et le nombre de publications quand la zone en regroupe plusieurs.
    func configure(city: String?, count: Int) {
        label.text = UnifiedMapOriginZoneCopy.label(city: city, count: count)
        label.sizeToFit()
        let size = CGSize(width: label.bounds.width + Self.padding.left + Self.padding.right,
                          height: label.bounds.height + Self.padding.top + Self.padding.bottom)
        frame = CGRect(origin: frame.origin, size: size)
        label.frame = CGRect(x: Self.padding.left, y: Self.padding.top,
                             width: label.bounds.width, height: label.bounds.height)
        layer.cornerRadius = size.height / 2
        centerOffset = .zero
    }
}

/// Les mots de la zone d'origine.
nonisolated enum UnifiedMapOriginZoneCopy {
    static func label(city: String?, count: Int) -> String {
        let name = city ?? unnamedCity
        return count > 1 ? "\(name) · \(count)" : name
    }

    /// La ville que l'appareil de l'auteur n'a pas nommée.
    static var unnamedCity: String {
        String(localized: "map.publications.origin.unnamed", defaultValue: "Ville d'origine", bundle: .main)
    }
}

private extension UIFont {
    func withTraits(_ traits: UIFontDescriptor.SymbolicTraits) -> UIFont {
        guard let descriptor = fontDescriptor.withSymbolicTraits(traits) else { return self }
        return UIFont(descriptor: descriptor, size: 0)
    }
}
