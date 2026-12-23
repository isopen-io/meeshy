import SwiftUI
import MapKit
import MeeshySDK
import UIKit

/// La carte d'un lieu. Deux emplacements restent à l'hôte, opaques pour l'atome (#25010) : l'ÉPINGLE posée sur la
/// vignette, dont le bas désigne le lieu, et le PIED, une rangée de `LocationCardMetrics.footerHeight` sous le nom du
/// lieu. Sans eux, l'épingle d'accent et aucune rangée.
public struct LocationMessageView<Pin: View, Footer: View>: View {
    let latitude: Double
    let longitude: Double
    let placeName: String?
    let address: String?
    /// La ligne que l'hôte pose sous le titre, à la place de l'adresse (#25070) : opaque pour l'atome.
    let detail: String?
    let accentColor: String
    let onTapFullscreen: (() -> Void)?
    let thumbnailProvider: any LocationMapThumbnailProviding
    let pin: Pin
    let pinTipInset: CGFloat
    let footer: Footer

    /// Une carte dont l'hôte habille l'épingle et le pied. Le BAS de l'épingle désigne le lieu ; `detail`, s'il est
    /// donné, se lit sous le titre.
    public init(place: SharedPlace,
                accentColor: String = MeeshyColors.brandPrimaryHex,
                detail: String? = nil,
                onTapFullscreen: (() -> Void)? = nil,
                thumbnailProvider: any LocationMapThumbnailProviding = LocationMapThumbnailProvider(),
                @ViewBuilder pin: () -> Pin,
                @ViewBuilder footer: () -> Footer) {
        self.init(latitude: place.latitude, longitude: place.longitude, placeName: place.name, address: place.address,
                  detail: detail, accentColor: accentColor, onTapFullscreen: onTapFullscreen, thumbnailProvider: thumbnailProvider,
                  pin: pin(), pinTipInset: 0, footer: footer())
    }

    init(latitude: Double, longitude: Double, placeName: String?, address: String?, detail: String? = nil,
         accentColor: String, onTapFullscreen: (() -> Void)?, thumbnailProvider: any LocationMapThumbnailProviding,
         pin: Pin, pinTipInset: CGFloat, footer: Footer) {
        self.latitude = latitude; self.longitude = longitude
        self.placeName = placeName; self.address = address; self.detail = detail
        self.accentColor = accentColor; self.onTapFullscreen = onTapFullscreen
        self.thumbnailProvider = thumbnailProvider
        self.pin = pin; self.pinTipInset = pinTipInset; self.footer = footer
    }

    static var hasFooter: Bool { Footer.self != EmptyView.self }

    private var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }

    public var body: some View {
        LocationCardLayout(hasFooter: Self.hasFooter) {
            VStack(spacing: 0) {
                cardFace
                if Self.hasFooter {
                    Divider().opacity(0.5)
                    footer
                        .frame(height: LocationCardMetrics.footerHeight)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, MeeshySpacing.smPlus)
                }
            }
        }
        .background(
            RoundedRectangle(cornerRadius: LocationCardMetrics.cornerRadius, style: .continuous)
                .fill(Color(.systemBackground).opacity(0.95))
        )
        .clipShape(RoundedRectangle(cornerRadius: LocationCardMetrics.cornerRadius, style: .continuous))
        // Le pied garde ses propres éléments (un bouton d'arrêt s'y touche seul) ; sans pied, la carte est UN élément.
        .accessibilityElement(children: Self.hasFooter ? .contain : .combine)
    }

    private var cardFace: some View {
        VStack(spacing: 0) {
            mapContent
                .frame(height: LocationCardMetrics.mapHeight)
                .frame(maxWidth: .infinity)
                .clipped()
                .allowsHitTesting(false)

            locationInfoBar
                .frame(height: LocationCardMetrics.infoBarHeight)
        }
        .contentShape(Rectangle())
        .onTapGesture {
            onTapFullscreen?()
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(String(localized: "location.a11y.label", defaultValue: "Position : \(placeName ?? String(localized: "location.shared", defaultValue: "Position partagée", bundle: .module))", bundle: .module))
        .accessibilityHint(String(localized: "location.a11y.hint", defaultValue: "Touchez pour ouvrir la carte en plein écran", bundle: .module))
        .accessibilityAddTraits(onTapFullscreen == nil ? [] : .isButton)
        .accessibilityAction { onTapFullscreen?() }
        .accessibilityAction(named: Text(String(localized: "location.fullscreen.openInMaps", defaultValue: "Ouvrir dans Plans", bundle: .module))) {
            openInMaps()
        }
    }

    private var mapContent: some View {
        LocationMapThumbnailView(coordinate: coordinate, accentColor: accentColor,
                                 size: LocationCardMetrics.thumbnailSize, provider: thumbnailProvider,
                                 pin: pin, pinTipInset: pinTipInset)
    }

    private var infoLines: (title: String?, subtitle: String?) {
        LocationCardMetrics.infoLines(name: placeName, address: address, detail: detail)
    }

    private var locationInfoBar: some View {
        HStack(spacing: MeeshySpacing.sm) {
            VStack(alignment: .leading, spacing: 1) {
                Text(infoLines.title ?? String(localized: "location.shared", defaultValue: "Position partagée", bundle: .module))
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                    .foregroundStyle(Color.primary)
                    .lineLimit(1)
                if let subtitle = infoLines.subtitle {
                    Text(subtitle)
                        .meeshyScaledFont(MeeshyFont.captionSize)
                        .foregroundStyle(Color.secondary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Button(action: openInMaps) {
                Image(systemName: "arrow.up.right.square")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Color(hex: accentColor))
                    .frame(width: LocationCardMetrics.infoBarHeight, height: LocationCardMetrics.infoBarHeight)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(localized: "location.fullscreen.openInMaps", defaultValue: "Ouvrir dans Plans", bundle: .module))
        }
        .padding(.leading, MeeshySpacing.smPlus)
    }

    private func openInMaps() {
        let item = MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
        item.name = infoLines.title
        item.openInMaps()
    }
}

public extension LocationMessageView where Pin == LocationPinView, Footer == EmptyView {
    init(latitude: Double, longitude: Double, placeName: String? = nil,
         address: String? = nil, accentColor: String = MeeshyColors.brandPrimaryHex,
         onTapFullscreen: (() -> Void)? = nil,
         thumbnailProvider: any LocationMapThumbnailProviding = LocationMapThumbnailProvider()) {
        self.init(latitude: latitude, longitude: longitude, placeName: placeName, address: address,
                  accentColor: accentColor, onTapFullscreen: onTapFullscreen, thumbnailProvider: thumbnailProvider,
                  pin: LocationPinView(accentColor: accentColor, size: .small),
                  pinTipInset: LocationPinSize.small.triangleOffset, footer: EmptyView())
    }

    /// Rendu unique d'un lieu : message, post et commentaire partagent `SharedPlace` comme véhicule.
    init(place: SharedPlace,
         accentColor: String = MeeshyColors.brandPrimaryHex,
         onTapFullscreen: (() -> Void)? = nil,
         thumbnailProvider: any LocationMapThumbnailProviding = LocationMapThumbnailProvider()) {
        self.init(latitude: place.latitude, longitude: place.longitude,
                  placeName: place.name, address: place.address,
                  accentColor: accentColor, onTapFullscreen: onTapFullscreen,
                  thumbnailProvider: thumbnailProvider)
    }
}

// MARK: - Card geometry (#7598)

/// Géométrie de la carte d'un lieu — FIXE, connue avant la tuile et avant les
/// données. La hauteur ne dépend ni de la vignette (qui arrive après), ni de
/// la présence d'un nom ou d'une adresse (qui peuvent arriver avec l'écho
/// serveur) : une cellule mesurée une fois reste juste. La largeur se BORNE à
/// ce que le parent propose : un enfant plus large que son parent déborde un
/// `.frame(maxWidth:)` au lieu d'être contenu par lui.
public nonisolated enum LocationCardMetrics {
    public static let idealWidth: CGFloat = 260
    public static let mapHeight: CGFloat = 150
    public static let infoBarHeight: CGFloat = 44
    public static let cornerRadius: CGFloat = 14
    /// La rangée du pied, quand l'hôte en pose une (#25010) : assez haute pour une cible de 44 pt.
    public static let footerHeight: CGFloat = 44
    public static var height: CGFloat { mapHeight + infoBarHeight }
    public static func height(hasFooter: Bool) -> CGFloat { hasFooter ? height + footerHeight : height }
    static var thumbnailSize: CGSize { CGSize(width: idealWidth, height: mapHeight) }

    public static func size(proposedWidth: CGFloat?, hasFooter: Bool = false) -> CGSize {
        let height = height(hasFooter: hasFooter)
        guard let proposedWidth, proposedWidth.isFinite, proposedWidth > 0 else {
            return CGSize(width: idealWidth, height: height)
        }
        return CGSize(width: min(idealWidth, proposedWidth), height: height)
    }

    /// Le nom, puis l'adresse — jamais la même valeur sur les deux lignes.
    /// Avec une ligne de détail de l'hôte, elle prend la place de l'adresse, qui monte au titre faute de nom.
    public static func infoLines(name: String?, address: String?,
                                 detail: String?) -> (title: String?, subtitle: String?) {
        let lines = infoLines(name: name, address: address)
        guard let cleanDetail = meaningful(detail) else { return lines }
        return (lines.title, cleanDetail)
    }

    public static func infoLines(name: String?, address: String?) -> (title: String?, subtitle: String?) {
        let cleanName = meaningful(name)
        let cleanAddress = meaningful(address)
        guard let cleanName else { return (cleanAddress, nil) }
        return (cleanName, cleanAddress == cleanName ? nil : cleanAddress)
    }

    private static func meaningful(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return trimmed
    }
}

/// Pose la carte à la taille de `LocationCardMetrics` : le seul sous-arbre
/// reçoit exactement cette taille, quel que soit ce qu'il réclamerait.
private struct LocationCardLayout: Layout {
    let hasFooter: Bool

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        LocationCardMetrics.size(proposedWidth: proposal.width, hasFooter: hasFooter)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let size = LocationCardMetrics.size(proposedWidth: bounds.width, hasFooter: hasFooter)
        for subview in subviews {
            subview.place(at: bounds.origin, anchor: .topLeading, proposal: ProposedViewSize(size))
        }
    }
}

// MARK: - Static Map Thumbnail

/// Vignette carte STATIQUE : placeholder déterministe (dégradé discret +
/// épingle) immédiatement, puis l'image `MKMapSnapshotter` du provider quand
/// elle arrive. Aucune `Map`/`MKMapView` vivante ici — la vignette est
/// non-interactive (`allowsHitTesting(false)`) et l'interaction vit dans
/// `LocationFullscreenView` ; une carte vivante rendait les snapshots tests
/// non déterministes (capture sync vs tuiles Metal async).
private struct LocationMapThumbnailView<Pin: View>: View {
    let coordinate: CLLocationCoordinate2D
    let accentColor: String
    let size: CGSize
    let provider: any LocationMapThumbnailProviding
    let pin: Pin
    let pinTipInset: CGFloat

    @Environment(\.colorScheme) private var colorScheme
    @State private var thumbnail: UIImage?

    var body: some View {
        ZStack {
            MeeshyRevealZone(isRevealed: thumbnail != nil) {
                if let thumbnail {
                    Image(uiImage: thumbnail)
                        .resizable()
                        .scaledToFill()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .clipped()
                }
            } placeholder: {
                placeholder
            }
            // La POINTE de l'épingle désigne le lieu, pas le centre du disque.
            pin
                .alignmentGuide(VerticalAlignment.center) { $0[.bottom] + pinTipInset }
        }
        .task(id: colorScheme) {
            thumbnail = await provider.thumbnail(coordinate: coordinate, size: size,
                                                 isDark: colorScheme == .dark)
        }
    }

    private var placeholder: some View {
        ZStack {
            Color(.secondarySystemBackground)
            LinearGradient(
                colors: [Color(hex: accentColor).opacity(0.18),
                         Color(hex: accentColor).opacity(0.05)],
                startPoint: .topLeading, endPoint: .bottomTrailing
            )
        }
    }
}

// MARK: - Shared Pin View

public nonisolated enum LocationPinSize: Sendable {
    case small
    case large

    var iconSize: CGFloat {
        switch self {
        case .small: return 14
        case .large: return 18
        }
    }

    var frameSize: CGFloat {
        switch self {
        case .small: return 28
        case .large: return 40
        }
    }

    var triangleSize: CGFloat {
        switch self {
        case .small: return 8
        case .large: return 10
        }
    }

    var triangleOffset: CGFloat {
        switch self {
        case .small: return -3
        case .large: return -4
        }
    }
}

/// L'épingle d'accent par défaut d'une carte de lieu.
public struct LocationPinView: View {
    let accentColor: String
    let size: LocationPinSize

    public init(accentColor: String, size: LocationPinSize) {
        self.accentColor = accentColor
        self.size = size
    }

    public var body: some View {
        VStack(spacing: 0) {
            Image(systemName: "location.fill")
                .font(.system(size: size.iconSize, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: size.frameSize, height: size.frameSize)
                .background(Circle().fill(Color(hex: accentColor)))
                .shadow(color: Color(hex: accentColor).opacity(0.4), radius: 4, y: 2)

            Image(systemName: "triangle.fill")
                .font(.system(size: size.triangleSize))
                .foregroundStyle(Color(hex: accentColor))
                .rotationEffect(.degrees(180))
                .offset(y: size.triangleOffset)
        }
    }
}

// MARK: - Annotation Item for iOS 16

struct LocationAnnotationItem: Identifiable {
    let coordinate: CLLocationCoordinate2D
    var id: String { "\(coordinate.latitude),\(coordinate.longitude)" }
}
