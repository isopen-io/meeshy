import SwiftUI
import UIKit
import ImageIO
import MeeshySDK

// MARK: - La Boutique des packs, de n'importe quel domaine (#9190, #10150)

/// Ce qui illustre un pack dans la Boutique.
public enum PackCover: Hashable, Sendable {
    /// Un pack intégré de Mee et Meo : son premier film, dessiné par le client.
    case mee(slug: String)
    /// Un pack de tiers : son image servie comme tout média.
    case remote(String?)
    /// Un pack officiel : son fichier adressé par contenu, lu par
    /// `ContentAddressedStore` — jamais `CachedAsyncImage`.
    case stored(PackAssetFile)
    case none
}

/// **Une rangée de la Boutique, en VALEUR** : la vue ne connaît ni le domaine,
/// ni le service, ni le magasin — l'app projette chaque pack sur une rangée.
public struct PackRow: Identifiable, Hashable, Sendable {
    public let slug: String
    public let name: String
    public let author: String
    public let description: String
    public let installed: Bool
    /// Un pack non retirable (inclus, atmosphère choisie) n'offre pas « Retirer ».
    public let removable: Bool
    public let cover: PackCover
    /// « Rang Ambassadeur uniquement » — la loi d'usage, déjà traduite.
    public let usageText: String?
    /// En Meeshes ; `nil` = gratuit (#10632).
    public let price: Int?
    /// Un pack payant non possédé s'ACHÈTE ; les autres s'installent.
    public let owned: Bool
    /// Le serveur dit que le pack n'est pas encore débloqué : ni « Installer » ni « Acheter » (S21, #11276).
    public let locked: Bool
    /// Ce qui reste à débloquer, en une ligne déjà traduite ; `nil` = rien à dire.
    public let unlockText: String?
    /// Embarqué dans l'app : rien à télécharger (#16268).
    public let bundled: Bool
    /// Le poids du téléchargement, en octets ; `nil` = inconnu, la fiche se tait.
    public let downloadBytes: Int?
    /// L'éditeur du pack (#16315) ; `nil` sur un ancien serveur.
    public let publisher: PackPublisherRef?
    /// Les Meeshes qui manquent au solde servi pour l'acheter (#20528) ; `nil` = rien ne manque ou solde inconnu.
    public let shortfall: PackMeeshShortfall?

    public var id: String { slug }

    /// Le geste du bouton : acheter d'abord, installer ensuite.
    public var needsPurchase: Bool { price != nil && !owned }

    public init(slug: String, name: String, author: String = "", description: String = "",
                installed: Bool, removable: Bool = true, cover: PackCover = .none, usageText: String? = nil,
                price: Int? = nil, owned: Bool = true, locked: Bool = false, unlockText: String? = nil,
                bundled: Bool = false, downloadBytes: Int? = nil, publisher: PackPublisherRef? = nil,
                shortfall: PackMeeshShortfall? = nil) {
        self.shortfall = shortfall
        self.publisher = publisher
        self.bundled = bundled
        self.downloadBytes = downloadBytes
        self.slug = slug
        self.name = name
        self.author = author
        self.description = description
        self.installed = installed
        self.removable = removable
        self.cover = cover
        self.usageText = usageText
        self.price = price
        self.owned = owned
        self.locked = locked
        self.unlockText = unlockText
    }
}

/// **La Boutique : installer ou retirer un pack d'un geste** — généralisée de
/// la Boutique des stickers (#9190), elle sert aussi celle des cadres (#10150).
///
/// Une vue PARAMÉTRÉE : elle reçoit les rangées, l'état d'installation déjà
/// optimiste et ce que fait le bouton. La mise à jour optimiste, son retour en
/// arrière et le cache vivent dans l'app (`PackStore`).
public struct PackShopView: View {

    let rows: [PackRow]?
    let pending: Set<String>
    /// Le dernier geste a été refusé et annulé : la Boutique le DIT, sans
    /// quoi le bouton revenu en arrière aurait l'air d'un tap perdu.
    let showsFailure: Bool
    /// Le message d'un refus précis (solde insuffisant…) ; à défaut, le message générique.
    let failureText: String?
    let onToggle: (String) -> Void
    /// Le pack à mettre en avant (lien profond depuis la fiche d'un sticker, #10703) :
    /// sa rangée est centrée une fois les rangées lues et marquée d'un contour.
    let focusedSlug: String?

    /// Toucher la rangée ouvre la fiche du pack ; toucher sa couverture, son premier élément en plein
    /// écran (#16268). `nil` : la rangée reste inerte, comme avant.
    let onOpen: ((String) -> Void)?
    let onOpenCover: ((String) -> Void)?
    /// Mène à la frappe des Meeshes (#20528) ; `nil` : la ligne d'un pack trop cher dit l'écart, sans lien.
    let onEarnMeeshes: (() -> Void)?

    public init(rows: [PackRow]?, pending: Set<String>, showsFailure: Bool, failureText: String? = nil,
                focusedSlug: String? = nil, onOpen: ((String) -> Void)? = nil, onOpenCover: ((String) -> Void)? = nil,
                onEarnMeeshes: (() -> Void)? = nil, onToggle: @escaping (String) -> Void) {
        self.onEarnMeeshes = onEarnMeeshes
        self.onOpen = onOpen
        self.onOpenCover = onOpenCover
        self.focusedSlug = focusedSlug
        self.rows = rows
        self.pending = pending
        self.showsFailure = showsFailure
        self.failureText = failureText
        self.onToggle = onToggle
    }

    static let coverSide: CGFloat = 56

    /// Le pack mis en avant n'existe que s'il figure parmi les rangées lues : un slug
    /// inconnu ne marque ni ne fait défiler rien.
    static func focusTarget(_ focusedSlug: String?, in rows: [PackRow]?) -> String? {
        guard let focusedSlug, rows?.contains(where: { $0.slug == focusedSlug }) == true else { return nil }
        return focusedSlug
    }

    public var body: some View {
        ScrollViewReader { proxy in
            shelf
                .task(id: Self.focusTarget(focusedSlug, in: rows)) {
                    guard let target = Self.focusTarget(focusedSlug, in: rows) else { return }
                    proxy.scrollTo(target, anchor: .center)
                }
        }
    }

    private var shelf: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            if showsFailure {
                Text(failureText ?? String(localized: "sticker.shop.failed",
                            defaultValue: "Le pack n’a pas pu changer d’état. Réessaie.", bundle: .module))
                    .font(MeeshyFont.relative(13, weight: .medium))
                    .foregroundStyle(MeeshyColors.error)
            }
            if let rows {
                ForEach(rows) { row in
                    rowView(row)
                }
            } else {
                // Cache vide au premier lancement : des rangées fantômes, jamais
                // un indicateur au milieu d'une feuille vide.
                ForEach(0..<3, id: \.self) { _ in
                    RoundedRectangle(cornerRadius: MeeshyRadius.md)
                        .fill(Color.primary.opacity(0.06))
                        .frame(height: Self.coverSide + 16)
                }
                .accessibilityHidden(true)
            }
        }
    }

    private func rowView(_ row: PackRow) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            rowLine(row)
            if let shortfall = Self.shortfall(of: row) {
                PackMeeshShortfallLine(shortfall: shortfall, slug: row.slug, onEarn: onEarnMeeshes)
                    .padding(.leading, Self.coverSide + 12)
            }
        }
        .padding(row.slug == focusedSlug ? 6 : 0)
        .overlay {
            if row.slug == focusedSlug {
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .stroke(MeeshyColors.indigo500, lineWidth: 2)
                    .accessibilityHidden(true)
            }
        }
        .id(row.slug)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(row.slug == focusedSlug ? .isSelected : [])
    }

    private func rowLine(_ row: PackRow) -> some View {
        HStack(spacing: 12) {
            cover(row)
            rowText(row)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .onTapGesture { open(row) }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(onOpen == nil ? [] : .isButton)
                .accessibilityHint(onOpen == nil ? "" : String(localized: "shop.row.open.hint",
                                                                defaultValue: "Ouvre la fiche du pack", bundle: .module))
                .accessibilityAction { open(row) }
                .accessibilityIdentifier("shop.row.\(row.slug)")
            if Self.showsLocked(row) {
                lockedBadge(row)
            } else if !row.installed || row.removable {
                PackInstallButton(row: row, busy: pending.contains(row.slug), onToggle: onToggle)
            }
        }
    }

    private func open(_ row: PackRow) {
        guard let onOpen else { return }
        HapticFeedback.light()
        onOpen(row.slug)
    }

    @ViewBuilder
    private func cover(_ row: PackRow) -> some View {
        let art = PackCoverView(cover: row.cover, side: Self.coverSide)
            .frame(width: Self.coverSide, height: Self.coverSide)
        if let onOpenCover {
            Button {
                HapticFeedback.light()
                onOpenCover(row.slug)
            } label: {
                art.contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(format: String(localized: "shop.cover.a11y", defaultValue: "Voir %@ en plein écran",
                                                      bundle: .module), row.name))
            .accessibilityIdentifier("shop.cover.\(row.slug)")
        } else {
            art.accessibilityHidden(true)
        }
    }

    private func rowText(_ row: PackRow) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(row.name)
                .font(MeeshyFont.relative(15, weight: .semibold, design: .rounded))
            if !row.author.isEmpty {
                Text(String(format: String(localized: "sticker.sheet.pack.by", defaultValue: "par %@",
                                           bundle: .module), row.author))
                    .font(MeeshyFont.relative(12))
                    .foregroundStyle(.secondary)
            }
            if let usage = row.usageText {
                Label(usage, systemImage: "checkmark.seal")
                    .font(MeeshyFont.relative(12, weight: .medium))
                    .foregroundStyle(MeeshyColors.indigo500)
            }
            if Self.showsOwned(row) {
                Label(String(localized: "shop.owned", defaultValue: "Possédé", bundle: .module),
                      systemImage: "checkmark.seal.fill")
                    .font(MeeshyFont.relative(12, weight: .medium))
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("shop.owned.\(row.slug)")
            }
            if !row.description.isEmpty {
                Text(row.description)
                    .font(MeeshyFont.relative(12))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
            if let unlock = row.unlockText {
                Label(unlock, systemImage: row.locked ? "lock.fill" : "clock")
                    .font(MeeshyFont.relative(12, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("shop.unlock.\(row.slug)")
            }
        }
    }

    /// Un pack pas encore débloqué ne s'installe ni ne s'achète : « À débloquer » prend la place du bouton.
    /// Installé, il se retire toujours.
    static func showsLocked(_ row: PackRow) -> Bool {
        row.locked && !row.installed
    }

    private func lockedBadge(_ row: PackRow) -> some View {
        Text(PackUnlockCopy.lockedTitle)
            .font(MeeshyFont.relative(13, weight: .semibold, design: .rounded))
            .foregroundStyle(.secondary)
            .padding(.horizontal, 14)
            .frame(minHeight: 44)
            .accessibilityIdentifier("shop.locked.\(row.slug)")
    }

    /// L'écart ne se dit que là où le geste est « Acheter » : un pack à débloquer ne s'achète pas encore (#20528).
    static func shortfall(of row: PackRow) -> PackMeeshShortfall? {
        row.needsPurchase && !showsLocked(row) ? row.shortfall : nil
    }

    /// Un pack PAYANT que je possède le dit (« Possédé ») ; un pack gratuit n'a rien à déclarer.
    static func showsOwned(_ row: PackRow) -> Bool {
        row.price != nil && row.owned
    }

    /// Le titre du bouton d'une rangée : acheter d'abord, installer ensuite — ou, dans les boutiques
    /// d'un créateur (#24017), télécharger et supprimer.
    static func buttonTitle(for row: PackRow, wording: PackButtonWording = .install) -> String {
        if let price = row.price, row.needsPurchase {
            return String(format: String(localized: "shop.buy.price", defaultValue: "Acheter · %lld", bundle: .module), price)
        }
        switch (wording, row.installed) {
        case (.install, true):
            return String(localized: "sticker.shop.remove", defaultValue: "Retirer", bundle: .module)
        case (.install, false):
            return String(localized: "sticker.shop.install", defaultValue: "Installer", bundle: .module)
        case (.download, true):
            return String(localized: "shop.pack.delete", defaultValue: "Supprimer", bundle: .module)
        case (.download, false):
            return String(localized: "shop.pack.download", defaultValue: "Télécharger", bundle: .module)
        }
    }

    /// Ce que VoiceOver lit : le geste, le pack et, pour un achat, son prix EN MEESHES.
    static func voiceOverLabel(for row: PackRow, wording: PackButtonWording = .install) -> String {
        guard let price = row.price, row.needsPurchase else { return "\(buttonTitle(for: row, wording: wording)) \(row.name)" }
        return String(format: String(localized: "shop.buy.a11y", defaultValue: "Acheter %1$@ pour %2$lld Meeshes",
                                     bundle: .module), row.name, price)
    }
}

/// Les mots du bouton d'un pack : la vitrine unique installe et retire ; les boutiques d'un
/// créateur téléchargent et suppriment (#24017).
enum PackButtonWording: Sendable {
    case install
    case download
}

/// L'illustration d'un pack, selon ce qui la porte.
struct PackCoverView: View {
    let cover: PackCover
    let side: CGFloat

    var body: some View {
        switch cover {
        case .mee(let slug):
            if let cast = MeeStickerCatalog.cast(forPackSlug: slug),
               let sticker = MeeStickerCatalog.stickers(of: cast).first {
                MeeStickerFilmView(sticker: sticker, side: side, pixelCap: MeeStickerFilmView.gridPixelCap)
            } else {
                placeholder
            }
        case .remote(let url):
            CachedAsyncImage(url: url, targetSize: CGSize(width: side, height: side),
                             showsStatusOverlays: false, autoLoad: true) {
                placeholder
            }
            .scaledToFit()
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        case .stored(let file):
            StoredPackImage(file: file, maxPixelSize: Int(side * 3))
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        case .none:
            placeholder
        }
    }

    private var placeholder: some View {
        RoundedRectangle(cornerRadius: MeeshyRadius.smPlus).fill(Color.primary.opacity(0.06))
    }
}

// MARK: - Une image de pack officiel, lue sur l'appareil

/// **Un fichier de pack officiel, vérifié puis affiché** : lu par
/// `ContentAddressedStore` (disque d'abord, réseau une fois), décodé et réduit
/// HORS du fil principal. Un fichier introuvable ou altéré garde la place
/// vide : rien de faux ne s'affiche.
public struct StoredPackImage: View {
    let file: PackAssetFile
    let maxPixelSize: Int
    let store: ContentAddressedStore

    @State private var image: UIImage?

    public init(file: PackAssetFile, maxPixelSize: Int, store: ContentAddressedStore = .shared) {
        self.file = file
        self.maxPixelSize = maxPixelSize
        self.store = store
    }

    public var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
            } else {
                RoundedRectangle(cornerRadius: MeeshyRadius.smPlus).fill(Color.primary.opacity(0.06))
            }
        }
        .task(id: file) {
            guard let data = try? await store.data(for: file) else { return }
            image = await PackImageDecoder.thumbnail(data, maxPixelSize: maxPixelSize)
        }
    }
}

/// Les vignettes de la boutique passent par le sous-échantillonneur unique
/// (#11923) : mêmes règles que tout le reste, orientation EXIF comprise.
nonisolated enum PackImageDecoder {
    @concurrent
    static func thumbnail(_ data: Data, maxPixelSize: Int) async -> UIImage? {
        ImageDownsampler.thumbnail(data: data, maxPixelSize: CGFloat(maxPixelSize), decodeImmediately: true)
            .map { UIImage(cgImage: $0) }
    }
}
