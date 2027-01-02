import MeeshySDK
import MeeshyUI
import SwiftUI

/// Une ligne de « Ajouter au Kernel » : ce qu'on garde, et le dossier où il va.
struct KernelKeepLine: Identifiable {
    let id: String
    let thumbnail: Data?
    let symbol: String
    let title: String
    var subtitle: String?
    let folder: String
    let folderSymbol: String
    /// Ce que VoiceOver dit de la ligne.
    let spoken: String
    let hasPreview: Bool

    init(_ item: KernelIncoming) {
        id = item.id.uuidString
        thumbnail = item.thumbnail
        symbol = KernelCategoryLabel.icon(item.category)
        title = item.name
        subtitle = item.provenance?.line()
        folder = KernelCategoryLabel.title(item.category)
        folderSymbol = KernelCategoryLabel.icon(item.category)
        let named = [item.name, subtitle].compactMap { $0 }.joined(separator: ", ")
        spoken = named + (item.isPieceOnly ? ". \(KernelKeptCopy.pieceOnly) " : ", ") + KernelKeepCopy.filedIn(item.category)
        hasPreview = true
    }

    /// Un message se garde entier : une seule ligne, quel que soit le nombre de ses fichiers. D'une publication ou d'une communauté, le lien.
    init(_ parcel: KernelKeptParcel) {
        let when = parcel.date.map { KernelProvenance(author: nil, date: $0).line() }
        guard parcel.subject == .message else {
            let kind = KernelBookmarkCopy.kind(parcel.messageType)
            id = parcel.messageId
            thumbnail = nil
            symbol = KernelBookmarkCopy.symbol(parcel.messageType)
            title = parcel.author.isEmpty ? kind : parcel.author
            subtitle = Self.joined(when, parcel.excerpt ?? (parcel.author.isEmpty ? nil : kind))
            folder = KernelBookmarkCopy.folder(parcel.subject)
            folderSymbol = "link"
            spoken = [title, when, kind, parcel.excerpt].compactMap { $0 }.joined(separator: ", ") + ". " + KernelBookmarkCopy.linkOnly
            hasPreview = false
            return
        }
        let excerpt = parcel.excerpt ?? KernelKeptCopy.kind(parcel.messageType)
        id = parcel.messageId
        thumbnail = parcel.thumbnail
        symbol = KernelKeptCopy.symbol(parcel.messageType)
        title = parcel.author
        subtitle = Self.joined(when, excerpt)
        folder = KernelKeptCopy.folder
        folderSymbol = "bubble.left.fill"
        spoken = "\([parcel.author, when, excerpt].compactMap { $0 }.joined(separator: ", ")). \(KernelKeptCopy.goesTo(parcel.shape))"
        hasPreview = parcel.reading != nil
    }

    /// La date d'abord : un long extrait se coupe, elle non.
    private static func joined(_ when: String?, _ what: String?) -> String? {
        let parts = [when, what].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    static func lines(items: [KernelIncoming], message: KernelKeptParcel?) -> [KernelKeepLine] {
        message.map { [KernelKeepLine($0)] } ?? items.map { KernelKeepLine($0) }
    }
}

/// La hauteur de la liste : elle commence juste sous le pavé et va jusqu'au bas de la feuille. Les touches gardent leur
/// cible tactile, le coffre rétrécit d'abord.
struct KernelKeepListLayout {
    /// Ce qu'une liste plus longue que sa place montre : la dernière rangée est coupée, on voit qu'elle défile.
    static let comfortableRows: CGFloat = 2.6
    static let fewestRows: CGFloat = 1.6
    /// Sans pavé à l'écran : la plus grande part de la feuille.
    static let share: CGFloat = 0.16

    let caption: CGFloat
    let row: CGFloat
    let content: CGFloat
    /// Un contenu court qu'il faut lire en entier tant que les touches et un petit coffre tiennent.
    var showsAll = false

    func height(in sheet: CGSize, chrome: CGFloat?, isAccessibilitySize: Bool = false) -> CGFloat {
        guard let chrome else { return min(content, max(rows(1), sheet.height * Self.share)) }
        let room = sheet.height - chrome
        let smallKeys = KernelPinPadLook.smallestKey * 4.6
        let vault = isAccessibilitySize ? 0 : Self.vault(KernelVaultDoorLayout.smallest)
        let comfortable = showsAll ? content : rows(Self.comfortableRows)
        let choices = [(comfortable, KernelVaultDoorLayout.comfortableKey * 4.6 + vault), (comfortable, smallKeys + vault),
                       (rows(Self.fewestRows), smallKeys + vault), (rows(Self.fewestRows), smallKeys)]
        let chosen = choices.first { list, others in room - others >= list }?.0 ?? rows(1)
        let left = sheet.height - Self.tallestStage(width: sheet.width, chrome: chrome, isAccessibilitySize: isAccessibilitySize)
        return max(chosen, min(content, cut(left)))
    }

    /// La dernière rangée montrée se voit coupée : entière, on croirait la liste finie.
    private func cut(_ height: CGFloat) -> CGFloat {
        guard content > height, height > caption else { return height }
        let shown = (height - caption) / row
        let whole = shown.rounded(.down)
        let part = shown - whole
        if part < 0.35 { return caption + row * (whole - 0.3) }
        return min(height, caption + row * (whole + 0.7))
    }

    /// Le coffre et le pavé à leur plus grand. Ce qui reste d'une feuille plus haute va sous la liste, jamais entre le pavé
    /// et elle.
    static func tallestStage(width: CGFloat, chrome: CGFloat, isAccessibilitySize: Bool) -> CGFloat {
        let keys = KernelPinPadLook.keySide(in: CGSize(width: width, height: .greatestFiniteMagnitude)) * 4.6
        return chrome + keys + (isAccessibilitySize ? 0 : vault(KernelVaultDoorLayout.largest))
    }

    private func rows(_ count: CGFloat) -> CGFloat { min(content, caption + row * count) }

    private static func vault(_ side: CGFloat) -> CGFloat {
        KernelVaultDoorLayout.spacing + side + KernelVaultDoorLayout.margin(side: side)
    }
}

/// **Ce qu'on ajoute, sous le code** (#26100) : vignette, nom, dossier d'arrivée. La liste défile seule, dans une hauteur
/// décidée avant de se montrer : les touches ne bougent pas.
struct KernelKeepList: View {
    let lines: [KernelKeepLine]
    /// Ce qu'il faut savoir avant de garder, à lire en entier : le code qui ouvrira les fichiers d'un message, le fait
    /// qu'une publication ne laisse que son lien, ou qu'une pièce part sans son message.
    let note: String?
    var noteKind = MeeshyNoteKind.security
    let available: CGSize
    /// Ce que le pavé prend hors de ses touches ; `nil` tant qu'aucun n'est à l'écran.
    let chrome: CGFloat?
    let isAccessibilitySize: Bool
    /// Pendant la vérification du code, la liste ne change plus : ce qui se garde est ce qui se lit.
    let canRemove: Bool
    let onPreview: (KernelKeepLine) -> Void
    let onRemove: (KernelKeepLine) -> Void
    @ScaledMetric(relativeTo: .subheadline) private var row: CGFloat = 48
    @ScaledMetric(relativeTo: .footnote) private var countHeight: CGFloat = 20
    @State private var noteHeight: CGFloat = 0

    private static let picture: CGFloat = 36
    private static let fade: CGFloat = 20
    private var counted: CGFloat { lines.count > 1 ? countHeight : 0 }

    private var layout: KernelKeepListLayout {
        KernelKeepListLayout(caption: counted, row: row, content: counted + row * CGFloat(lines.count) + noteHeight, showsAll: note != nil)
    }

    var body: some View {
        let height = layout.height(in: available, chrome: chrome, isAccessibilitySize: isAccessibilitySize)
        VStack(alignment: .leading, spacing: 0) {
            if lines.count > 1 {
                Text(KernelKeepCopy.mediaCount(lines.count))
                    .font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                    .frame(height: countHeight, alignment: .top)
                    .accessibilityAddTraits(.isHeader)
            }
            if height < layout.content {
                MeeshyFadingScrollView(axis: .vertical, fade: Self.fade) { rows }
            } else {
                rows
            }
        }
        .frame(height: height, alignment: .top)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("kernel.keep.list")
    }

    private static let eagerLimit = 20

    /// Toutes les rangées existent d'emblée : VoiceOver passe de l'une à l'autre jusqu'à la dernière. Un grand lot ne monte que
    /// celles qui se voient : 199 vignettes ne se décodent pas à chaque chiffre du code (#26988).
    private var rows: some View {
        VStack(spacing: 0) {
            if lines.count > Self.eagerLimit {
                LazyVStack(spacing: 0) { mediaRows }
            } else {
                mediaRows
            }
            if let note {
                MeeshyNote(note, form: .band, kind: noteKind)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, MeeshySpacing.xs)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { noteHeight = $0 }
            }
        }
    }

    private var mediaRows: some View {
        ForEach(lines) { line($0).frame(height: row) }
    }

    private func line(_ line: KernelKeepLine) -> some View {
        HStack(spacing: MeeshySpacing.xs) {
            summary(line)
                .contentShape(Rectangle())
                // Simultané : la liste défile sous le doigt qui bouge, l'appui long part au doigt qui reste.
                .simultaneousGesture(LongPressGesture(minimumDuration: 0.4, maximumDistance: 10).onEnded { _ in
                    guard line.hasPreview else { return }
                    HapticFeedback.medium()
                    onPreview(line)
                })
            MeeshyGlassButton(systemImage: "xmark", label: KernelKeepCopy.remove, kind: .soft, size: .s32) { onRemove(line) }
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .disabled(!canRemove)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(line.spoken)
        .accessibilityActions {
            if line.hasPreview { Button(KernelKeepCopy.preview) { onPreview(line) } }
            if canRemove { Button(KernelKeepCopy.remove) { onRemove(line) } }
        }
    }

    private func summary(_ line: KernelKeepLine) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            picture(line)
            VStack(alignment: .leading, spacing: 0) {
                Text(line.title).font(.subheadline.weight(.medium)).lineLimit(1).truncationMode(.middle)
                if let subtitle = line.subtitle {
                    Text(subtitle).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            folder(line)
                .font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                .layoutPriority(1)
        }
    }

    /// Au très grand texte, l'icône du dossier suffit : la place va au nom.
    @ViewBuilder private func folder(_ line: KernelKeepLine) -> some View {
        if isAccessibilitySize {
            Image(systemName: line.folderSymbol)
        } else {
            Label(line.folder, systemImage: line.folderSymbol).labelStyle(.titleAndIcon)
        }
    }

    @ViewBuilder private func picture(_ line: KernelKeepLine) -> some View {
        if let image = line.thumbnail.flatMap(UIImage.init(data:)) {
            Image(uiImage: image).resizable().scaledToFill()
                .frame(width: Self.picture, height: Self.picture)
                .clipShape(MeeshyRadius.card(MeeshyRadius.sm))
        } else {
            MeeshyMedallion(systemImage: line.symbol, shape: .squircle, size: .s36)
        }
    }
}
