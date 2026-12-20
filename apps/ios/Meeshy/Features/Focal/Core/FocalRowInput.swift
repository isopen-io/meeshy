import Foundation
import CoreGraphics
import MeeshySDK
import MeeshyUI

/// Valeur figée décrivant tout ce dont `FocalRow` a besoin (contrat Focal
/// §3.6). Construite par WS-6 dans `messageRegistration` à partir des `let`
/// déjà snapés — aucun calcul nouveau. `Equatable` : c'est le gate de
/// re-render (`EquatableFocalRow(row:).equatable()`, WS-4).
///
/// **RE-PREUVE (§0 avant écriture)** : ce fichier N'EXISTAIT PAS. L'esquisse
/// d'arborescence du contrat §1.1 le place sous `Focal/Core/` (propriété
/// WS-0), mais le Core gelé S1 livré (M-042/043/044) ne porte QUE
/// `ReadingModeOrchestrator`/`FocalFocusCurve`/`ScrollTimePillLaw` — WS-0 ne
/// l'a jamais livré (même constat que `FocalMetrics`, tâche 0). `Focal/Core/`
/// n'est pas gelé dans son ensemble : ce fichier est un AJOUT, jamais une
/// édition d'un fichier gelé. Créé ici (WS-4/F-083, qui en est le premier
/// et seul consommateur) plutôt que sous `Focal/Row/` pour rester fidèle au
/// domicile canonique du contrat — un futur WS-0 qui livrerait ce fichier
/// devrait le trouver là où il l'attend.
///
/// **Aucun type rival créé** — patron F-080 (`ConversationReadingMode`
/// typealias sur `ReadingModeOrchestrator.ConversationReadingMode`) :
/// `Density` reste un enum NOUVEAU, nested (2 cas `focal`/`script`), qui ne
/// duplique PAS `ReadingModeOrchestrator.ConversationReadingMode` (5 cas,
/// portée plus large — Résumé/Rivière/bulles n'ont pas de rangée plate à
/// densité). Ce n'est pas un rival : c'est une projection stricte, scoped à
/// `FocalRowInput`, exactement comme le contrat la nomme (§3.6).
///
/// **Corrections de types vs le texte littéral du contrat (RE-PREUVE)** :
/// - `allAudioItems: [AudioItem]` → `[ConversationViewModel.AudioItem]`.
///   `AudioMediaView`/`AudioStackView` (réutilisés par WS-3,
///   `Focal/Row/FocalAudioBlock.swift`) typent LEUR PROPRE paramètre
///   `allAudioItems` en `[ConversationViewModel.AudioItem]`
///   (`ConversationMediaViews.swift:541`, `AudioStackView.swift:47`) — le
///   type nested de la god view, PAS le `struct AudioItem` top-level de
///   `ConversationStateStore.swift` (qui existe aussi, homonyme, mais n'est
///   consommé par aucun composant réutilisé ici). Utiliser le mauvais des
///   deux romprait la compilation au premier appel de WS-3.
/// - `onOpenProfile: ((ProfileUser) -> Void)?` → `((ProfileSheetUser) -> Void)?`.
///   `ProfileUser` N'EXISTE NULLE PART dans le dépôt (`rg` vide,
///   `packages/MeeshySDK` + `apps/ios`). Le type réel utilisé par
///   `ThemedMessageBubble.onOpenProfile` (`:138`) est
///   `ProfileSheetUser` (`MeeshySDK/Sources/MeeshyUI/Profile/ProfileSheetUser.swift`,
///   `public`).
///
/// **NON Sendable** (contrat §3.6) : embarque `BubbleContent`, qui embarque
/// des modèles applicatifs `@MainActor`-implicites (cible `Meeshy`,
/// `SWIFT_DEFAULT_ACTOR_ISOLATION: MainActor`).
///
/// **F-083ter — exception NARROW et documentée au gel** : `effects:
/// MessageEffects` est AJOUTÉ (pas remodelé — un seul champ, en toute fin de
/// liste, valeur par défaut `.none`) pour porter F15 (« les effets
/// s'appliquent au bloc contenu »), qui n'a AUCUNE autre source possible
/// (`BubbleContent` ne porte pas `effects`, et `FocalRowInput` reste
/// « primitifs uniquement »). Le paramètre par défaut préserve le site de
/// montage existant (`MessageListViewController.swift:1159`, propriété
/// WS-6, hors périmètre de cette tâche — NON MODIFIÉ, continue de compiler
/// sans passer `effects`) : tant que WS-6 ne le fournit pas explicitement,
/// la rangée reçoit `.none` et ne rend aucun effet — comportement identique
/// à avant cette extension. Flagué pour confirmation orchestrateur : ajouter
/// UN champ pour honorer une consigne explicite de CE lot n'est pas un
/// remodelage de la forme figée.
struct FocalRowInput: Equatable {
    /// Les deux densités de la rangée plate (contrat Focal §3.1 :
    /// `ConversationReadingMode.usesFlatRow`). `.summary`/`.river`/`.bubbles`
    /// n'ont pas de rangée plate — jamais représentés ici.
    enum Density: String, Equatable {
        case focal
        case script
    }

    let localId: String
    let serverId: String?
    /// Réutilisé VERBATIM (contrat §3.6) — aucune seconde résolution de
    /// langue : `content.translation` porte déjà `preferredContent`/
    /// `activeLangCode` résolus en amont par `BubbleContentBuilder`.
    let content: BubbleContent
    let density: Density

    // MARK: - Identité de tête de groupe

    let isFirstInGroup: Bool
    /// La rangée ferme-t-elle un groupe ? En Script/Focal, c'est elle qui
    /// porte le drapeau-toggle de langue (`FocalRow.flagAndReactionsRow`) —
    /// pas chaque message du groupe (#3919, miroir de `isLastReceivedMessage`/mode Bulles où c'est déjà le DERNIER
    /// message qui porte l'identité).
    let isLastInGroup: Bool
    /// La rangée porte-t-elle les drapeaux de SON groupe ? Le DERNIER membre traduisible (#24663), pas le
    /// dernier tout court : un groupe qui finit par un sticker ou un emoji garde ses drapeaux. Le fil, qui
    /// connaît les voisins, le pose depuis `MessageGroupFlagCarrier` ; l'aperçu, depuis sa fin de groupe.
    var carriesGroupLanguageFlags = true
    /// Les messages du bloc que cette rangée coiffe, elle comprise (#24913) : au-delà d'un, Répondre et
    /// Transférer de la ligne de l'auteur ouvrent un menu à l'appui long. Comparé : un message qui rejoint
    /// le bloc redessine son en-tête.
    var authorBlockSize = 1
    let senderId: String
    let senderDisplayName: String
    let senderUsername: String?
    /// Le COMPTE de l'auteur (`MeeshyMessage.senderUserId`) : `senderId` est sa
    /// ligne de participation, et la fiche d'un membre se demande par son compte.
    /// Sans lui, la fiche partait sur le pseudo, ou sur le NOM affiché quand le
    /// pseudo manque — le serveur rendait 404 et un nouveau membre se lisait
    /// « Personne ici » (#24665).
    var senderUserId: String? = nil
    let senderAvatarURL: String?
    let senderThumbHash: String?
    let senderColorHex: String
    let senderPresence: PresenceState
    /// L'auteur a l'écran de CETTE conversation ouvert (#8892).
    let senderIsHere: ConversationHere
    let senderStoryRing: StoryRingState
    let senderMoodEmoji: String?
    /// L'auteur n'a PAS de compte (`MeeshyMessage.senderIsAnonymous`, dérivé de
    /// `Participant.type`). Porté en primitif jusqu'à la feuille pour que la
    /// rangée reste Equatable et ne se réévalue que sur changement réel.
    let senderIsAnonymous: Bool
    /// Le contour d'avatar équipé de l'auteur (#10713) : la RÉFÉRENCE servie, que l'avatar
    /// résout lui-même (#10946) ; `nil` sans contour.
    let senderRing: ServedProfileDecorItem?

    /// L'auteur, prêt à être présenté — construit ICI, dans `Focal/Core/`.
    ///
    /// La rangée reçoit un objet déjà résolu plutôt que de composer elle-même
    /// l'identité : `Focal/Core/` est l'un des deux seuls endroits où un signal
    /// d'identité brut se lit (§5.1), et `FocalNoBubbleSourceGuardTests`
    /// vérifie qu'aucun fichier de `Row/` n'en nomme un.
    ///
    /// `userId` reste vide pour un visiteur sans compte — il n'en a aucun, et
    /// c'est `participantId` qui permet d'ouvrir sa fiche.
    var profileSheetUser: ProfileSheetUser {
        ProfileSheetUser(
            userId: senderIsAnonymous ? nil : (senderUserId ?? senderId),
            username: senderUsername ?? senderDisplayName,
            displayName: senderDisplayName,
            avatarURL: senderAvatarURL,
            accentColor: senderColorHex,
            participantId: senderId,
            isAnonymous: senderIsAnonymous
        )
    }

    /// La personne dont l'avatar d'auteur porte la pastille de cercle (#24679) : un
    /// membre d'une conversation à PLUSIEURS, jamais moi, jamais un visiteur sans
    /// compte. Dans une directe, le cercle du pair se lit déjà dans la liste.
    var senderCircleUserId: String? {
        guard !isDirect, !content.isMe else { return nil }
        return profileSheetUser.userId
    }

    /// Le diamètre de l'avatar d'auteur : dans une conversation à plusieurs, il
    /// grandit jusqu'au seuil où la loi des badges PEINT la pastille de cercle,
    /// dans la réserve fixe de l'en-tête — la rangée ne change pas de hauteur.
    func authorAvatarDiameter(_ base: CGFloat) -> CGFloat {
        isDirect ? base : max(base, CGFloat(AvatarAdornments.Law.circleMinAvatar))
    }

    // MARK: - Contexte visuel (primitifs uniquement — règle « leaf views »)

    let accentHex: String
    let isDark: Bool
    let isDirect: Bool
    let isRightToLeft: Bool

    // MARK: - États

    let isOptimistic: Bool
    let isAgentAuthored: Bool
    let showsAgentGrammar: Bool
    let highlightSearchTerm: String?
    let mentionDisplayNames: [String: String]
    let userLanguages: (regional: String?, custom: String?)
    let activeDisplayLangCode: String?
    let secondaryLangCode: String?
    let voiceConsentMissing: Bool

    // MARK: - Enrichissements audio (mêmes dictionnaires que la bulle)

    let transcription: String?
    let translatedAudios: [MessageTranslatedAudio]
    /// CORRIGÉ vs le texte littéral du contrat — voir doc de tête.
    let allAudioItems: [ConversationViewModel.AudioItem]
    /// #10690 — le message de CETTE rangée quand il porte un vocal : le bloc
    /// audio s'en sert quand la projection `allAudioItems` du ViewModel ne le
    /// connaît pas encore, ou plus (bascule d'identifiant local → serveur à
    /// l'accusé). Sans lui, la rangée d'un vocal qu'on vient d'envoyer restait
    /// VIDE jusqu'à la réouverture de la conversation. `nil` sans vocal.
    var audioHostMessage: Message? = nil
    let conversationName: String

    // MARK: - Effets (F-083ter, F15)

    /// AJOUTÉ (pas dans le contrat §3.6 littéral) — voir doc de tête pour la
    /// justification et la garantie de compatibilité du site de montage.
    let effects: MessageEffects

    // MARK: - Position dans le fil

    /// Le DERNIER message reçu de la conversation : la rangée Script/Focal y
    /// monte le bouton (+) d'ajout rapide de réaction, comme la bulle
    /// (`BubbleReactionsOverlay.isMounted`). Signal de position, fourni par
    /// l'hôte (`lastReceivedMessageId` du VM) —, l'écart « jamais
    /// côté Focal » est comblé.
    let isLastReceivedMessage: Bool
    /// Focal: le message EN FOCUS — celui de la carte teintée.
    /// Il porte ses détails même en continuation de groupe (avatar, présence,
    /// mood, date ET heure d'envoi). Son texte garde le MÊME plafond que les
    /// autres rangées (`LongMessageExcerpt`) : aucune hauteur
    /// ne dépend du focus. Posé par
    /// l'hôte au tick d'élection (une superposition, jamais une hauteur).
    let isFocused: Bool
    /// Le message long DÉPLIÉ dans le fil (#8147) — un seul à la fois, tenu
    /// par l'hôte. Il reçoit le bloc de verre de l'effet Focal.
    let isExpanded: Bool
    /// Date complète du message en focus, PRÉ-CALCULÉE à la configuration
    /// (directive 2026-08-22 : « la date doit être pré-calculée et affichée
    /// instantanément ») — jamais formatée dans un body.
    let focusTimestamp: String?
    /// Date d'envoi — affichée en clair (jour + heure) sur le message en focus.
    let sentAt: Date?
    /// La largeur que la rangée REÇOIT dans le fil (écran moins les marges de
    /// section), posée par l'hôte. Les blocs à largeur FIXE — la grille média —
    /// s'y plient ; `nil` ⇒ leur gabarit nominal.
    let availableWidth: CGFloat?

    init(
        localId: String,
        serverId: String?,
        content: BubbleContent,
        density: Density,
        isFirstInGroup: Bool,
        isLastInGroup: Bool = true,
        senderId: String,
        senderDisplayName: String,
        senderUsername: String?,
        senderAvatarURL: String?,
        senderThumbHash: String?,
        senderColorHex: String,
        senderPresence: PresenceState,
        senderIsHere: ConversationHere = .absent,
        senderStoryRing: StoryRingState,
        senderMoodEmoji: String?,
        senderIsAnonymous: Bool = false,
        senderRing: ServedProfileDecorItem? = nil,
        accentHex: String,
        isDark: Bool,
        isDirect: Bool,
        isRightToLeft: Bool,
        isOptimistic: Bool,
        isAgentAuthored: Bool,
        showsAgentGrammar: Bool,
        highlightSearchTerm: String?,
        mentionDisplayNames: [String: String],
        userLanguages: (regional: String?, custom: String?),
        activeDisplayLangCode: String?,
        secondaryLangCode: String?,
        voiceConsentMissing: Bool,
        transcription: String?,
        translatedAudios: [MessageTranslatedAudio],
        allAudioItems: [ConversationViewModel.AudioItem],
        conversationName: String,
        effects: MessageEffects = .none,
        isLastReceivedMessage: Bool = false,
        isFocused: Bool = false,
        isExpanded: Bool = false,
        sentAt: Date? = nil,
        focusTimestamp: String? = nil,
        availableWidth: CGFloat? = nil
    ) {
        self.localId = localId
        self.serverId = serverId
        self.content = content
        self.density = density
        self.isFirstInGroup = isFirstInGroup
        self.isLastInGroup = isLastInGroup
        self.senderId = senderId
        self.senderDisplayName = senderDisplayName
        self.senderUsername = senderUsername
        self.senderAvatarURL = senderAvatarURL
        self.senderThumbHash = senderThumbHash
        self.senderColorHex = senderColorHex
        self.senderPresence = senderPresence
        self.senderIsHere = senderIsHere
        self.senderStoryRing = senderStoryRing
        self.senderMoodEmoji = senderMoodEmoji
        self.senderIsAnonymous = senderIsAnonymous
        self.senderRing = senderRing
        self.accentHex = accentHex
        self.isDark = isDark
        self.isDirect = isDirect
        self.isRightToLeft = isRightToLeft
        self.isOptimistic = isOptimistic
        self.isAgentAuthored = isAgentAuthored
        self.showsAgentGrammar = showsAgentGrammar
        self.highlightSearchTerm = highlightSearchTerm
        self.mentionDisplayNames = mentionDisplayNames
        self.userLanguages = userLanguages
        self.activeDisplayLangCode = activeDisplayLangCode
        self.secondaryLangCode = secondaryLangCode
        self.voiceConsentMissing = voiceConsentMissing
        self.transcription = transcription
        self.translatedAudios = translatedAudios
        self.allAudioItems = allAudioItems
        self.conversationName = conversationName
        self.effects = effects
        self.isLastReceivedMessage = isLastReceivedMessage
        self.isFocused = isFocused
        self.isExpanded = isExpanded
        self.sentAt = sentAt
        self.focusTimestamp = focusTimestamp
        self.availableWidth = availableWidth
    }

    /// Manuelle (pas synthétisée) : `userLanguages` est un TUPLE — les
    /// tuples ne conforment à aucun protocole nominal, `Equatable` ne peut
    /// donc pas être auto-synthétisé sur un type qui en porte un en
    /// propriété stockée (même raison documentée par le contrat, qui déclare
    /// cette signature explicitement plutôt que de laisser `Equatable`
    /// implicite). `allAudioItems`/`content` comparés par identité/valeur
    /// (`ConversationViewModel.AudioItem` n'est PAS `Equatable` — comparé
    /// par `id` seul, comme tout gate de re-render dans ce dépôt qui touche
    /// des collections issues du ViewModel, ex. `BubbleContent.Attachments`).
    static func == (lhs: FocalRowInput, rhs: FocalRowInput) -> Bool {
        lhs.localId == rhs.localId
            && lhs.serverId == rhs.serverId
            && lhs.content == rhs.content
            && lhs.density == rhs.density
            && lhs.isFirstInGroup == rhs.isFirstInGroup
            && lhs.carriesGroupLanguageFlags == rhs.carriesGroupLanguageFlags
            && lhs.authorBlockSize == rhs.authorBlockSize
            && lhs.audioHostMessage?.id == rhs.audioHostMessage?.id
            && lhs.audioHostMessage?.attachments.map(\.id) == rhs.audioHostMessage?.attachments.map(\.id)
            && lhs.senderId == rhs.senderId
            && lhs.senderDisplayName == rhs.senderDisplayName
            && lhs.senderUsername == rhs.senderUsername
            && lhs.senderUserId == rhs.senderUserId
            && lhs.senderAvatarURL == rhs.senderAvatarURL
            && lhs.senderThumbHash == rhs.senderThumbHash
            && lhs.senderColorHex == rhs.senderColorHex
            && lhs.senderPresence == rhs.senderPresence
            && lhs.senderIsHere == rhs.senderIsHere
            && lhs.senderIsAnonymous == rhs.senderIsAnonymous
            && lhs.senderRing == rhs.senderRing
            && lhs.senderStoryRing == rhs.senderStoryRing
            && lhs.senderMoodEmoji == rhs.senderMoodEmoji
            && lhs.accentHex == rhs.accentHex
            && lhs.isDark == rhs.isDark
            && lhs.isDirect == rhs.isDirect
            && lhs.isRightToLeft == rhs.isRightToLeft
            && lhs.isOptimistic == rhs.isOptimistic
            && lhs.isAgentAuthored == rhs.isAgentAuthored
            && lhs.showsAgentGrammar == rhs.showsAgentGrammar
            && lhs.highlightSearchTerm == rhs.highlightSearchTerm
            && lhs.mentionDisplayNames == rhs.mentionDisplayNames
            && lhs.userLanguages == rhs.userLanguages
            && lhs.activeDisplayLangCode == rhs.activeDisplayLangCode
            && lhs.secondaryLangCode == rhs.secondaryLangCode
            && lhs.voiceConsentMissing == rhs.voiceConsentMissing
            && lhs.transcription == rhs.transcription
            && lhs.translatedAudios == rhs.translatedAudios
            // Sans allocation : `map` construisait DEUX tableaux (toute la
            // file audio de la conversation) à chaque comparaison du portillon
            // `.equatable()` — c'est-à-dire à chaque reconfigure de cellule.
            && lhs.allAudioItems.count == rhs.allAudioItems.count
            && lhs.allAudioItems.lazy.map(\.id).elementsEqual(rhs.allAudioItems.lazy.map(\.id))
            && lhs.conversationName == rhs.conversationName
            && lhs.effects == rhs.effects
            && lhs.isLastReceivedMessage == rhs.isLastReceivedMessage
            && lhs.isFocused == rhs.isFocused
            && lhs.isExpanded == rhs.isExpanded
            && lhs.sentAt == rhs.sentAt
            && lhs.focusTimestamp == rhs.focusTimestamp
            && lhs.availableWidth == rhs.availableWidth
    }
}

// MARK: - L'aperçu d'appui long (#11208)

extension FocalRowInput {

    /// Ce que l'aperçu reçoit du fil, au-delà du message, de ses traductions et
    /// de la traduction servie — ce que la cellule reçoit de `MessageCellInputs`.
    struct PreviewContext {
        var selection: ConversationViewModel.BubbleLanguageSelection? = nil
        var translatedAudios: [MessageTranslatedAudio] = []
        var preferredAudioLangCode: String? = nil
        var transcription: String? = nil
        var userLanguages: (regional: String?, custom: String?) = (nil, nil)
        var mentionDisplayNames: [String: String] = [:]
        var currentUserId: String = ""
        var senderPresence: PresenceState = .offline
        var senderStoryRing: StoryRingState = .none
        var senderMoodEmoji: String? = nil
        var recipientCount: Int = 1
        var isDark: Bool = false
        var isDirect: Bool = false
        var isRightToLeft: Bool = false
        var availableWidth: CGFloat? = nil
        /// La rangée dans sa suite (#11213) : l'aperçu d'une CONVERSATION montre
        /// plusieurs messages et groupe ceux d'un même auteur, comme le fil.
        /// Seul, un message est une tête ET une fin de groupe.
        var isFirstInGroup: Bool = true
        var isLastInGroup: Bool = true
    }

    /// **La rangée que le fil montre pour `message`, prête pour l'aperçu
    /// d'appui long** (#11208, décision #11204). Pure : aucune lecture d'état.
    ///
    /// La rangée est une tête ET une fin de groupe — l'identité (pastille, nom)
    /// et la méta (drapeaux) sont DANS son cadre — et jamais l'élue Focal, dont
    /// le chrome (carte, pastille soulevée) déborde : c'est ce débordement que
    /// la capture de la cellule tranchait. Elle est
    /// immobile : ni envoi en cours, ni bouton d'ajout de réaction, ni effet
    /// d'APPARITION rejoué sous le doigt — les effets PERSISTANTS, eux, restent,
    /// comme la bulle les garde en Bulles.
    ///
    /// Le texte est celui de la cellule : la même `BubbleContent`, avec la
    /// traduction que le fil sert DÉJÀ (`servedTranslation`, l'élue de
    /// `preferredTranslation(for:)`, override manuel compris ; `nil` =
    /// l'original) et le drapeau qu'il a basculé — la source que
    /// `MessageOverlayMenu.previewServedText` lit aussi. La fabrique ne
    /// redescend jamais le Prisme : une seconde descente à côté de celle du fil
    /// serait une jumelle à tenir d'accord.
    static func preview(
        message: Message,
        translations: [MessageTranslation],
        servedTranslation: MessageTranslation?,
        accentHex: String,
        density: Density,
        context: PreviewContext = PreviewContext()
    ) -> FocalRowInput {
        let selection = context.selection
        let content = BubbleContent(
            message: message,
            translations: translations,
            preferredTranslation: servedTranslation,
            translatedAudios: context.translatedAudios,
            userLanguages: context.userLanguages,
            secondaryLangCode: selection?.secondaryLangCode,
            activeDisplayLangCode: selection?.activeDisplayLangCode,
            preferredAudioLangCode: context.preferredAudioLangCode,
            currentUserId: context.currentUserId,
            recipientCount: context.recipientCount
        )
        var row = FocalRowInput(
            localId: message.id,
            serverId: message.id,
            content: content,
            density: density,
            isFirstInGroup: context.isFirstInGroup,
            isLastInGroup: context.isLastInGroup,
            senderId: message.senderId,
            senderDisplayName: message.senderName ?? message.senderUsername ?? "",
            senderUsername: message.senderUsername,
            senderAvatarURL: message.senderAvatarURL,
            senderThumbHash: nil,
            senderColorHex: message.senderColor ?? accentHex,
            senderPresence: message.isMe ? .offline : context.senderPresence,
            senderStoryRing: message.isMe ? .none : context.senderStoryRing,
            senderMoodEmoji: context.senderMoodEmoji,
            senderIsAnonymous: message.senderIsAnonymous,
            senderRing: message.isMe ? nil : message.senderRing,
            accentHex: accentHex,
            isDark: context.isDark,
            isDirect: context.isDirect,
            isRightToLeft: context.isRightToLeft,
            isOptimistic: false,
            isAgentAuthored: message.messageSource == .agent,
            showsAgentGrammar: MeeshyFeatureFlags.isAgentGrammarEnabled,
            highlightSearchTerm: nil,
            mentionDisplayNames: context.mentionDisplayNames,
            userLanguages: context.userLanguages,
            activeDisplayLangCode: selection?.activeDisplayLangCode,
            secondaryLangCode: selection?.secondaryLangCode,
            voiceConsentMissing: false,
            transcription: context.transcription,
            translatedAudios: context.translatedAudios,
            allAudioItems: [],
            conversationName: "",
            effects: stillEffects(of: message.effects),
            sentAt: message.createdAt,
            availableWidth: context.availableWidth
        )
        // L'aperçu n'a pas la file audio du fil : son vocal est hébergé par le
        // message lui-même, sans quoi le bloc audio ne rend rien (#18824).
        row.audioHostMessage = message
        row.senderUserId = message.senderUserId
        row.carriesGroupLanguageFlags = context.isLastInGroup
        return row
    }

    /// Les effets du message, moins ceux d'APPARITION : un aperçu ne rejoue pas
    /// une entrée, mais garde l'arc-en-ciel ou la lueur que le fil montre.
    private static func stillEffects(of effects: MessageEffects) -> MessageEffects {
        var still = effects
        still.flags = effects.flags.subtracting(.appearanceMask)
        return still
    }
}

/// Sac de callbacks — EXCLU de l'`Equatable` (patron `BubbleFooterActions`).
struct FocalRowActions {
    /// Toucher l'invite « dis-lui salut » d'un avis d'arrivée (#16338).
    var onGreetArrivals: (() -> Void)?
    var onToggleReaction: ((String) -> Void)?
    var onAddReaction: ((String) -> Void)?
    var onOpenReactPicker: ((String) -> Void)?
    var onShowReactions: ((String) -> Void)?
    var onShowReadStatus: ((String) -> Void)?
    /// La date de l'élu Focal ouvre les DÉTAILS du message (#8537) — la même
    /// feuille qu'« Infos » dans la bulle, jamais une seconde.
    var onShowMessageInfo: ((String) -> Void)?
    var onRetry: ((String) -> Void)?
    var onReplyTap: ((String) -> Void)?
    var onStoryReplyTap: ((String) -> Void)?
    /// Tap sur le NOM de l'auteur cité — l'hôte résout le message cité
    /// (store local) et ouvre le profil RÉEL de son auteur ; repli sur une
    /// fiche nom-seul si le cité n'est plus dans la fenêtre locale.
    var onQuotedAuthorTap: ((ReplyReference) -> Void)?
    /// Tap sur la zone MÉDIA de la citation (miniature image/vidéo, glyphe
    /// audio/document) — l'hôte résout la pièce jointe citée : image/vidéo
    /// en plein écran, audio en lecture ; repli = saut à l'original.
    var onQuotedMediaTap: ((ReplyReference) -> Void)?
    var onMediaTap: ((MessageAttachment) -> Void)?
    /// Lot 3.2 — cartes lieu/fichier réelles en rangée plate:
    /// tap sur la carte lieu → plein écran (présenté par ConversationView,
    /// comme les autres plein écrans du fil) ; partage d'un fichier téléchargé.
    var onTapLocation: ((SharedPlace) -> Void)?
    var onShareFile: ((URL) -> Void)?
    var onConsumeViewOnce: ((String, @escaping (Bool) -> Void) -> Void)?
    var onReactToAttachment: ((String, String) -> Void)?
    var onRequestTranslation: ((String, String) -> Void)?
    var onShowTranslationDetail: ((String) -> Void)?
    /// « Lire la suite » / « Réduire » (#8147) : l'hôte déplie le message EN
    /// PLACE et replie le précédent — il n'existe plus de feuille de lecture.
    var onToggleExpanded: (() -> Void)?
    var onSetActiveDisplayLanguage: ((String, String?) -> Void)?
    /// Tap sur le drapeau de la rangée ORDINAIRE (jamais magnifiée) — cette
    /// rangée n'est montée que sur le DERNIER message d'un groupe (#3919),
    /// et le choix s'applique à TOUT le groupe. La magnification
    /// (`FocalRow.focusStrip`), elle, continue d'appeler
    /// `onSetActiveDisplayLanguage` (message seul) : elle cible le message
    /// élu, quelle que soit sa position dans son groupe.
    var onSetActiveDisplayLanguageForGroup: ((String, String?) -> Void)?
    var onSetSecondaryLanguage: ((String, String?) -> Void)?
    var onPlayAudio: ((String) -> Void)?
    /// CORRIGÉ vs le texte littéral du contrat (`ProfileUser`, inexistant
    /// dans le dépôt) — voir doc de tête de fichier.
    var onOpenProfile: ((ProfileSheetUser) -> Void)?
    /// Toucher la pastille d'humeur de l'auteur (#10528) : l'hôte ouvre la
    /// bulle d'humeur à l'ancre remise (centre de la pastille, repère global).
    var onMoodTap: ((CGPoint) -> Void)?
    /// Appui long sur un avis d'arrivée — ouvre la fiche de PARTICIPATION de
    /// l'arrivant, par son `Participant.id`. Distinct de `onOpenProfile`, qui
    /// présente un compte : l'avis mène à la fiche quelle que soit la porte.
    var onOpenParticipantProfile: ((String) -> Void)?
    /// Ouvre le menu complet du message (édition, suppression, signalement,
    /// traduction détaillée…) depuis la barre de contrôles de la rangée élue.
    /// Câblé sur le MÊME gestionnaire que l'appui long — la barre est une
    /// affordance supplémentaire vers le menu existant, jamais une seconde
    /// liste d'actions.
    var onMore: ((String) -> Void)?
    /// La baguette en face de l'auteur (#24725) : Imager, Répondre, Transférer,
    /// tels que le menu du message les offre (`FocalAuthorWand.entries`). Vide
    /// hors tête de groupe et hors fil : la baguette ne se monte pas.
    var wandActions: [MessageEditMenuAction] = []
    /// Le bloc que coiffe la ligne de l'auteur (#24913) : ce que Répondre et Transférer visent au toucher
    /// et à l'appui long. `nil` hors tête de groupe.
    var authorBlock: FocalAuthorBlockOffer?
    var onViewStory: ((String) -> Void)?
    var onCallBack: ((String) -> Void)?

    /// Ouvrir les stories de CET auteur, depuis son avatar (#24679) ; `nil` sans stories servies.
    func viewStory(of senderId: String) -> (() -> Void)? {
        guard let onViewStory else { return nil }
        return { onViewStory(senderId) }
    }
    var onLongPressCallDetail: ((String) -> Void)?
    /// File de lecture continue : `ConversationViewModel.audioQueueTail(after:)`
    /// verbatim — la même que le chemin bulle, jamais redéfinie. Sans elle,
    /// une piste jouée depuis Focal s'arrêtait à sa fin au lieu d'enchaîner.
    var audioQueueTailProvider: ((String) -> [QueuedAudio])?
    /// Tap sur l'avertissement de consentement vocal (message à soi avec
    /// clonage non consenti) — pousse les Réglages, comme côté bulle.
    var onTapConsentNotice: (() -> Void)?

    init(
        onToggleReaction: ((String) -> Void)? = nil,
        onAddReaction: ((String) -> Void)? = nil,
        onOpenReactPicker: ((String) -> Void)? = nil,
        onShowReactions: ((String) -> Void)? = nil,
        onShowReadStatus: ((String) -> Void)? = nil,
        onRetry: ((String) -> Void)? = nil,
        onReplyTap: ((String) -> Void)? = nil,
        onStoryReplyTap: ((String) -> Void)? = nil,
        onMediaTap: ((MessageAttachment) -> Void)? = nil,
        onConsumeViewOnce: ((String, @escaping (Bool) -> Void) -> Void)? = nil,
        onReactToAttachment: ((String, String) -> Void)? = nil,
        onRequestTranslation: ((String, String) -> Void)? = nil,
        onShowTranslationDetail: ((String) -> Void)? = nil,
        onSetActiveDisplayLanguage: ((String, String?) -> Void)? = nil,
        onSetActiveDisplayLanguageForGroup: ((String, String?) -> Void)? = nil,
        onSetSecondaryLanguage: ((String, String?) -> Void)? = nil,
        onPlayAudio: ((String) -> Void)? = nil,
        onOpenProfile: ((ProfileSheetUser) -> Void)? = nil,
        onMoodTap: ((CGPoint) -> Void)? = nil,
        onOpenParticipantProfile: ((String) -> Void)? = nil,
        onViewStory: ((String) -> Void)? = nil,
        onCallBack: ((String) -> Void)? = nil,
        onLongPressCallDetail: ((String) -> Void)? = nil,
        audioQueueTailProvider: ((String) -> [QueuedAudio])? = nil,
        onTapConsentNotice: (() -> Void)? = nil
    ) {
        self.onToggleReaction = onToggleReaction
        self.onAddReaction = onAddReaction
        self.onOpenReactPicker = onOpenReactPicker
        self.onShowReactions = onShowReactions
        self.onShowReadStatus = onShowReadStatus
        self.onRetry = onRetry
        self.onReplyTap = onReplyTap
        self.onStoryReplyTap = onStoryReplyTap
        self.onMediaTap = onMediaTap
        self.onConsumeViewOnce = onConsumeViewOnce
        self.onReactToAttachment = onReactToAttachment
        self.onRequestTranslation = onRequestTranslation
        self.onShowTranslationDetail = onShowTranslationDetail
        self.onSetActiveDisplayLanguage = onSetActiveDisplayLanguage
        self.onSetActiveDisplayLanguageForGroup = onSetActiveDisplayLanguageForGroup
        self.onSetSecondaryLanguage = onSetSecondaryLanguage
        self.onPlayAudio = onPlayAudio
        self.onOpenProfile = onOpenProfile
        self.onMoodTap = onMoodTap
        self.onOpenParticipantProfile = onOpenParticipantProfile
        self.onViewStory = onViewStory
        self.onCallBack = onCallBack
        self.onLongPressCallDetail = onLongPressCallDetail
        self.audioQueueTailProvider = audioQueueTailProvider
        self.onTapConsentNotice = onTapConsentNotice
    }
}
