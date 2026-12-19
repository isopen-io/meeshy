import SwiftUI
import MeeshySDK
import MeeshyUI

/// « JUSQU'À L'ARRIVÉE » dans la feuille de partage (#24709) : une puce d'action dans la rangée des durées. Sans
/// destination, elle ouvre le choix du lieu ; avec une destination, elle la nomme et la retire d'un toucher. Elle
/// n'existe que si la passerelle sert l'arrivée (`acceptsArrival`) et qu'on partage sa position RÉELLE : un point
/// choisi à la main ne se déplace pas, il n'arrive nulle part.
enum ShareMyLocationArrivalChip {
    static let id = "arrival"

    static func isOffered(served: Bool, choosingPoint: Bool) -> Bool {
        served && !choosingPoint
    }

    /// Le terme d'un trajet : au plus le partage le plus long, et il s'arrête avant à l'arrivée.
    static func term(_ chosen: SharedLocationShareTerm, destination: SharedLocationJourney?) -> SharedLocationShareTerm {
        destination == nil ? chosen : .bounded(.eightHours)
    }

    /// L'heure d'arrivée n'est servie qu'aux personnes en précision exacte : la feuille le dit, elle ne change rien.
    static func warnsExactOnly(destination: SharedLocationJourney?, precision: SharedLocationPrecision) -> Bool {
        destination != nil && precision != .exact
    }

    static func chip(destination: SharedLocationJourney?) -> MeeshyChip<String> {
        guard let destination else {
            return MeeshyChip(id: id, title: ShareMyLocationArrivalCopy.title, systemImage: "flag.checkered",
                              kind: .action, hint: ShareMyLocationArrivalCopy.chooseHint,
                              accessibilityIdentifier: "sharedLocation.share.arrival")
        }
        let title = ShareMyLocationArrivalCopy.to(destination.name ?? ShareMyLocationArrivalCopy.destination)
        return MeeshyChip(id: id, title: title, systemImage: "flag.checkered", trailing: .remove, kind: .action,
                          tint: MeeshyColors.brandPrimary, accessibilityLabel: title,
                          hint: ShareMyLocationArrivalCopy.removeHint,
                          accessibilityIdentifier: "sharedLocation.share.arrival")
    }
}

enum ShareMyLocationArrivalCopy {
    static var title: String {
        String(localized: "locationMap.share.arrival", defaultValue: "Jusqu'à l'arrivée", bundle: .main)
    }
    static func to(_ place: String) -> String {
        String(format: String(localized: "locationMap.share.arrival.to", defaultValue: "Jusqu'à %@", bundle: .main), place)
    }
    static var destination: String {
        String(localized: "locationMap.share.arrival.destination", defaultValue: "destination", bundle: .main)
    }
    static var chooseHint: String {
        String(localized: "locationMap.share.arrival.chooseHint",
               defaultValue: "Choisis où tu vas : ton partage s'arrête à ton arrivée", bundle: .main)
    }
    static var removeHint: String {
        String(localized: "locationMap.share.arrival.removeHint", defaultValue: "Retire la destination", bundle: .main)
    }
    static var exactOnly: String {
        String(localized: "locationMap.share.arrival.exactOnly",
               defaultValue: "Seules les personnes en position exacte voient ton heure d'arrivée.", bundle: .main)
    }
    static var arrived: String {
        String(localized: "locationMap.share.arrival.arrived",
               defaultValue: "Arrivée : ton partage de position s'arrête.", bundle: .main)
    }
}
