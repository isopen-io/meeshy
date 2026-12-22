import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La surimpression de la face** (#21165, planche
/// `docs/product/planche-carte-publication-en-conversation.html` § 1, § 3, § 7) :
/// deux voiles noirs, l'auteur en haut, les trois compteurs en bas. Le blanc sur le
/// voile est la seule encre de la face, quelle que soit la palette dessous.
enum ContentLinkCardFaceLayout {
    /// La bande qui porte du texte : 44 pt, sous un voile plein.
    static let bandHeight: CGFloat = 44
    /// Le voile du haut s'efface jusqu'à 92 pt, celui du bas jusqu'à 100 pt.
    static let topVeilHeight: CGFloat = 92
    static let bottomVeilHeight: CGFloat = 100
    /// Noir à 60 % en haut (5,7:1 au pire), à 64 % en bas (6,7:1) — jamais 50 %, qui tombe à 3,95:1.
    static let topVeilOpacity: Double = 0.60
    static let bottomVeilOpacity: Double = 0.64
    /// La rangée d'actions (#22629) : glyphe d'un sous-titre (~14 pt), liseré de
    /// mon état 5 pt plus grand, chiffre d'une légende (`caption2`). Le dessin
    /// rapetisse, la zone de toucher reste `MeeshyControlSize.tapTarget` (44 pt).
    static let statGlyphSide: CGFloat = 14
    static let statRingSide: CGFloat = statGlyphSide + 5
    static let statFigureSize: CGFloat = MeeshyFont.captionSize
    static let statFigureSpacing: CGFloat = MeeshySpacing.xxs
    /// L'impulsion qui lève le doute sur un j'aime : 1 → 1,18 → 1 en 180 ms.
    static let pulseScale: CGFloat = 0.18
    static let pulseDuration: Double = 0.18
}

// MARK: - Voiles

struct ContentLinkCardVeils: View {
    var body: some View {
        VStack(spacing: 0) {
            veil(opacity: ContentLinkCardFaceLayout.topVeilOpacity, height: ContentLinkCardFaceLayout.topVeilHeight,
                 start: .top, end: .bottom)
            Spacer(minLength: 0)
            veil(opacity: ContentLinkCardFaceLayout.bottomVeilOpacity, height: ContentLinkCardFaceLayout.bottomVeilHeight,
                 start: .bottom, end: .top)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func veil(opacity: Double, height: CGFloat, start: UnitPoint, end: UnitPoint) -> some View {
        let solid = ContentLinkCardFaceLayout.bandHeight / height
        return LinearGradient(
            stops: [
                .init(color: Color.black.opacity(opacity), location: 0),
                .init(color: Color.black.opacity(opacity), location: solid),
                .init(color: Color.black.opacity(0), location: 1),
            ],
            startPoint: start, endPoint: end
        )
        .frame(height: height)
    }
}

// MARK: - Bande d'auteur

/// Avatar de 20 pt, nom affiché, date relative — qui ouvrent le PROFIL de
/// l'auteur — puis la pastille du type. VoiceOver l'entend par l'action « Voir le
/// profil » de la carte : la bande elle-même n'est pas un arrêt de plus.
struct ContentLinkCardAuthorBand: View {
    let card: ContentCard
    let accentColor: String
    let onOpenProfile: () -> Void

    var body: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            Button(action: onOpenProfile) {
                HStack(spacing: MeeshySpacing.xsPlus) {
                    MeeshyKnownIdentity(card.author.id) { ring in
                        MeeshyAvatar(name: card.author.name, context: .custom(ContentLinkCardLayout.avatarSide),
                                     avatarURL: card.author.avatarURL, ring: ring, isDark: true)
                    }
                    Text(card.author.name)
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                        .lineLimit(1)
                    Text(verbatim: "· " + RelativeTimeFormatter.shortString(for: card.createdAt))
                        .font(MeeshyFont.relative(MeeshyFont.smallSize))
                        .lineLimit(1)
                        .fixedSize()
                }
                .frame(minHeight: ContentLinkCardFaceLayout.bandHeight)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Spacer(minLength: 0)
            ContentLinkCardKindPill(kind: card.kind, accentColor: accentColor, onMedia: true)
        }
        .foregroundStyle(Color.white)
        .shadow(color: Color.black.opacity(0.45), radius: 1, x: 0, y: 1)
        .padding(.horizontal, MeeshySpacing.smPlus)
        .frame(height: ContentLinkCardFaceLayout.bandHeight)
        .accessibilityHidden(true)
    }
}

// MARK: - Bande des compteurs

/// 👁 vues · ♥ j'aime · Envoyer · 🔖 favori, chacun dans une cible de 44 × 44. Mon état se lit
/// au LISERÉ à l'accent de la conversation autour du glyphe blanc (assombri à 3:1,
/// `AccentOnMedia`) : il change la forme du glyphe, pas seulement sa couleur, et le
/// chiffre ne prend aucune couleur. Plus de compteur de commentaires (décision du
/// porteur sur la planche).
struct ContentLinkCardStatsBand: View {
    /// `nil` : le lecteur n'est pas l'auteur, le compteur de vues n'est pas peint (#24747).
    let views: Int?
    let isViewed: Bool
    let engagement: ContentLinkCardEngagement
    let ring: Color
    /// Présent seulement sur MA publication dont la passerelle sert la liste.
    let onOpenViewers: (() -> Void)?
    let onToggleLike: () -> Void
    /// « Envoyer » (#21306) : la vue d'envoi Meeshy du contenu, juste avant le favori.
    let onSend: () -> Void
    let onToggleBookmark: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            viewsStat
            ContentLinkCardToggleStat(symbol: "heart.fill", count: engagement.likes, isOn: engagement.isLiked, ring: ring,
                                      label: ContentLinkCardCopy.like, identifier: "content-link-card-like",
                                      action: onToggleLike)
            Spacer(minLength: 0)
            ContentLinkCardSendButton(identifier: "content-link-card-send", action: onSend)
            ContentLinkCardToggleStat(symbol: "bookmark.fill", count: engagement.bookmarks, isOn: engagement.isBookmarked,
                                      ring: ring, label: ContentLinkCardCopy.favorite,
                                      identifier: "content-link-card-bookmark", action: onToggleBookmark)
        }
        .padding(.horizontal, MeeshySpacing.xxs)
        .frame(height: ContentLinkCardFaceLayout.bandHeight)
    }

    @ViewBuilder
    private var viewsStat: some View {
        if let views { viewsFigure(views) }
    }

    @ViewBuilder
    private func viewsFigure(_ views: Int) -> some View {
        let figure = ContentLinkCardStatFigure(symbol: "eye.fill", count: views, isOn: isViewed, ring: ring, pulses: 0)
            .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
        if let onOpenViewers {
            Button(action: onOpenViewers) { figure.contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .accessibilityHidden(true)
                .accessibilityIdentifier("content-link-card-views")
        } else {
            figure
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }
}

/// « Transférer » sur la face (#25759) : la flèche du transfert d'un message, sans
/// chiffre — il ouvre la vue d'envoi Meeshy, d'où l'on partage aussi hors de
/// Meeshy, enregistre et copie.
struct ContentLinkCardSendButton: View {
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button {
            action()
        } label: {
            Image(systemName: MessageActionVerb.forward.filledSymbol)
                .font(MeeshyFont.relative(ContentLinkCardFaceLayout.statGlyphSide, weight: .semibold))
                .foregroundStyle(Color.white)
                .shadow(color: Color.black.opacity(0.45), radius: 1, x: 0, y: 1)
                .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(ContentLinkCardCopy.send)
        .accessibilityHint(ContentLinkCardCopy.sendHint)
        .accessibilityIdentifier(identifier)
    }
}

/// Une commande à bascule de la face : son glyphe, son chiffre, son état dit à
/// VoiceOver (« J'aime », « 56 », sélectionné).
struct ContentLinkCardToggleStat: View {
    let symbol: String
    let count: Int
    let isOn: Bool
    let ring: Color
    let label: String
    let identifier: String
    let action: () -> Void

    @State private var pulses = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button {
            withAnimation(reduceMotion ? nil : .easeOut(duration: ContentLinkCardFaceLayout.pulseDuration)) { pulses += 1 }
            action()
        } label: {
            ContentLinkCardStatFigure(symbol: symbol, count: count, isOn: isOn, ring: ring, pulses: pulses)
                .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityValue(Text(verbatim: "\(count)"))
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier(identifier)
    }
}

/// Le glyphe blanc — cerné d'un liseré d'accent et d'un halo noir de 1 pt quand
/// l'état est le mien — suivi de son chiffre abrégé.
struct ContentLinkCardStatFigure: View {
    let symbol: String
    let count: Int
    let isOn: Bool
    let ring: Color
    let pulses: Int

    var body: some View {
        HStack(spacing: ContentLinkCardFaceLayout.statFigureSpacing) {
            ZStack {
                if isOn {
                    Image(systemName: symbol)
                        .font(MeeshyFont.relative(ContentLinkCardFaceLayout.statRingSide, weight: .black))
                        .foregroundStyle(ring)
                        .shadow(color: Color.black.opacity(0.8), radius: 0.5)
                }
                Image(systemName: symbol)
                    .font(MeeshyFont.relative(ContentLinkCardFaceLayout.statGlyphSide, weight: .semibold))
                    .foregroundStyle(Color.white)
            }
            .modifier(ContentLinkCardPulse(progress: Double(pulses)))
            Text(verbatim: CompactCountLabel.text(count))
                .font(MeeshyFont.relative(ContentLinkCardFaceLayout.statFigureSize, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(Color.white)
        }
        .shadow(color: Color.black.opacity(0.45), radius: 1, x: 0, y: 1)
    }
}

/// L'impulsion d'échelle d'un toucher : chaque geste fait passer `progress` d'un
/// entier au suivant, et l'échelle suit 1 → 1,18 → 1 sur ce trajet. Sans
/// animation (moins d'animations demandé), l'entier saute et l'échelle reste à 1.
struct ContentLinkCardPulse: GeometryEffect {
    var progress: Double

    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        let phase = progress - progress.rounded(.down)
        let scale = 1 + ContentLinkCardFaceLayout.pulseScale * CGFloat(sin(.pi * phase))
        let transform = CGAffineTransform(translationX: size.width / 2, y: size.height / 2)
            .scaledBy(x: scale, y: scale)
            .translatedBy(x: -size.width / 2, y: -size.height / 2)
        return ProjectionTransform(transform)
    }
}
