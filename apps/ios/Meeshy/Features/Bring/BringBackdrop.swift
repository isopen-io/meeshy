import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// Une image de la personne qui peut faire le fond : sa bannière ou sa photo.
nonisolated struct BringBackdropImage: Equatable, Sendable {
    enum Kind: Equatable, Sendable { case banner, photo }

    let url: String
    let kind: Kind
}

/// L'image arrivée, et ce qu'elle est : la photo montre déjà la personne, la bannière non.
struct BringBackdropShown: Equatable {
    let image: UIImage
    let kind: BringBackdropImage.Kind
}

/// La loi du fond d'un Bring qui sonne (#26023) : la bannière de la personne, à défaut sa photo, à défaut un fond
/// signature de l'app. Le fond signature est peint tout de suite et reste dessous : ni écran vide, ni attente réseau.
enum BringBackdrop {
    private static let signaturePack = "essentiels"
    private static let signaturePrefix = "signature-"

    static func candidates(banner: String?, photo: String?) -> [BringBackdropImage] {
        [(banner, BringBackdropImage.Kind.banner), (photo, .photo)].compactMap { url, kind in
            guard let url, !url.isEmpty else { return nil }
            return BringBackdropImage(url: url, kind: kind)
        }
    }

    /// La première image qui charge ; `nil` quand aucune ne le peut.
    static func firstLoadable(_ candidates: [BringBackdropImage],
                              load: @MainActor (String) async -> UIImage?) async -> BringBackdropShown? {
        for candidate in candidates {
            if let image = await load(candidate.url) { return BringBackdropShown(image: image, kind: candidate.kind) }
        }
        return nil
    }

    static func signatures() -> [AppearanceDesign] {
        AppearanceCatalog.shared.wallpaperPacks
            .first { $0.slug == signaturePack }?
            .designs.filter { $0.key.hasPrefix(signaturePrefix) } ?? []
    }

    /// Le fond de CE Bring : tiré de son identifiant, il change d'un Bring à l'autre et ne bouge pas tant qu'il sonne.
    static func signature(for bringId: String, in designs: [AppearanceDesign] = signatures()) -> AppearanceDesign? {
        guard !designs.isEmpty else { return nil }
        let bytes = BringAlarmPlan.alarmID(bringId: bringId).uuid
        return designs[(Int(bytes.14) << 8 | Int(bytes.15)) % designs.count]
    }

    // MARK: - Le chargement de production

    /// Ce que la mémoire tient déjà : l'écran s'ouvre dessus, sans fondu.
    static func resident(_ candidates: [BringBackdropImage]) -> BringBackdropShown? {
        guard let first = candidates.first, let image = DiskCacheStore.cachedImage(for: resolved(first.url)) else { return nil }
        return BringBackdropShown(image: image, kind: first.kind)
    }

    static func load(_ url: String) async -> UIImage? {
        let display = WindowMetrics.physicalDisplay
        return await CoordinatorImageLoader.images.image(for: resolved(url), maxPixelSize: display.points.height * display.scale)
    }

    private static func resolved(_ url: String) -> String {
        MeeshyConfig.resolveMediaURL(url)?.absoluteString ?? url
    }
}

/// Le voile posé sur l'image d'une personne : léger en haut, où elle se montre, dense dès que l'écran écrit.
nonisolated enum BringVeil {
    /// La hauteur, en part de l'écran, où commence le texte.
    static let textStart = 0.42

    private static let stops: [(location: Double, opacity: Double)] = [(0, 0.4), (0.12, 0.16), (0.26, 0.16), (textStart, 0.58), (0.7, 0.72), (1, 0.86)]

    static func opacity(at position: Double) -> Double {
        guard let next = stops.firstIndex(where: { $0.location >= position }) else { return stops.last?.opacity ?? 0 }
        guard next > 0 else { return stops[0].opacity }
        let (from, to) = (stops[next - 1], stops[next])
        return from.opacity + (to.opacity - from.opacity) * (position - from.location) / (to.location - from.location)
    }

    /// Le texte qui remonte plus haut (très grandes tailles) garde son contraste : le voile est alors dense partout.
    static func gradient(isDenseEverywhere: Bool) -> LinearGradient {
        LinearGradient(
            stops: stops.map { stop in
                Gradient.Stop(color: MeeshyColors.mediaBackdrop.opacity(isDenseEverywhere ? max(stop.opacity, 0.62) : stop.opacity),
                              location: CGFloat(stop.location))
            },
            startPoint: .top, endPoint: .bottom)
    }
}

/// Le fond peint : le fond signature du Bring, puis l'image de la personne fondue par-dessus, sous son voile.
struct BringBackdropView: View {
    let design: AppearanceDesign?
    let shown: BringBackdropShown?
    let isDark: Bool
    let isDenseEverywhere: Bool

    var body: some View {
        ZStack {
            MeeshyColors.mainBackgroundGradient(isDark: isDark)
            if let design {
                AppearanceDesignView(design: design, isDark: isDark, accentHex: MeeshyColors.brandPrimaryHex).equatable()
            }
            if let shown {
                Color.clear
                    .overlay { portrayed(shown) }
                    .overlay { BringVeil.gradient(isDenseEverywhere: isDenseEverywhere) }
                    .clipped()
                    .transition(.opacity)
            }
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }

    /// Une bannière est un décor : elle remplit l'écran. Une photo est un visage : elle tient le haut de l'écran, au-dessus
    /// des mots, et se prolonge en bas par ses propres couleurs.
    @ViewBuilder private func portrayed(_ shown: BringBackdropShown) -> some View {
        switch shown.kind {
        case .banner:
            Image(uiImage: shown.image).resizable().scaledToFill()
        case .photo:
            GeometryReader { geo in
                ZStack(alignment: .top) {
                    Image(uiImage: shown.image).resizable().scaledToFill()
                        .frame(width: geo.size.width, height: geo.size.height)
                        .blur(radius: 48, opaque: true)
                    Image(uiImage: shown.image).resizable().scaledToFill()
                        .frame(width: geo.size.width, height: geo.size.height * Self.photoShare)
                        .clipped()
                        .mask(LinearGradient(stops: [.init(color: .black, location: 0.72), .init(color: .clear, location: 1)],
                                             startPoint: .top, endPoint: .bottom))
                }
            }
        }
    }

    private static let photoShare: CGFloat = 0.6
}
