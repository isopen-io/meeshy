import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le contenu de la carte (#21165, planche
/// `docs/product/planche-carte-publication-en-conversation.html` § 1, revue par le
/// porteur le 2026-12-02, #21306) : la FACE — le média, ou sans média le visuel
/// Imager tiré de la graine — avec l'en-tête posé dessus en haut et les compteurs
/// en bas (👁 · ❤ · Envoyer · 🔖), puis, SEULEMENT si le contenu a un texte, la
/// zone du bas : ce texte servi par le Prisme et ses autres versions. Aucune
/// barre d'action, aucun type, aucun texte en double sur la face. Feuille
/// `Equatable` : elle ne se réévalue que si la carte ou mon état changent.
///
/// Arrêts VoiceOver : la carte (une phrase, qui ouvre le flux, avec « Voir le
/// profil », « Envoyer » et, sur ma publication, « Vues » en actions), ♥, Envoyer,
/// 🔖, les drapeaux du texte, et le diaporama ou le son s'il y en a un.
struct ContentLinkCardBody: View, Equatable {
    let card: ContentCard
    let accentColor: String
    let isDark: Bool
    var preferredLanguages: [String] = []
    var engagement: ContentLinkCardEngagement
    var viewsOpenViewers = false
    var onOpen: () -> Void = {}
    var onSend: () -> Void = {}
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

    /// Le texte du contenu vit dans la zone du bas, jamais sur la face.
    private var hasText: Bool { card.text != nil }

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
                                             onToggleLike: onToggleLike, onSend: onSend,
                                             onToggleBookmark: onToggleBookmark)
                }
            if let text = card.text {
                ContentLinkCardCaption(text: text, versions: card.textVersions, preferredLanguages: preferredLanguages,
                                       isDark: isDark, lineLimit: card.visual == .none ? 6 : 3)
                    .id(card.postId)
            }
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
                .accessibilityAction(named: Text(ContentLinkCardCopy.send), onSend)
        case .media, .scene:
            cardElement(ContentLinkCardVisual(card: card, accentColor: accentColor,
                                              preferredLanguages: preferredLanguages, onOpen: onOpen).equatable())
        case .none:
            cardElement(imagerFace(height: hasText ? ContentLinkCardImagerFace.textlessFaceHeight : ContentLinkCardImagerFace.faceHeight))
        case .sound(let sound):
            cardElement(imagerFace(height: ContentLinkCardImagerFace.soundFaceHeight))
                .overlay {
                    ContentLinkCardSound(sound: sound, accentColor: accentColor)
                        .padding(.horizontal, MeeshySpacing.smPlus)
                }
        }
    }

    private func imagerFace(height: CGFloat) -> some View {
        ContentLinkCardImagerFace(seed: card.imagerSeed, text: nil, emoji: card.moodEmoji, height: height)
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
            .accessibilityAction(named: Text(ContentLinkCardCopy.send), onSend)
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

// MARK: - Zone du bas (seulement si le contenu a un texte)

/// **Le texte du contenu, et ses autres versions** (#21306) : servi par le Prisme
/// du lecteur, avec les drapeaux de l'original et des traductions qui répondent à
/// ses langues — le même contrôle que le fil (`FeedPostCard.availableFlags`,
/// `LanguageFlagChip`). Un drapeau touché montre cette version ; le texte ne
/// navigue pas, et VoiceOver l'a déjà entendu dans la phrase de la carte.
struct ContentLinkCardCaption: View {
    let text: String
    let versions: ContentCard.TextVersions
    let preferredLanguages: [String]
    let isDark: Bool
    let lineLimit: Int

    @State private var chosenLanguage: String?

    private var activeLanguage: String {
        chosenLanguage ?? versions.servedLanguage ?? versions.originalLanguage ?? ""
    }

    private var shown: String {
        chosenLanguage.flatMap(versions.text(in:)) ?? text
    }

    private var flags: [String] {
        FeedPostCard.availableFlags(originalLanguage: versions.originalLanguage, translationKeys: versions.languages,
                                    preferredLanguages: preferredLanguages, activeLanguage: activeLanguage)
            .filter { versions.text(in: $0) != nil }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            Text(shown)
                .font(MeeshyFont.relative(MeeshyFont.labelSize))
                .foregroundStyle(isDark ? MeeshyColors.indigo100 : MeeshyColors.indigo950)
                .lineLimit(lineLimit)
                .truncationMode(.tail)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityHidden(chosenLanguage == nil)
            if !flags.isEmpty {
                HStack(spacing: 0) {
                    ForEach(flags, id: \.self) { code in
                        LanguageFlagChip(code: code, isActive: false) { chosenLanguage = code }
                    }
                }
                .padding(.leading, -MeeshySpacing.xs)
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.top, MeeshySpacing.smPlus)
        .padding(.bottom, flags.isEmpty ? MeeshySpacing.smPlus : 0)
        .animation(.easeInOut(duration: 0.15), value: chosenLanguage)
        .accessibilityIdentifier("content-link-card-text")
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
