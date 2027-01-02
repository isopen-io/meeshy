import SwiftUI
import MeeshySDK
import MeeshyUI

// **LA ZONE D'ATTACHEMENT, UNE FOIS** (#9736).
//
// La tuile d'une pièce en attente vivait en méthode de `ConversationView`,
// liée à `composerState` : aucun autre hôte ne pouvait la monter, et les
// commentaires affichaient à sa place une pastille de texte — un nom, pas un
// aperçu. La zone, la tuile, la pastille de retrait, la tuile d'un lieu et le
// dessin d'un son sont ici, sans état : le message et les commentaires
// montent les MÊMES vues et n'y versent que leurs données.

// ============================================================================
// MARK: - ComposerAttachmentZone
// ============================================================================

/// Le plateau horizontal des pièces en attente, posé au-dessus du champ.
struct ComposerAttachmentZone<Content: View>: View {
    let accentColor: String
    /// Au-delà de `eagerLimit`, seules les tuiles proches de l'écran existent : 199 vignettes ne se décodent pas ensemble (#26988).
    var pieceCount = 0
    @ViewBuilder var content: () -> Content

    static var height: CGFloat { 100 }
    static var eagerLimit: Int { 12 }

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            row
                .padding(.leading, MeeshySpacing.md)
                .padding(.trailing, ComposerAttachmentRemoveTarget.trailingPadding)
                .padding(.vertical, ComposerAttachmentRemoveTarget.topRoom)
        }
        .frame(height: Self.height)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(ComposerAttachmentRemoveTarget.zoneIdentifier)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                .fill(theme.surfaceGradient(tint: accentColor))
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                        .stroke(theme.border(tint: accentColor, intensity: 0.3), lineWidth: 1)
                )
        )
    }

    @ViewBuilder private var row: some View {
        if pieceCount > Self.eagerLimit {
            LazyHStack(spacing: ComposerAttachmentRemoveTarget.rowSpacing) { content() }
        } else {
            HStack(spacing: ComposerAttachmentRemoveTarget.rowSpacing) { content() }
        }
    }
}

// ============================================================================
// MARK: - ComposerAttachmentTile
// ============================================================================

/// La tuile 56×56 d'une pièce prête : vignette (ou dessin de son type),
/// glyphe « Éditer » au centre quand toucher l'édite, retrait en coin, libellé
/// dessous — et, quand la pièce en a une, SA commande au centre (#7171).
/// Les mesures de la tuile, partagées par ses dessins (onde, épingle, face de
/// chargement) : un type générique n'offre pas de constante sans paramètre.
nonisolated enum ComposerAttachmentTileMetrics {
    static let side: CGFloat = 56
    static let labelWidth: CGFloat = 60
}

struct ComposerAttachmentTile<Control: View>: View {
    static var side: CGFloat { ComposerAttachmentTileMetrics.side }
    static var labelWidth: CGFloat { ComposerAttachmentTileMetrics.labelWidth }

    let thumbnail: UIImage?
    /// Dessin propre au type quand il n'y a pas de vignette (onde d'un son,
    /// épingle d'un lieu). `nil` ⇒ dégradé à la teinte de la pièce.
    let art: AnyView?
    let tint: String
    let typeGlyph: String
    /// Le glyphe central : présent ⇒ toucher la tuile l'édite.
    let centerGlyph: String?
    let label: String
    let tapAccessibilityLabel: String
    let removeAccessibilityLabel: String
    /// `nil` ⇒ toucher la tuile ne fait rien, et elle ne se rend pas en
    /// bouton : un contrôle sans effet n'est pas annoncé (loi 4).
    let onTap: (() -> Void)?
    let onRemove: () -> Void
    /// La commande de la pièce (lire un son), posée au centre de la tuile EN
    /// SŒUR du bouton d'édition, jamais dans son libellé : son toucher lui
    /// revient, celui du reste de la tuile édite. `EmptyView` ⇒ rien.
    let control: Control
    /// « Ajouter au Kernel » dans les actions de VoiceOver (#23134) ; `nil` : absent.
    private var keepInKernel: (() -> Void)?
    /// Ce que VoiceOver ajoute au nom de la pièce : l'étape de sa préparation.
    private var spokenState = ""

    init(
        thumbnail: UIImage?,
        art: AnyView? = nil,
        tint: String,
        typeGlyph: String,
        centerGlyph: String?,
        label: String,
        tapAccessibilityLabel: String,
        removeAccessibilityLabel: String,
        onTap: (() -> Void)?,
        onRemove: @escaping () -> Void,
        @ViewBuilder control: () -> Control
    ) {
        self.thumbnail = thumbnail
        self.art = art
        self.tint = tint
        self.typeGlyph = typeGlyph
        self.centerGlyph = centerGlyph
        self.label = label
        self.tapAccessibilityLabel = tapAccessibilityLabel
        self.removeAccessibilityLabel = removeAccessibilityLabel
        self.onTap = onTap
        self.onRemove = onRemove
        self.control = control()
    }

    func offeringKernel(_ action: (() -> Void)?) -> Self {
        var tile = self
        tile.keepInKernel = action
        return tile
    }

    func saying(_ state: String?) -> Self {
        var tile = self
        tile.spokenState = state ?? ""
        return tile
    }

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        VStack(spacing: MeeshySpacing.xs) {
            ZStack(alignment: .topTrailing) {
                if let onTap {
                    Button {
                        onTap()
                    } label: {
                        tile
                    }
                    .accessibilityLabel(tapAccessibilityLabel)
                    .accessibilityIdentifier(ComposerAttachmentRemoveTarget.tileIdentifier)
                    .modifier(KernelKeepVoice(action: keepInKernel))
                } else {
                    tile
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(tapAccessibilityLabel)
                        .accessibilityValue(spokenState)
                        .modifier(KernelKeepVoice(action: keepInKernel))
                }

                control
                    .frame(width: Self.side, height: Self.side)

                ComposerAttachmentRemoveBadge(accessibilityLabel: removeAccessibilityLabel, action: onRemove)
            }

            Text(label)
                .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .medium))
                .foregroundStyle(theme.textSecondary)
                .lineLimit(1)
                .frame(width: Self.labelWidth)
        }
    }

    private var tile: some View {
        ZStack {
            face
            if let centerGlyph {
                Image(systemName: centerGlyph)
                    // Doctrine 86i : glyphe borné par la tuile fixe 56×56 → figé ; le bouton porte le libellé.
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(MeeshyColors.mediaChromeForeground)
                    .frame(width: 26, height: 26)
                    .background(Circle().fill(MeeshyColors.mediaChromeFill))
                    .accessibilityHidden(true)
            }
        }
        .frame(width: Self.side, height: Self.side)
    }

    @ViewBuilder
    private var face: some View {
        if let thumbnail {
            Image(uiImage: thumbnail)
                .resizable()
                .aspectRatio(contentMode: .fill)
                .frame(width: Self.side, height: Self.side)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
        } else if let art {
            art
        } else {
            RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                .fill(
                    LinearGradient(
                        colors: [Color(hex: tint), Color(hex: tint).opacity(MeeshyOpacity.heavy)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .frame(width: Self.side, height: Self.side)

            if centerGlyph == nil {
                Image(systemName: typeGlyph)
                    // Doctrine 86i : glyphe de type décoratif borné par la tuile fixe 56×56 → figé + masqué
                    // (le libellé sous la tuile porte le nom du fichier).
                    .font(.system(size: 22))
                    .foregroundStyle(Color.white)
                    .accessibilityHidden(true)
            }
        }
    }
}

/// Une pièce sans commande : la tuile telle que les commentaires la montent.
extension ComposerAttachmentTile where Control == EmptyView {
    init(
        thumbnail: UIImage?,
        art: AnyView? = nil,
        tint: String,
        typeGlyph: String,
        centerGlyph: String?,
        label: String,
        tapAccessibilityLabel: String,
        removeAccessibilityLabel: String,
        onTap: (() -> Void)?,
        onRemove: @escaping () -> Void
    ) {
        self.init(
            thumbnail: thumbnail, art: art, tint: tint, typeGlyph: typeGlyph, centerGlyph: centerGlyph,
            label: label, tapAccessibilityLabel: tapAccessibilityLabel,
            removeAccessibilityLabel: removeAccessibilityLabel, onTap: onTap, onRemove: onRemove
        ) { EmptyView() }
    }
}

// ============================================================================
// MARK: - ComposerAttachmentRemoveBadge
// ============================================================================

/// **La cible de la croix d'une pièce en attente** (dimension 5) : une boîte de
/// 44 pt centrée sur le disque, privée de la FACE de la tuile — sauf sous le
/// disque lui-même. Toucher le coin d'une vignette l'ouvre, jamais ne la
/// supprime ; la boîte ne dépasse ni la marge haute de la zone (rien de mort),
/// ni l'espacement de la rangée (rien de volé à la tuile voisine). Repère : la
/// face de la tuile, origine en son coin haut-gauche.
nonisolated enum ComposerAttachmentRemoveTarget {
    static let tileIdentifier = "composer.attachment.tile"
    static let removeIdentifier = "composer.attachment.remove"
    static let zoneIdentifier = "composer.attachment.zone"

    static let glyph: CGFloat = 18
    /// Le disque déborde de la tuile de 5 pt en haut et à droite.
    static let glyphOutset: CGFloat = 5
    static let side: CGFloat = 44
    /// La marge haute de la zone : la boîte ne monte pas plus haut.
    static let topRoom: CGFloat = MeeshySpacing.smPlus
    static let tileSide = ComposerAttachmentTileMetrics.side
    static let labelWidth = ComposerAttachmentTileMetrics.labelWidth

    static var face: CGRect { CGRect(x: 0, y: 0, width: tileSide, height: tileSide) }

    static var glyphRect: CGRect {
        CGRect(x: tileSide - glyph + glyphOutset, y: -glyphOutset, width: glyph, height: glyph)
    }

    static var box: CGRect {
        CGRect(x: glyphRect.midX - side / 2, y: -topRoom, width: side, height: side)
    }

    /// Ce qui se touche : la bande au-dessus de la face, la colonne à sa
    /// droite, et le disque.
    static var touchableRects: [CGRect] {
        [
            CGRect(x: box.minX, y: box.minY, width: side, height: face.minY - box.minY),
            CGRect(x: face.maxX, y: box.minY, width: box.maxX - face.maxX, height: side),
            glyphRect,
        ]
    }

    static func removes(at point: CGPoint) -> Bool {
        touchableRects.contains { $0.contains(point) }
    }

    /// Ce que la boîte dépasse à droite de la tuile.
    static var trailingReach: CGFloat { box.maxX - face.maxX }

    /// L'écart entre deux pièces : la boîte d'une croix s'arrête avant la face
    /// de la tuile suivante (la tuile est centrée sous son libellé).
    static var rowSpacing: CGFloat {
        max(MeeshySpacing.md, (tileSide + trailingReach - labelWidth).rounded(.up))
    }

    /// La marge droite de la rangée : la croix de la dernière pièce reste touchable.
    static var trailingPadding: CGFloat {
        max(MeeshySpacing.md, (trailingReach - (labelWidth - tileSide) / 2).rounded(.up))
    }
}

/// La forme touchable de la croix, dans le repère de sa boîte.
nonisolated private struct ComposerAttachmentRemoveHitShape: Shape {
    func path(in rect: CGRect) -> Path {
        let origin = ComposerAttachmentRemoveTarget.box.origin
        var path = Path()
        for touchable in ComposerAttachmentRemoveTarget.touchableRects {
            path.addRect(touchable.offsetBy(dx: -origin.x, dy: -origin.y))
        }
        return path
    }
}

/// Le ✕ rouge posé sur le coin haut-droit d'une tuile : un disque de 18 pt,
/// touchable selon `ComposerAttachmentRemoveTarget`.
struct ComposerAttachmentRemoveBadge: View {
    let accessibilityLabel: String
    let action: () -> Void

    private typealias Target = ComposerAttachmentRemoveTarget

    var body: some View {
        Button(action: action) {
            Image(systemName: "xmark")
                // Doctrine 82i : glyphe de suppression dans un disque fixe 18×18 → figé.
                .font(.system(size: 8, weight: .bold))
                .foregroundStyle(Color.white)
                .frame(width: Target.glyph, height: Target.glyph)
                .background(
                    Circle()
                        .fill(MeeshyColors.error)
                        .shadow(color: MeeshyColors.error.opacity(0.4), radius: 3, y: 1)
                )
                .position(x: Target.glyphRect.midX - Target.box.minX, y: Target.glyphRect.midY - Target.box.minY)
                .frame(width: Target.side, height: Target.side)
                .contentShape(ComposerAttachmentRemoveHitShape())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityIdentifier(Target.removeIdentifier)
        .offset(x: Target.box.maxX - Target.tileSide, y: Target.box.minY)
    }
}

// ============================================================================
// MARK: - ComposerPlaceTile
// ============================================================================

/// La tuile d'un lieu en attente d'envoi — même gabarit que celle d'une pièce.
struct ComposerPlaceTile: View {
    let place: SharedPlace
    let onRemove: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        let label = MediaKindLabel.placeLabel(place.name)
        return VStack(spacing: MeeshySpacing.xs) {
            ZStack(alignment: .topTrailing) {
                ComposerLocationTileArt()
                ComposerAttachmentRemoveBadge(
                    accessibilityLabel: String(localized: "conversation.view.composer.delete_attachment", defaultValue: "Supprimer \(label)", bundle: .main),
                    action: onRemove
                )
            }

            Text(label)
                .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .medium))
                .foregroundStyle(theme.textSecondary)
                .lineLimit(1)
                .frame(width: ComposerAttachmentTileMetrics.labelWidth)
        }
    }
}

/// L'épingle sur fond vert d'un lieu.
struct ComposerLocationTileArt: View {
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                .fill(
                    LinearGradient(
                        colors: [MeeshyColors.success, MeeshyColors.successDeep],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .frame(width: ComposerAttachmentTileMetrics.side, height: ComposerAttachmentTileMetrics.side)

            VStack(spacing: MeeshySpacing.xxs) {
                Image(meeshySymbol: MeeshySymbol.pin)
                    // Doctrine 86i : glyphe décoratif borné par la tuile fixe 56×56 → figé + masqué.
                    .font(.system(size: 22))
                    .foregroundStyle(.white, .white.opacity(MeeshyOpacity.medium))
                    .accessibilityHidden(true)
                Circle()
                    .fill(Color.white.opacity(MeeshyOpacity.medium))
                    .frame(width: 8, height: 4)
                    .scaleEffect(x: 1.8, y: 1)
            }
        }
    }
}

// ============================================================================
// MARK: - ComposerAudioTileArt
// ============================================================================

/// L'onde d'un son en attente, à la teinte de la pièce.
struct ComposerAudioTileArt: View {
    let tint: String
    var isPlaying: Bool = false

    private static let bars: [CGFloat] = [0.3, 0.8, 0.5, 1.0, 0.4, 0.9, 0.6]

    var body: some View {
        let color = Color(hex: tint)
        return ZStack {
            RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                .fill(
                    LinearGradient(
                        colors: [color, color.opacity(MeeshyOpacity.heavy)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .frame(width: ComposerAttachmentTileMetrics.side, height: ComposerAttachmentTileMetrics.side)

            HStack(spacing: 1.5) {
                ForEach(Self.bars.indices, id: \.self) { index in
                    RoundedRectangle(cornerRadius: 1)
                        .fill(Color.white.opacity(isPlaying ? 0.9 : 0.6))
                        .frame(width: 2, height: 4 + 14 * Self.bars[index])
                }
            }
            .frame(height: 20)
        }
    }
}

// ============================================================================
// MARK: - ComposerAttachmentLoadingArt
// ============================================================================

/// La face d'une pièce posée dont le fichier n'est pas encore prêt
/// (photothèque, iCloud, compression) : elle occupe sa place AUSSITÔT, montre
/// la vignette de sa source dès qu'elle est lisible, et l'anneau du kit dit
/// l'étape en cours (#26812).
struct ComposerAttachmentLoadingArt: View {
    let tint: String
    var preview: UIImage? = nil
    var preparation = ComposerPiecePreparation()

    var body: some View {
        ZStack {
            if let preview {
                Image(uiImage: preview)
                    .resizable()
                    .scaledToFill()
                    .frame(width: ComposerAttachmentTileMetrics.side, height: ComposerAttachmentTileMetrics.side)
            } else {
                Color(hex: tint).shimmer()
            }
            MeeshyProgressRing(progress: preparation.fraction, label: preparation.stage.ringLabel,
                               diameter: MeeshyControlSize.regular, scrim: true)
        }
        .frame(width: ComposerAttachmentTileMetrics.side, height: ComposerAttachmentTileMetrics.side)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
    }
}
