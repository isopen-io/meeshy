import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le contenu de la carte (#21165, planche
/// `docs/product/planche-carte-publication-en-conversation.html` § 1) : la FACE —
/// le média, ou sans média le visuel Imager tiré de la graine — avec l'auteur posé
/// dessus en haut et les compteurs en bas, puis, sous un média, la légende servie
/// par le Prisme. Feuille `Equatable` : elle ne se réévalue que si la carte ou mon
/// état changent, jamais le fil autour.
///
/// Quatre arrêts VoiceOver au plus : la carte (une phrase, qui ouvre la feuille,
/// avec « Voir le profil » et, sur ma publication, « Vues » en actions), ♥, 🔖, et le
/// diaporama ou le son s'il y en a un.
struct ContentLinkCardBody: View, Equatable {
    let card: ContentCard
    let accentColor: String
    let isDark: Bool
    var preferredLanguages: [String] = []
    var engagement: ContentLinkCardEngagement
    var viewsOpenViewers = false
    var onOpen: () -> Void = {}
    var onCopyLink: () -> Void = {}
    var onOpenProfile: () -> Void = {}
    var onOpenViewers: () -> Void = {}
    var onToggleLike: () -> Void = {}
    var onToggleBookmark: () -> Void = {}

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.card == rhs.card && lhs.accentColor == rhs.accentColor && lhs.isDark == rhs.isDark
            && lhs.preferredLanguages == rhs.preferredLanguages && lhs.engagement == rhs.engagement
            && lhs.viewsOpenViewers == rhs.viewsOpenViewers
    }

    /// Le liseré de mon état : l'accent de la conversation, assombri jusqu'à 3:1 contre le blanc.
    private var ring: Color {
        MessageCardFontStyle.color(.hex(AccentOnMedia.hex(accentColor)))
    }

    private var hasMediaFace: Bool {
        switch card.visual {
        case .media, .slideshow, .scene: return true
        case .none, .sound: return false
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            face
                .overlay { ContentLinkCardVeils() }
                .overlay(alignment: .top) {
                    ContentLinkCardAuthorBand(card: card, accentColor: accentColor, onOpenProfile: onOpenProfile)
                }
                .overlay(alignment: .bottom) {
                    ContentLinkCardStatsBand(views: card.stats.views, isViewed: card.isViewedByMe == true,
                                             engagement: engagement, ring: ring,
                                             onOpenViewers: viewsOpenViewers ? onOpenViewers : nil,
                                             onToggleLike: onToggleLike, onToggleBookmark: onToggleBookmark)
                }
            if hasMediaFace, let text = card.text {
                ContentLinkCardCaption(text: text, isDark: isDark)
            }
            ContentLinkCardActionRow(title: ContentLinkCardCopy.kind(card.kind), isDark: isDark,
                                     onCopyLink: onCopyLink, onOpen: onOpen)
        }
        .modifier(ContentLinkCardSurface(isDark: isDark))
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder
    private var face: some View {
        switch card.visual {
        case .slideshow:
            ContentLinkCardVisual(card: card, accentColor: accentColor, preferredLanguages: preferredLanguages,
                                  onOpen: onOpen, accessibilityPrefix: ContentLinkCardCopy.accessibilityLabel(for: card))
                .equatable()
                .accessibilityAction(named: Text(ContentLinkCardCopy.viewProfile), onOpenProfile)
                .modifier(ContentLinkCardLinkActions(onCopyLink: onCopyLink, onOpen: onOpen))
        case .media, .scene:
            cardElement(ContentLinkCardVisual(card: card, accentColor: accentColor,
                                              preferredLanguages: preferredLanguages, onOpen: onOpen).equatable())
        case .none:
            cardElement(imagerFace(height: ContentLinkCardImagerFace.faceHeight))
        case .sound(let sound):
            cardElement(imagerFace(height: ContentLinkCardImagerFace.soundFaceHeight))
                .overlay {
                    ContentLinkCardSound(sound: sound, accentColor: accentColor)
                        .padding(.horizontal, MeeshySpacing.smPlus)
                }
        }
    }

    private func imagerFace(height: CGFloat) -> some View {
        ContentLinkCardImagerFace(seed: card.imagerSeed, text: card.text, emoji: card.moodEmoji, height: height)
            .equatable()
            .modifier(ContentLinkCardOpenTap(onOpen: onOpen))
    }

    /// La carte comme UN élément : sa phrase, l'ouverture de la feuille, et ses actions nommées.
    private func cardElement<Face: View>(_ base: Face) -> some View {
        base
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(ContentLinkCardCopy.accessibilityLabel(for: card))
            .accessibilityHint(ContentLinkCardCopy.opensHint)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { onOpen() }
            .accessibilityAction(named: Text(ContentLinkCardCopy.viewProfile), onOpenProfile)
            .modifier(ContentLinkCardLinkActions(onCopyLink: onCopyLink, onOpen: onOpen))
            .modifier(ContentLinkCardViewersAction(isOffered: viewsOpenViewers, action: onOpenViewers))
            .accessibilityIdentifier("content-link-card")
    }
}

/// « Vues » n'est une action de la carte que là où le compteur est une commande.
struct ContentLinkCardViewersAction: ViewModifier {
    let isOffered: Bool
    let action: () -> Void

    func body(content: Content) -> some View {
        if isOffered {
            content.accessibilityAction(named: Text(ContentLinkCardCopy.viewers), action)
        } else {
            content
        }
    }
}

// MARK: - Légende (sous un média seulement)

/// La légende servie par le Prisme : deux lignes au plus. Le corps texte ne navigue
/// pas (#21175) ; VoiceOver l'a déjà entendue dans la phrase de la carte.
struct ContentLinkCardCaption: View {
    let text: String
    let isDark: Bool

    var body: some View {
        Text(text)
            .font(MeeshyFont.relative(MeeshyFont.labelSize))
            .foregroundStyle(isDark ? MeeshyColors.indigo100 : MeeshyColors.indigo950)
            .lineLimit(2)
            .truncationMode(.tail)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.smPlus)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityHidden(true)
    }
}

// MARK: - Pastille du type

/// Icône et mot du type — ceux du reste de l'app (`PostType.icon`,
/// « Publication », « Réel », « Story », « Humeur »).
struct ContentLinkCardKindPill: View {
    let kind: PostType
    let accentColor: String
    let onMedia: Bool

    var body: some View {
        HStack(spacing: MeeshySpacing.xxs) {
            Image(systemName: kind.icon)
            Text(ContentLinkCardCopy.kind(kind))
                .lineLimit(1)
        }
        .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
        .foregroundStyle(onMedia ? Color.white : Color(hex: accentColor))
        .padding(.horizontal, MeeshySpacing.xsPlus)
        .padding(.vertical, MeeshySpacing.xxs)
        .background(Capsule().fill(onMedia ? Color.black.opacity(MeeshyOpacity.strong) : Color(hex: accentColor).opacity(MeeshyOpacity.light)))
        .fixedSize()
        .accessibilityHidden(true)
    }
}
