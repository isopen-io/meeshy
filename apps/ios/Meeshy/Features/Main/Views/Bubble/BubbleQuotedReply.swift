import SwiftUI
import MeeshySDK
import MeeshyUI

/// Reply preview affichee a l'interieur d'une bulle (citation du message
/// auquel on repond). Delegue a `BubbleStoryReplyPreview` quand la cible
/// est une story.
///
/// Was: ThemedMessageBubble.quotedReplyView (lines 961-1031) +
/// storyReplyPreview (lines 1034-1086) + replyAttachmentIcon (lines 1088-1097).
///
/// `ReplyReference` n'est ni Equatable ni Hashable cote SDK
/// (Codable & Sendable seulement), donc on projette les champs
/// rendus dans `ReplySlice` pour comparer manuellement.
///
/// **LOI DES ZONES** (directive produit 2026-08-24, appliquee ici le meme
/// jour). Une citation n'offre que TROIS classes de zone tactile, et pas une
/// de plus :
/// 1. l'AVATAR de l'auteur cite -> ouvre son profil (`onQuotedAuthorTap`) ;
/// 2. la MINIATURE ou l'ICONE DE LECTURE -> joue ou affiche le media EN PLEIN
///    ECRAN (`onQuotedMediaTap`) ;
/// 3. TOUT LE RESTE, LE NOM COMPRIS -> retour au message cite.
///
/// Cette peau ne VIOLAIT pas la loi avant ce lot : elle n'offrait qu'une seule
/// zone, et son nom n'a jamais ete tactile. Il lui manquait les zones 1 et 2 —
/// un ECART, pas une infraction. Il est comble ici parce que cette peau etait,
/// lors de ce lot, celle que voyait TOUT LE MONDE (le programme beta naissait
/// eteint, donc les modes de lecture aussi). Depuis la sortie de beta
/// (2026-09-14, #6482), Bulles est un choix parmi les modes de lecture.
///
/// **La zone 3 vit chez l'HOTE, pas ici** — les trois hotes de ce composant
/// (`BubbleStandardLayout.bubbleInnerContentBody`,
/// `BubbleStandardLayout+Media.mediaWithReplyContainerBody`,
/// `ConversationMediaViews.replyTopSlot`) l'enveloppent chacun d'UN
/// `.onTapGesture` vers `onReplyTap`/`onStoryReplyTap`. Les zones 1 et 2 sont
/// des gestes ENFANTS : SwiftUI donne la priorite au plus interne, et ce qui
/// n'est pas couvert par elles retombe naturellement sur l'hote.
///
/// **Une zone non CABLEE n'est pas posee.** Sans son gestionnaire, aucun geste
/// n'est attache : le tap traverse jusqu'a la zone 3 au lieu d'etre avale par
/// une cible morte (loi 4 du depot — « un controle existe s'il a un effet »).
/// C'est pourquoi `authorGateTap` et `mediaGateTap` rendent un optionnel, et
/// non un booleen.
///
/// **Un media PROTEGE n'a pas de zone 2** (`reply.quotedMediaIsProtected`, vue
/// unique ou floute). Ni vignette, ni `play.circle.fill` : la vignette voyage
/// sans condition depuis la passerelle, et l'hote refuse deja d'ouvrir un tel
/// attachement (`MessageListViewController.openQuotedMedia`). Armer cette zone
/// reviendrait a annoncer une lecture par-dessus un verrou — un controle qui
/// ment — et a offrir l'apercu en clair d'un contenu a vue unique a tout le
/// fil, sur la peau que voit TOUT LE MONDE, a chaque relecture. Le glyphe
/// generique reste, le tap retombe en zone 3, et le media garde son propre
/// geste de revelation sur la rangee d'origine.
///
/// **Carrousel** : la citation est une PORTE, pas une galerie : UNE miniature,
/// et depuis #9911 le badge « +N » quand elle cite un message ENTIER à
/// plusieurs tuiles (`ReplyReference.quotedPieceCount`). Le tap ouvre le plein
/// ecran de la conversation, ou les images 2..N sont atteignables au balayage.
///
/// Gardes : `BubbleQuotedReplyZoneLawTests`.
struct BubbleQuotedReply: View, Equatable {
    @Environment(\.announcesCapture) private var announcesCapture // #9617 — la surface annonce-t-elle sa capture ?
    /// Style d'enveloppe de la citation.
    /// - `.card` : variante historique — RR12 + bgColor teinté + paddings extérieurs (top 6, horizontal 6). Hôte = bulle chat colorée.
    /// - `.inline` : sans RR12 ni paddings extérieurs — la surface vient du parent (widget audio `playerBackground` ou conteneur unifié média+reply).
    /// Spec : `docs/superpowers/specs/2026-05-20-ios-reply-no-bubble-around-media-design.md` §4.2
    enum Style: Equatable {
        case card
        case inline
    }

    var style: Style = .card
    /// La peau qui HÉBERGE la citation. `.focal` quand le widget audio de la
    /// rangée plate la monte (`FocalAudioBlock`) : elle y suit alors la règle
    /// de la rangée — nom seul, sans avatar (#7491), et le budget de lignes
    /// focal.
    var skin: QuotedReplyPresentation.Skin = .bubble
    let reply: ReplyReference
    let parentIsMe: Bool
    let accentHex: String
    let isDark: Bool
    let mentionDisplayNames: [String: String]
    /// La présence SERVIE de l'auteur cité (#10956), résolue par l'hôte : une lecture de
    /// magasin faite au rendu serait invisible du `==` manuel ci-dessous. `nil` ⇒ aucun point.
    var authorPresence: PresenceState? = nil
    /// ZONE 1 — tap sur l'AVATAR de l'auteur cite -> sa fiche profil
    /// (resolution hote : `MessageListViewController.openQuotedAuthorProfile`,
    /// qui relit le message cite dans le store pour ouvrir le profil REEL).
    /// `nil` ⇒ zone 1 non armee, le tap retombe sur la zone 3.
    var onQuotedAuthorTap: ((ReplyReference) -> Void)? = nil
    /// ZONE 2 — tap sur la MINIATURE ou l'ICONE DE LECTURE -> le media cite en
    /// PLEIN ECRAN, ou sa lecture pour un audio (resolution hote :
    /// `MessageListViewController.openQuotedMedia`). Meme regle de nullite.
    var onQuotedMediaTap: ((ReplyReference) -> Void)? = nil

    /// **La taille de texte du lecteur décide du budget de la citation** (#5103).
    /// Sans elle, le nombre de signes qu'on garde avant de couper serait le même
    /// à `large` et à `accessibility3` — et la coupure par mot ne servirait à
    /// rien, `lineLimit` reprenant la main au milieu d'un mot.
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.bubbleSkin) private var bubbleSkin

    /// Cote de l'avatar de la ZONE 1 — la MEME que celle de la rangee plate
    /// (`FocalMetrics.Avatar.size`), sans emprunter le jeton d'une autre peau :
    /// une citation montre le meme visage a la meme taille, quelle que soit la
    /// peau qui la rend.
    static let authorAvatarSize: CGFloat = 22

    /// Cote de la miniature citee — valeur historique de ce fichier, NOMMEE
    /// pour que la ZONE 2 et son bouton play parlent de la meme surface.
    static let thumbnailSize: CGFloat = 38

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.style == rhs.style &&
        lhs.skin == rhs.skin &&
        lhs.parentIsMe == rhs.parentIsMe &&
        lhs.accentHex == rhs.accentHex &&
        lhs.isDark == rhs.isDark &&
        lhs.mentionDisplayNames == rhs.mentionDisplayNames &&
        lhs.authorPresence == rhs.authorPresence &&
        Self.replySlice(lhs.reply) == Self.replySlice(rhs.reply)
    }

    /// Champs effectivement lus par le body. Tout changement dans le rendu
    /// doit synchroniser cette projection.
    private static func replySlice(_ reply: ReplyReference) -> ReplySlice {
        ReplySlice(
            messageId: reply.messageId,
            authorName: reply.authorName,
            authorColor: reply.authorColor,
            authorAvatarUrl: reply.authorAvatarUrl,
            previewText: reply.previewText,
            isMe: reply.isMe,
            attachmentType: reply.attachmentType,
            attachmentThumbnailUrl: reply.attachmentThumbnailUrl,
            attachmentFileUrl: reply.attachmentFileUrl,
            attachmentIsProtected: reply.attachmentIsProtected,
            attachmentThumbHash: reply.attachmentThumbHash,
            attachmentWidth: reply.attachmentWidth,
            attachmentHeight: reply.attachmentHeight,
            attachmentDurationMs: reply.attachmentDurationMs,
            attachmentFileSize: reply.attachmentFileSize,
            attachmentPageCount: reply.attachmentPageCount,
            attachmentMimeType: reply.attachmentMimeType,
            isStoryReply: reply.isStoryReply,
            storyPublishedAt: reply.storyPublishedAt,
            storyReactionCount: reply.storyReactionCount,
            storyCommentCount: reply.storyCommentCount,
            storyThumbnailUrl: reply.storyThumbnailUrl,
            moodEmoji: reply.moodEmoji,
            storyUnavailable: reply.storyUnavailable,
            quotedPieceCount: reply.quotedPieceCount,
            authorIsAnonymous: reply.authorIsAnonymous,
            authorRing: reply.authorRing
        )
    }

    fileprivate struct ReplySlice: Equatable {
        let messageId: String
        let authorName: String
        let authorColor: String
        /// L'avatar de la ZONE 1 arrive APRES coup (premier refresh serveur,
        /// hydratation du cache). Sans lui dans la projection, la citation
        /// resterait figee sur ses initiales pour toujours.
        let authorAvatarUrl: String?
        let previewText: String
        let isMe: Bool
        let attachmentType: String?
        let attachmentThumbnailUrl: String?
        /// L'adresse du fichier cité DÉCIDE qu'une vidéo sans vignette montre
        /// son poster (#8230) : elle arrive avec l'écho serveur, et sans elle
        /// dans la projection la citation resterait sur son glyphe.
        let attachmentFileUrl: String?
        /// La protection DECIDE si la vignette et le badge play sont rendus.
        /// Absente de cette projection, la citation resterait figee sur le
        /// rendu de la premiere resolution : un media revele — ou une
        /// protection qui arrive enfin sur le fil — ne redessinerait jamais.
        let attachmentIsProtected: Bool?
        /// Les SEPT faits du media cite (#4945) — le flou ThumbHash de la
        /// miniature et la ligne « 1024×768 · 0:42 · 1,2 Mo ». Ils arrivent
        /// APRES coup sur le chemin nominal : la bulle optimiste ne connait
        /// que ce que l'appareil tient, l'echo serveur apporte le reste.
        /// Absents de cette projection, la citation resterait figee sur sa
        /// PREMIERE resolution — c'est exactement le defaut que
        /// `authorAvatarUrl` et `attachmentIsProtected` ont deja eu.
        let attachmentThumbHash: String?
        let attachmentWidth: Int?
        let attachmentHeight: Int?
        let attachmentDurationMs: Int?
        let attachmentFileSize: Int?
        let attachmentPageCount: Int?
        let attachmentMimeType: String?
        let isStoryReply: Bool
        let storyPublishedAt: Date?
        let storyReactionCount: Int?
        let storyCommentCount: Int?
        let storyThumbnailUrl: String?
        let moodEmoji: String?
        let storyUnavailable: Bool?
        /// « +N » (#9911) — arrive avec l'écho serveur ; absent de la
        /// projection, le badge resterait figé sur la première résolution.
        let quotedPieceCount: Int?
        /// #10286 — un auteur sans compte rend ses adresses inertes.
        let authorIsAnonymous: Bool?
        let authorRing: ServedProfileDecorItem?
    }

    private var theme: ThemeManager { ThemeManager.shared }

    /// Distinct des liens URL — et thématisé (cf. `MeeshyColors.mentionColor`).
    private var mentionTint: Color {
        MeeshyColors.mentionColor(isDark: isDark)
    }

    private var hashtagTint: Color {
        MeeshyColors.hashtagColor(isDark: isDark)
    }

    /// NOM de l'auteur cité. Pour un mood échoé par le serveur, `authorName`
    /// peut être vide → on retombe sur le libellé localisé "Humeur".
    ///
    /// C'est ce nom-là que l'avatar reçoit : ses INITIALES en dérivent, et
    /// « Alice : » y produirait un « A: » — la ponctuation du titre n'a rien
    /// à faire dans un monogramme.
    private var quotedAuthorName: String {
        if reply.isMe { return String(localized: "bubble.reply.you", defaultValue: "Vous", bundle: .main) }
        if !reply.authorName.isEmpty { return reply.authorName }
        if reply.moodEmoji != nil { return String(localized: "bubble.reply.mood", defaultValue: "Humeur", bundle: .main) }
        return reply.authorName
    }

    /// Le titre RENDU — « Alice : », composé par la règle partagée des trois
    /// peaux (`QuotedReplyPresentation`), espace insécable comprise.
    private var quotedTitle: String {
        QuotedReplyPresentation.title(author: quotedAuthorName)
    }

    /// La ligne de détails du média cité — « 1024×768 · 0:42 · 1,2 Mo » —, ou
    /// `nil` quand aucun fait n'est connu et pour tout média PROTÉGÉ : la
    /// règle partagée refuse d'un seul endroit ce qui décrirait le secret par
    /// la bande.
    private var quotedDetails: String? {
        QuotedReplyPresentation.detailsLabel(for: reply)
    }

    /// « 1024×768 · 0:42 · 1,2 Mo » — les faits du média cité, jamais son
    /// contenu : la ligne disparaît entièrement pour un média protégé, la règle
    /// partagée rendant `nil`.
    ///
    /// Sous-vue NOMMÉE plutôt qu'écrite dans le corps : `body` compose déjà un
    /// `MessageTextRenderer.render` à sept arguments dans une pile de quatre
    /// niveaux, et chaque expression ajoutée là se paie en temps d'inférence.
    /// Même motif que `moodDateLabel(previewColor:)` juste en dessous.
    @ViewBuilder
    private func quotedDetailsLine(previewColor: Color) -> some View {
        if let details = quotedDetails {
            Text(details)
                .font(.caption2)
                .foregroundStyle(previewColor.opacity(MeeshyOpacity.intense))
                .lineLimit(QuotedReplyPresentation.titleLineLimit)
        }
    }

    /// Date de publication du mood cité, rendue sur la ligne de titre.
    /// Vide pour toute citation qui n'est pas un mood : les citations de
    /// message et de story gardent leur composition d'origine.
    @ViewBuilder
    private func moodDateLabel(previewColor: Color) -> some View {
        if reply.moodEmoji != nil, let date = reply.storyPublishedAt {
            Text(date, style: .relative)
                .font(.caption2)
                .foregroundStyle(previewColor.opacity(MeeshyOpacity.intense))
                .lineLimit(QuotedReplyPresentation.titleLineLimit)
                .layoutPriority(-1)
        }
    }

    // MARK: - LOI DES ZONES : les deux portes et leur armement

    /// La ZONE 1 n'existe que pour la citation d'un MESSAGE. Une story ou une
    /// humeur citee porte `authorName == "Story"` (ou reste vide) et aucun
    /// avatar ne voyage avec son instantane : il n'y a pas de personne a
    /// ouvrir, et l'hote fabriquerait une fiche au nom de « Story ». Les
    /// QUATRE producteurs d'une citation de story ou d'humeur posent
    /// `isStoryReply: true` — un seul predicat suffit donc a les couvrir.
    private var showsAuthorGate: Bool {
        !reply.isStoryReply && QuotedReplyPresentation.showsAuthorAvatar(for: skin)
    }

    /// Le geste de la ZONE 1, ou `nil` s'il n'y a rien a declencher.
    private var authorGateTap: (() -> Void)? {
        guard let onQuotedAuthorTap, showsAuthorGate else { return nil }
        return { onQuotedAuthorTap(reply) }
    }

    /// URL de la miniature citee — piece jointe d'un message, ou story.
    ///
    /// Une piece jointe PROTEGEE (vue unique, floutee) n'en fournit AUCUNE :
    /// la vignette voyage sans condition depuis la passerelle, la protection
    /// est ce qui decide de la rendre. Sans ce filtre, la citation d'une video
    /// a vue unique affichait sa vignette en clair, visible par tout le fil et
    /// a chaque relecture.
    private var thumbnailUrlString: String? {
        if reply.isStoryReply {
            guard let raw = reply.storyThumbnailUrl, !raw.isEmpty else { return nil }
            return raw
        }
        guard !reply.quotedMediaIsProtected,
              let raw = reply.attachmentThumbnailUrl, !raw.isEmpty else { return nil }
        return raw
    }

    /// Genre de la piece jointe citee — resolu UNE fois : le glyphe, le badge
    /// play et la question « ce glyphe est-il la zone media ? » la posent tous
    /// les trois.
    private var attachmentKind: AttachmentKind? {
        Self.resolveAttachmentKind(reply.attachmentType)
    }

    /// Le geste de la ZONE 2, ou `nil`. Une STORY citee en est exclue : son
    /// chemin (zone 3 -> `onStoryReplyTap`) ouvre DEJA le viewer plein ecran
    /// demande, et le dedoubler serait un second point actionnable pour une
    /// seule capacite.
    ///
    /// **Un media PROTEGE n'arme rien non plus.** `MessageListViewController
    /// .openQuotedMedia` refuse deja de l'ouvrir : l'armer ici poserait un
    /// `play.circle.fill` par-dessus un verrou, c'est-a-dire un controle qui
    /// ment. Le tap retombe en zone 3, ou le media garde son propre geste de
    /// revelation sur la rangee d'origine.
    private var mediaGateTap: (() -> Void)? {
        guard let onQuotedMediaTap, !reply.isStoryReply, !reply.quotedMediaIsProtected,
              reply.attachmentType != nil || thumbnailUrlString != nil
        else { return nil }
        return { onQuotedMediaTap(reply) }
    }

    /// ZONE 2, forme SANS miniature. Le glyphe ne devient tactile que si
    /// aucune miniature ne porte deja la zone media (sinon deux points
    /// actionnables pour une capacite) ET si le media s'ouvre vraiment
    /// (`isMedia` = image/video/audio). Un document renverrait au message
    /// cite — ce que la zone 3 fait deja sous lui.
    private var glyphOpensTheMedia: Bool {
        mediaFace == nil && (attachmentKind?.isMedia ?? false)
    }

    /// La FACE du média cité (#8230) — vignette, poster extrait d'une vidéo
    /// sans vignette, ou aperçu d'un vocal —, décidée par la règle partagée
    /// des deux peaux, qui tranche la protection d'abord. `nil` ⇒ le glyphe
    /// de la ligne d'aperçu reste seul.
    private var mediaFace: QuotedReplyPresentation.MediaFace? {
        QuotedReplyPresentation.mediaFace(for: reply)
    }

    /// ZONE 2 et la carte du contenu cité, sous l'auteur.
    @ViewBuilder
    private var quotedFaces: some View {
        quotedThumbnail
            .quotedExtraPieces(reply)

        if let card = quotedContentCard {
            QuotedContentLinkCard(match: card, accentColor: accentHex, isDark: isDark)
        }
    }

    /// La carte du contenu Meeshy que porte le message cité : répondre à un
    /// message-carte montre la carte, la réponse dessous, comme une image citée.
    private var quotedContentCard: ContentLinkMatch? {
        QuotedReplyPresentation.contentCard(for: reply)
    }

    /// La teinte des textes secondaires de la citation — celle de l'aperçu,
    /// que l'aperçu d'un vocal cité reprend.
    private var quotePreviewColor: Color {
        parentIsMe ? bubbleSkin.ink(MeeshyOpacity.heavy) : theme.textMuted
    }

    /// ZONE 1 — l'avatar de l'auteur cite, seule porte vers son profil. Le NOM
    /// pose a cote reste INERTE : un tap dessus traverse jusqu'a la zone 3.
    ///
    /// Composant PARTAGE du depot (`MeeshyAvatar`), a qui l'on confie son
    /// propre `onTap` : il porte alors sa forme de frappe CIRCULAIRE, son
    /// retour haptique et son libelle — rien n'est redessine ici. Pas d'anneau
    /// story ni d'humeur : une citation est une trace figee du passe. La presence
    /// SERVIE et le contour equipe, eux, se peignent comme sur tout avatar de la
    /// personne (#10955, #10946).
    ///
    /// L'avatar est dessine MEME sans URL (initiales colorees, repli natif du
    /// composant) : la porte vers le profil ne depend jamais d'une photo.
    @ViewBuilder
    private var authorGate: some View {
        if showsAuthorGate {
            MeeshyAvatar(
                name: quotedAuthorName,
                context: .custom(Self.authorAvatarSize),
                accentColor: reply.isMe ? accentHex : reply.authorColor,
                avatarURL: reply.authorAvatarUrl,
                presenceState: reply.isMe ? nil : authorPresence,
                ring: reply.authorRing,
                enablePulse: false,
                isDark: isDark,
                onTap: authorGateTap
            )
            .accessibilityAddTraits(authorGateTraits)
            .accessibilityHint(authorGateHint)
        }
    }

    /// Un trait de BOUTON sur un avatar que l'hote n'a pas cable serait un
    /// mensonge : VoiceOver annoncerait une cible qui ne fait rien. Le trait
    /// suit donc l'ARMEMENT de la zone, pas sa presence a l'ecran.
    private var authorGateTraits: AccessibilityTraits {
        authorGateTap == nil ? [] : .isButton
    }

    /// Meme regle pour l'indice. La cle est celle que la rangee plate a
    /// DEPLACEE du nom vers l'avatar: elle vit desormais aux
    /// deux endroits ou la ZONE 1 existe, et n'est donc morte nulle part.
    private var authorGateHint: String {
        guard authorGateTap != nil else { return "" }
        return String(localized: "bubble.reply.author_hint", defaultValue: "Affiche le profil de l'auteur cité", bundle: .main)
    }

    /// Bouton play pose sur la miniature d'une piste temporelle citee — c'est
    /// l'affordance « toucher pour jouer en plein ecran ». Decoratif pour
    /// VoiceOver : la miniature qui le porte se nomme deja.
    @ViewBuilder
    private var playBadge: some View {
        if mediaGateTap != nil, attachmentKind?.hasTimebasedTrack == true {
            Image(systemName: "play.circle.fill")
                .font(MeeshyFont.relative(MeeshyIconSize.md, weight: .bold))
                .foregroundStyle(.white)
                .shadow(radius: 2)
                .accessibilityHidden(true)
        }
    }

    /// ZONE 2 — la FACE du média cité, quelle qu'elle soit : vignette,
    /// poster d'une vidéo sans vignette (#8230), aperçu d'un vocal (#8230).
    /// UN seul geste pour les trois — une capacité, un site. Sans geste armé,
    /// la face reste une image et le tap continue jusqu'à la zone 3.
    @ViewBuilder
    private var quotedThumbnail: some View {
        if let face = mediaFace {
            if let mediaGateTap {
                mediaFaceSurface(face)
                    .contentShape(Rectangle())
                    .onTapGesture(perform: mediaGateTap)
                    .accessibilityLabel(QuotedZoneAccessibility.mediaActionLabel(for: reply))
                    .accessibilityAddTraits(.isButton)
                    .accessibilityAction { mediaGateTap() }
            } else {
                mediaFaceSurface(face)
            }
        }
    }

    @ViewBuilder
    private func mediaFaceSurface(_ face: QuotedReplyPresentation.MediaFace) -> some View {
        switch face {
        case .thumbnail:
            thumbnailSurface
        case .videoPoster:
            videoPosterSurface
        case .audio:
            QuotedAudioPreview(seed: reply.messageId, tint: quotePreviewColor, showsPlayGlyph: mediaGateTap != nil,
                               playbackMessageId: reply.messageId, audioKind: reply.quotedAudioKind)
        }
    }

    /// Cote et rayon d'une miniature citée — image, vidéo, ou poster.
    private var mediaSize: CGSize {
        QuotedReplyPresentation.mediaThumbnailSize(for: reply)
            ?? CGSize(width: Self.thumbnailSize, height: Self.thumbnailSize)
    }

    private var mediaRadius: CGFloat {
        mediaSize.width > Self.thumbnailSize ? MeeshyRadius.lg : 6
    }

    /// L'aplat d'attente d'une miniature citée — vignette ou poster —, à la
    /// couleur de l'auteur cité. Une seule résolution pour les deux faces.
    private var mediaPlaceholder: Color {
        Color(hex: reply.authorColor).opacity(MeeshyOpacity.medium)
    }

    @ViewBuilder
    private var thumbnailSurface: some View {
        if let thumbUrl = thumbnailUrlString {
            CachedAsyncImage(
                url: thumbUrl,
                targetSize: mediaSize,
                // Le flou instantané plutôt qu'un carré de couleur unie le
                // temps du réseau. `nil` pour un média protégé — un flou EST
                // une image (règle partagée, site unique).
                thumbHash: QuotedReplyPresentation.thumbHash(for: reply)
            ) {
                mediaPlaceholder
            }
            .aspectRatio(contentMode: .fill)
            .frame(width: mediaSize.width, height: mediaSize.height)
            .clipShape(RoundedRectangle(cornerRadius: mediaRadius))
            .overlay { playBadge }
        }
    }

    /// Une vidéo citée SANS vignette serveur : son poster s'extrait de la
    /// première frame du fichier cité, comme celui de la bulle vidéo. La pièce
    /// reconstruite n'existe jamais pour un média protégé.
    @ViewBuilder
    private var videoPosterSurface: some View {
        if let attachment = reply.quotedAttachment {
            QuotedVideoPoster(
                attachment: attachment,
                size: mediaSize,
                cornerRadius: mediaRadius,
                placeholder: mediaPlaceholder
            )
            .overlay { playBadge }
        }
    }

    /// **Le nom, son deux-points, puis le texte — UN seul paragraphe** (#5103).
    ///
    /// > « Il faut mettre le début du message juste après les `:` de l'auteur
    /// > et poursuivre sur 2 autres lignes si nécessaire avant de couper par
    /// > mot » — directive porteur du 2026-09-04.
    ///
    /// Rend un `Text`, pas une `View`, et c'est ce qui rend la promesse
    /// tenable : deux `Text` concaténés COULENT dans le même paragraphe, là où
    /// deux vues voisines occupent deux blocs. `MessageTextRenderer.render`
    /// rendant déjà un `Text`, mentions et hashtags gardent leur teinte au
    /// passage — le flot ne coûte pas le rendu riche.
    ///
    /// **La coupure est faite AVANT le rendu, pas par `lineLimit`.** Celui-ci
    /// reste posé par l'appelant comme borne de hauteur, mais il coupe au
    /// caractère qui déborde ; c'est `wordTruncated` qui tient la promesse de
    /// couper entre deux mots.
    private func quotedFlow(previewColor: Color, nameColor: Color) -> Text {
        // Aperçu VIDE + pièce jointe → le libellé court du genre (« Photo »,
        // « Vidéo »), jamais le « Media » en dur d'avant le câblage d'AttachmentKind.
        let fallback = attachmentKind?.shortLabel
            ?? String(localized: "bubble.reply.media", defaultValue: "Médias", bundle: .main)
        let shown = QuotedReplyPresentation.displayedPreviewText(for: reply)
        let brut = shown.isEmpty && quotedContentCard == nil ? fallback : shown
        let coupe = QuotedReplyPresentation.wordTruncated(
            brut,
            maxCharacters: QuotedReplyPresentation.previewCharacterBudget(
                for: skin, dynamicTypeSize: dynamicTypeSize))

        return Text(quotedTitle)
            .font(.caption.weight(.bold))
            .foregroundColor(nameColor)
            + Text(" ")
            + MessageTextRenderer.render(
                coupe,
                fontSize: 12, color: previewColor,
                mentionColor: mentionTint, hashtagColor: hashtagTint, accentColor: previewColor,
                mentionDisplayNames: mentionDisplayNames.isEmpty ? nil : mentionDisplayNames,
                linksAreInert: reply.authorIsAnonymous == true
            )
    }

    /// Glyphe de la ligne d'apercu. ZONE 2 quand il est la SEULE affordance du
    /// media ; simple ornement sinon, efface de VoiceOver puisque le libelle
    /// court voisin (« Photo », « Video », …) dit deja le genre.
    ///
    /// Une piste temporelle (audio, video) montre `play.circle.fill` — une
    /// ACTION. Le `waveform` historique nommait un TYPE : il ne disait pas que
    /// l'audio cite pouvait s'ecouter. `AttachmentKind.sfSymbolName` reste
    /// intouche pour toutes les autres surfaces, qui decrivent bien un type.
    @ViewBuilder
    private func previewGlyph(previewColor: Color) -> some View {
        if let kind = attachmentKind {
            if let mediaGateTap, glyphOpensTheMedia {
                Image(systemName: kind.hasTimebasedTrack ? "play.circle.fill" : kind.sfSymbolName)
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(previewColor)
                    .contentShape(Rectangle())
                    .onTapGesture(perform: mediaGateTap)
                    .accessibilityLabel(QuotedZoneAccessibility.mediaActionLabel(for: reply))
            } else {
                Image(systemName: kind.sfSymbolName)
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(previewColor)
                    .accessibilityHidden(true)
            }
        }
    }

    /// #9574 — la citation d'un contenu qui disparaît se rend dans la couche
    /// sécurisée, même dans un message ordinaire.
    var body: some View {
        quotedBody.captureShield(reply.quotedCapture(quotedMessage: nil).shieldsCapture(surfaceAnnounces: announcesCapture))
    }

    @ViewBuilder
    private var quotedBody: some View {
        let accentBarColor = Color(hex: reply.isMe ? accentHex : reply.authorColor)
        let nameColor: Color = parentIsMe
            ? bubbleSkin.ink(MeeshyOpacity.intense)
            : Color(hex: reply.isMe ? accentHex : reply.authorColor)
        let previewColor = quotePreviewColor
        let bgColor: Color = parentIsMe
            ? bubbleSkin.ink(MeeshyOpacity.light)
            : MeeshyColors.surfaceFill(isDark: isDark)

        let contentBody = HStack(spacing: 0) {
            // Left accent bar
            RoundedRectangle(cornerRadius: 2)
                .fill(parentIsMe ? bubbleSkin.ink(MeeshyOpacity.heavy) : accentBarColor)
                .frame(width: 4)

            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    // **Le texte part du deux-points de l'auteur** (#5103). Le nom occupait sa
                    // propre rangée et le texte commençait à la suivante :
                    // une citation de trois mots coûtait deux lignes, dont
                    // une ne portait qu'un nom.
                    //
                    // `MessageTextRenderer.render` rend un `Text` — c'est ce
                    // qui permet de CONCATÉNER, donc de faire couler le texte
                    // dans le même paragraphe que le nom plutôt que de le
                    // poser dans une vue voisine. Mentions et hashtags gardent
                    // leur teinte au passage.
                    HStack(alignment: .top, spacing: 6) {
                        // ZONE 1. Le NOM qui la suit est INERTE : sous la LOI
                        // DES ZONES il retombe en zone 3 (retour au message
                        // cite), et il n'a jamais porte de geste ici.
                        authorGate

                        if reply.moodEmoji != nil || reply.isStoryReply {
                            Text(quotedTitle)
                                .font(.caption.weight(.bold))
                                .foregroundStyle(nameColor)
                                .lineLimit(QuotedReplyPresentation.titleLineLimit)
                        } else {
                            quotedFlow(previewColor: previewColor, nameColor: nameColor)
                                .lineLimit(QuotedReplyPresentation.previewLineLimit(for: skin))
                                .tint(previewColor)
                        }

                        moodDateLabel(previewColor: previewColor)

                        Spacer(minLength: 0)
                    }

                    if reply.moodEmoji != nil {
                        BubbleMoodReplyPreview(reply: reply, previewColor: previewColor)
                    } else if reply.isStoryReply {
                        BubbleStoryReplyPreview(reply: reply, previewColor: previewColor)
                    } else {
                        // ZONE 2 — **la miniature se pose SOUS l'auteur**
                        // (#5103). Elle vivait à GAUCHE du bloc, au titre de
                        // l'invariance de géographie entre les trois peaux
                        // (#4946) ; la directive déplace cette géographie, elle
                        // ne l'abandonne pas — les trois peaux la suivent.
                        quotedFaces

                        HStack(spacing: MeeshySpacing.xs) {
                            // Le glyphe reste la SEULE affordance du média quand
                            // aucune miniature ne voyage : le retirer ici
                            // fermerait la zone 2 pour un audio ou un document.
                            if mediaFace == nil {
                                previewGlyph(previewColor: previewColor)
                            }

                            quotedDetailsLine(previewColor: previewColor)
                        }
                    }
                }

                Spacer(minLength: 0)
            }
            .padding(.leading, MeeshySpacing.sm)
            .padding(.trailing, MeeshySpacing.smPlus)
        }
        .padding(.vertical, MeeshySpacing.sm)
        // La barre d'accent (RoundedRectangle) est infiniment flexible en
        // hauteur : sans fixedSize, un hôte qui sur-propose de la hauteur
        // (VStack du conteneur média+citation quand la vidéo letterboxe)
        // fait gonfler la citation qui absorbe tout l'excédent. On la fige
        // à sa hauteur idéale (titre + le budget de lignes de la peau, plus
        // la ligne de détails d'un média cité).
        .fixedSize(horizontal: false, vertical: true)
        .contentShape(Rectangle())

        switch style {
        case .card:
            contentBody
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.smPlus, style: .continuous)
                        .fill(bgColor)
                )
                .padding(.horizontal, MeeshySpacing.xsPlus)
                .padding(.top, MeeshySpacing.xsPlus)
        case .inline:
            contentBody
        }
    }

    // MARK: - Attachment kind resolution

    /// Decodes `ReplyReference.attachmentType` to the canonical
    /// `AttachmentKind` (single source of truth — see
    /// `AttachmentKind.swift`).
    ///
    /// Two-step fallback for forward-compat with any cached payload that
    /// still carries the raw MIME (`"image/jpeg"`) instead of the short
    /// kind rawValue (`"image"`):
    ///   1. try `AttachmentKind(rawValue:)` — new payloads
    ///   2. fall back to `AttachmentKind(mimeType:)` — legacy / cached
    ///
    /// Returns `nil` only when the input is `nil`. Unknown values still
    /// resolve to `.other` (paperclip + "Fichier") so the UI never shows
    /// an unlabeled glyph.
    ///
    /// `nonisolated` : la règle partagée `QuotedReplyPresentation` — pure et
    /// détachable — la consulte pour savoir si un média cité a des pixels à
    /// annoncer. Sans ce marqueur, elle hériterait de l'isolation MainActor
    /// par défaut de la cible (SE-0466, `project.yml`) et le seul décodeur des
    /// deux formes d'`attachmentType` serait hors de portée de la règle.
    nonisolated static func resolveAttachmentKind(_ type: String?) -> AttachmentKind? {
        AttachmentKind(quotedType: type)
    }
}

// MARK: - Mood reply preview

/// Citation d'une réponse à un mood/statut : emoji + contenu entier + date.
/// Le contenu du mood vit dans `reply.previewText`, l'emoji dans
/// `reply.moodEmoji`, la date dans `reply.storyPublishedAt`.
struct BubbleMoodReplyPreview: View, Equatable {
    let reply: ReplyReference
    let previewColor: Color

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.previewColor == rhs.previewColor &&
        lhs.reply.moodEmoji == rhs.reply.moodEmoji &&
        lhs.reply.previewText == rhs.reply.previewText &&
        lhs.reply.storyPublishedAt == rhs.reply.storyPublishedAt
    }

    var body: some View {
        // La date est rendue par la ligne de titre de `BubbleQuotedReply` : ici
        // elle consommait la largeur du contenu, qui se coupait à mi-phrase.
        HStack(alignment: .top, spacing: MeeshySpacing.xs) {
            if let emoji = reply.moodEmoji {
                Text(emoji)
                    .font(.footnote)
            }

            if !reply.previewText.isEmpty {
                Text(reply.previewText)
                    .font(.caption)
                    .foregroundStyle(previewColor)
                    .lineLimit(QuotedReplyPresentation.previewLineLimit(for: .bubble))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

// MARK: - Story reply preview

/// Was: ThemedMessageBubble.storyReplyPreview(_:previewColor:) (lines 1034-1086).
///
/// `previewColor` est derive du contexte parent (white.opacity(0.65) si
/// `parentIsMe`, sinon `theme.textMuted`) — il n'est pas reductible a un
/// hex de la couleur de contact, donc on garde `Color` directement.
/// SwiftUI.Color est Hashable depuis iOS 13+ (synthese Equatable OK).
struct BubbleStoryReplyPreview: View, Equatable {
    let reply: ReplyReference
    let previewColor: Color

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.previewColor == rhs.previewColor &&
        Self.previewSlice(lhs.reply) == Self.previewSlice(rhs.reply)
    }

    private static func previewSlice(_ reply: ReplyReference) -> PreviewSlice {
        PreviewSlice(
            isUnavailable: reply.isUnavailableStory,
            storyPublishedAt: reply.storyPublishedAt,
            storyReactionCount: reply.storyReactionCount,
            storyCommentCount: reply.storyCommentCount,
            storyShareCount: reply.storyShareCount
        )
    }

    fileprivate struct PreviewSlice: Equatable {
        let isUnavailable: Bool
        let storyPublishedAt: Date?
        let storyReactionCount: Int?
        let storyCommentCount: Int?
        let storyShareCount: Int?
    }

    @ViewBuilder
    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Image(systemName: "camera.fill")
                .font(.caption2.weight(.medium))
                .foregroundStyle(previewColor)
                // Decorative glyph — the adjacent "Story" label conveys the
                // reply kind, so hide the symbol from VoiceOver.
                .accessibilityHidden(true)
            Text(QuotedStoryLabel.text(for: reply))
                .font(.caption.weight(.medium))
                .foregroundStyle(previewColor)

            if let date = reply.storyPublishedAt {
                Text("\u{2022}")
                    .font(.caption2)
                    .foregroundStyle(previewColor.opacity(0.6))
                Text(date, style: .relative)
                    .font(.caption2)
                    .foregroundStyle(previewColor.opacity(MeeshyOpacity.intense))
            }

            let reactions = reply.storyReactionCount ?? 0
            let comments = reply.storyCommentCount ?? 0
            let shares = reply.storyShareCount ?? 0
            if reactions > 0 || comments > 0 || shares > 0 {
                Text("(")
                    .font(.caption2)
                    .foregroundStyle(previewColor.opacity(0.6))
                if reactions > 0 {
                    storyMetric(icon: "heart.fill", value: reactions)
                }
                if reactions > 0 && (comments > 0 || shares > 0) {
                    storyMetricSeparator
                }
                if comments > 0 {
                    storyMetric(icon: "bubble.right.fill", value: comments)
                }
                if comments > 0 && shares > 0 {
                    storyMetricSeparator
                }
                if shares > 0 {
                    storyMetric(icon: "arrowshape.turn.up.right.fill", value: shares)
                }
                Text(")")
                    .font(.caption2)
                    .foregroundStyle(previewColor.opacity(0.6))
            }
        }
    }

    private func storyMetric(icon: String, value: Int) -> some View {
        HStack(spacing: 2) {
            Image(systemName: icon)
                .font(.caption2)
            Text("\(value)")
                .font(.caption2.weight(.medium))
        }
        .foregroundColor(previewColor.opacity(MeeshyOpacity.intense))
    }

    private var storyMetricSeparator: some View {
        Text("\u{2022}")
            .font(.caption2)
            .foregroundStyle(previewColor.opacity(MeeshyOpacity.strong))
    }
}
