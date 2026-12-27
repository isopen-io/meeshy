import SwiftUI
import MeeshySDK
import MeeshyUI

/// En-tête d'identité de la rangée plate — « Pseudo · HH:mm » (contrat
/// §WS-4), affiché UNIQUEMENT en tête de groupe (`input.isFirstInGroup`).
/// Pastille `22` (`FocalMetrics.Avatar.size`), nom `13` heavy
/// (`FocalMetrics.Name`), heure `12`/`600` (`FocalMetrics.Time`).
///
/// « "Toi" en indigo » (critère §7) : `isMe` ⇒ nom = clé `focal.row.you`,
/// tint `MeeshyColors.indigo500`.
///
/// ** — cet en-tête ne date plus rien.** L'heure, les
/// coches et le libellé « modifié » vivaient ICI pour les têtes de groupe et
/// dans `FocalMetaRow` pour les rangées de suite : la même information
/// changeait de bord selon la place du message dans son groupe, et se
/// dédoublait sur la carte d'un message magnifié. Une seule règle désormais :
/// la ligne BASSE date le message, quelle que soit la rangée.
///
/// Vue PURE : primitifs uniquement, aucun `@State`.
///
/// **`agentStyle` (WS-10, F-089)** : anneau pointillé + étincelle ✦ quand
/// `.showsDashedRing`/`.showsSpark` (contrat §3.8/§WS-10). Défaut `.human`
/// — TOUS les sites d'appel existants (avant ce chantier) obtiennent un
/// rendu bit-à-bit identique sans rien changer. `AgentAuthoredStyle.resolve`
/// (jamais recalculé ici — cette vue reste une feuille PURE) gate déjà sur
/// `isAgentGrammarEnabled` ; `.human` est le SEUL descripteur possible tant
/// que ce drapeau reste OFF (défaut de ce chantier, C3).
struct FocalIdentityHeader: View, Equatable {
    let isMe: Bool
    let senderDisplayName: String
    let senderUsername: String?
    let senderAvatarURL: String?
    let senderThumbHash: String?
    let senderColorHex: String
    let senderPresence: PresenceState
    /// L'auteur a l'écran de CETTE conversation ouvert (#8892).
    var senderIsHere: ConversationHere = .absent
    let senderStoryRing: StoryRingState
    let senderMoodEmoji: String?
    /// L'auteur n'a PAS de compte (`Participant.type == "anonymous"`).
    ///
    /// Décidé par le type, jamais par le pseudo : `ano_` est un préfixe
    /// lisible, pas un espace réservé, et un compte peut le porter.
    var senderIsAnonymous: Bool = false
    /// Le contour d'avatar équipé de l'auteur (#10713) : la RÉFÉRENCE servie, que l'avatar
    /// résout et pose dans son empreinte (#10946).
    var senderRing: ServedProfileDecorItem? = nil
    /// La personne dont la pastille de cercle se peint sur l'avatar (#24679),
    /// résolue par `Focal/Core/` (`FocalRowInput.senderCircleUserId`) ; `nil` : aucune.
    var circleUserId: String? = nil
    /// L'auteur, déjà résolu par `Focal/Core/`. La rangée le transmet au
    /// présentateur sans jamais le composer — voir la garde §5.1.
    var profileUser: ProfileSheetUser
    let isDark: Bool
    var agentStyle: AgentAuthoredStyle.Descriptor = .human
    var onOpenProfile: ((ProfileSheetUser) -> Void)? = nil
    /// Toucher la pastille d'humeur de l'auteur (#10528) — l'hôte ouvre la
    /// bulle d'humeur à l'ancre remise. Sans lui, la pastille est un dessin
    /// et le toucher revient à l'avatar.
    var onMoodTap: ((CGPoint) -> Void)? = nil
    /// Ouvre les stories de l'auteur. Remis seulement quand il en a : toucher son
    /// avatar ouvre alors sa story non vue, et son appui long l'offre (#24679).
    var onViewStory: (() -> Void)? = nil

    // MARK: - Gabarit

    /// Diamètre de la pastille. Défaut : la cote de rangée. La bulle
    /// magnifiée passe la sienne, plus grande.
    var avatarDiameter: CGFloat = FocalMetrics.Avatar.size
    /// Corps du nom. Même raison que `avatarDiameter`.
    var nameSize: CGFloat = FocalMetrics.Name.size
    /// L'en-tête occupe toute sa ligne (`Spacer` + hauteur réservée). La chip
    /// du focus, elle, doit épouser son contenu — une capsule qui s'étirerait
    /// jusqu'au bord traverserait la carte.
    var fillsWidth: Bool = true
    /// Destination du toucher, quand elle diffère de la fiche de l'auteur.
    ///
    /// La bulle magnifiée passe la sienne : les CONDITIONS de l'auteur dans
    /// cette conversation (droits, lien d'entrée, coordonnées consenties),
    /// jamais une page de profil — laquelle n'offre, depuis une conversation,
    /// aucune action. Sans `onTap`, le comportement historique tient.
    var onTap: (() -> Void)? = nil
    /// La baguette en face de l'auteur (#24725) : les entrées que le menu du
    /// message offre, déjà filtrées (`FocalAuthorWand.entries`). Vide, aucune
    /// baguette — la chip du message magnifié n'en passe pas.
    var wandActions: [MessageEditMenuAction] = []
    /// Le bloc que coiffe l'en-tête (#24913) : Répondre et Transférer visent son
    /// en-tête au toucher, un de ses messages ou tout le bloc à l'appui long.
    var authorBlock: FocalAuthorBlockOffer? = nil
    /// L'accent de la conversation, qui teinte la baguette.
    var wandAccentColor: String = ""
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Aux tailles d'accessibilité la ligne est au NOM (#26572) : la baguette, invisible au repos, y réservait
    /// sa largeur et le coupait. Ses entrées restent dans le menu du message.
    private var showsWand: Bool { !wandActions.isEmpty && !typeSize.isAccessibilitySize }

    static func == (lhs: FocalIdentityHeader, rhs: FocalIdentityHeader) -> Bool {
        lhs.isMe == rhs.isMe
            && lhs.senderDisplayName == rhs.senderDisplayName
            && lhs.senderUsername == rhs.senderUsername
            && lhs.senderAvatarURL == rhs.senderAvatarURL
            && lhs.senderThumbHash == rhs.senderThumbHash
            && lhs.senderColorHex == rhs.senderColorHex
            && lhs.senderPresence == rhs.senderPresence
            && lhs.senderIsHere == rhs.senderIsHere
            && lhs.senderStoryRing == rhs.senderStoryRing
            && lhs.senderMoodEmoji == rhs.senderMoodEmoji
            && lhs.senderIsAnonymous == rhs.senderIsAnonymous
            && lhs.senderRing == rhs.senderRing
            && lhs.circleUserId == rhs.circleUserId
            && (lhs.onViewStory == nil) == (rhs.onViewStory == nil)
            && lhs.isDark == rhs.isDark
            && lhs.agentStyle == rhs.agentStyle
            && lhs.avatarDiameter == rhs.avatarDiameter
            && lhs.nameSize == rhs.nameSize
            && lhs.fillsWidth == rhs.fillsWidth
            && lhs.wandActions.map(\.id) == rhs.wandActions.map(\.id)
            && lhs.authorBlock?.headId == rhs.authorBlock?.headId
            && lhs.authorBlock?.size == rhs.authorBlock?.size
            && lhs.wandAccentColor == rhs.wandAccentColor
    }

    /// Nom affiché — clé `focal.row.you` pour « Toi » (contrat §7),
    /// `senderDisplayName` sinon.
    private var displayName: String {
        isMe
            ? String(localized: "focal.row.you", defaultValue: "Toi", bundle: .main)
            : senderDisplayName
    }

    private var nameColor: Color {
        isMe ? MeeshyColors.indigo500 : (isDark ? .white.opacity(0.92) : .black.opacity(0.88))
    }

    /// La baguette vit HORS du bouton de profil : un menu dans le libellé d'un
    /// bouton n'ouvrirait jamais, le bouton avalant le toucher. Le profil
    /// s'ouvre donc sur l'avatar et le nom, plus sur le blanc qui les suit.
    /// Elle ne paraît qu'au défilement (`FocalAuthorWandMenu`).
    var body: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            authorAvatar
            profileButton
            if showsWand {
                FocalAuthorWandMenu(actions: wandActions, block: authorBlock,
                                    accentColor: wandAccentColor.isEmpty ? senderColorHex : wandAccentColor,
                                    isDark: isDark, nameSize: nameSize)
            }
            if fillsWidth {
                Spacer(minLength: 0)
            }
        }
        // Hauteur FIXE au gabarit `Focus.avatarSize` (34) : la hauteur de
        // rangée ne dépend d'aucun état, la liste ne se réorganise jamais —
        // même invariant que le retrait constant `Focus.textIndent` (34 + 7)
        // de `FocalRow`, qui réserve la même largeur de pastille.
        .frame(minHeight: fillsWidth ? FocalMetrics.Focus.avatarSize : nil)
    }

    private var profileButton: some View {
        Button {
            // L'auteur arrive DÉJÀ résolu depuis `Focal/Core/` : cette rangée
            // ne compose pas d'identité, elle la transmet. `Row/` n'a pas le
            // droit de lire un signal d'identité brut (§5.1, garde
            // `FocalNoBubbleSourceGuardTests`), et le présentateur a besoin du
            // `participantId` pour ouvrir la fiche d'un visiteur sans compte
            // plutôt qu'une page de profil vide.
            openIdentity()
        } label: {
            identityLabel
        }
        .buttonStyle(.plain)
        .contentShape(Rectangle())
    }

    private func openIdentity() {
        if let onTap { onTap() } else { onOpenProfile?(profileUser) }
    }

    private var identityTap: (() -> Void)? {
        guard onTap != nil || onOpenProfile != nil else { return nil }
        return { openIdentity() }
    }

    private var storyAction: (() -> Void)? { senderStoryRing == .none ? nil : onViewStory }

    private var profileAction: (() -> Void)? {
        guard let onOpenProfile else { return nil }
        let user = profileUser
        return { onOpenProfile(user) }
    }

    /// Le compte de l'auteur : l'avatar en compose le menu de la personne (#24911) — stories, photo, profil, écrire.
    private var personId: String? { senderIsAnonymous ? nil : profileUser.userId }

    /// L'avatar vit HORS du bouton de profil : son appui long ouvre le menu de la
    /// personne et RÉCLAME la pression, que le menu du message ne prend donc pas.
    /// Le toucher garde sa destination — la story non vue d'abord, sinon l'identité.
    private var authorAvatar: some View {
        MeeshyAvatar(
            name: senderDisplayName,
            context: .custom(avatarSize),
            accentColor: senderColorHex,
            avatarURL: senderAvatarURL,
            thumbHash: senderThumbHash,
            storyState: senderStoryRing,
            moodEmoji: senderMoodEmoji,
            presenceState: senderPresence,
            isHere: senderIsHere,
            ring: senderRing,
            circleUserId: circleUserId,
            personId: personId,
            enablePulse: false,
            isDark: isDark,
            onTap: identityTap,
            onViewProfile: profileAction,
            onViewStory: storyAction,
            onMoodTap: onMoodTap
        )
        .agentAuthoredAvatarRing(agentStyle, diameter: avatarSize)
        .modifier(MessageAvatarPressClaim(hasMenu: PersonAvatarMenu.claimsLongPress(
            personId: personId, hasProfile: profileAction != nil, hasStory: storyAction != nil)))
    }

    private var identityLabel: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            // Le fantôme précède le nom : il qualifie l'identité, il ne la
            // décore pas. Sans lui, un visiteur entré par lien public est
            // indiscernable d'un membre inscrit — la distinction la plus
            // utile dans une conversation ouverte à tout venant.
            if senderIsAnonymous {
                Image(systemName: "theatermasks.fill")
                    .font(MeeshyFont.relative(nameSize * 0.8, weight: .semibold))
                    .foregroundStyle(Color.purple)
                    .accessibilityLabel(String(
                        localized: "focal.row.anonymousSender",
                        defaultValue: "Sans compte",
                        bundle: .main
                    ))
                    .accessibilityIdentifier("focal-identity-anonymous-glyph")
            }

            Text(displayName)
                .font(MeeshyFont.relative(nameSize, weight: FocalMetrics.Name.weight))
                .foregroundStyle(nameColor)
                .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
                .multilineTextAlignment(.leading)

            if agentStyle.showsSpark {
                AgentSparkGlyph()
            }
        }
    }

    private var avatarSize: CGFloat { avatarDiameter }
}
