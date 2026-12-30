import Foundation
import MeeshySDK
import MeeshyUI

/// Réplique fidèle, en fonction PURE de `BubbleContent`, de
/// `BubbleStandardLayout.messageAccessibilityLabel` — contrat
/// `focal-implementation-contract.md` §WS-1. Ordre gelé : sender → reply →
/// text → images → videos → audios → location/files → time → delivery →
/// edited → pinned → ephemeral → reactions. `FocalRow` (WS-4, lot
/// ultérieur) appellera ce composeur plutôt que de recopier l'ordre.
///
/// **Écart assumé vs la source** (F-080, documenté plutôt que corrigé en
/// silence — le contrat demande explicitement une fonction de `BubbleContent`
/// SEUL, pas de `Message`) :
/// - `deliveryStatusAccessibilityLabel` est la SOURCE UNIQUE du libellé de
///   livraison, que `BubbleStandardLayout` appelle aussi (#7365) : elle lit
///   `content.meta.deliveryStatus`, déjà RÉSOLU tout-ou-rien pour un groupe.
///   `nil` (message REÇU, jamais lu ici) se replie sur « en cours d'envoi ».
/// - la mention de protection se déclenche sur `content.protection`, pas
///   `message.expiresAt` (indisponible ici). `BubbleStandardLayout` note que
///   son propre `content.ephemeral` peut être nil pour un message déjà
///   expiré — cette bulle-là masque alors le badge visuel MAIS resterait
///   silencieuse ici sur la mention VoiceOver « éphémère ». Écart mineur,
///   sans perte de sécurité (le contenu réel reste lisible), à corriger si
///   WS-4 constate une régression VoiceOver sur ce cas précis.
/// PAS `nonisolated` : `BubbleContent` (`Bubble/BubbleContent.swift`) n'est
/// pas marqué `nonisolated` — dans la cible `Meeshy`
/// (`SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor`, `project.yml`), il est donc
/// implicitement isolé `@MainActor`, comme `BubbleStandardLayout` (la source
/// que ce composeur réplique) l'est déjà en tant que `View`. Rester sur
/// l'isolation par défaut de la cible évite toute friction de frontière —
/// WS-4 (`FocalRow`, une `View`, donc déjà `@MainActor`) l'appellera sans
/// jamais avoir à traverser d'acteur.
enum MessageAccessibilityLabelComposer {

    static func compose(_ content: BubbleContent) -> String {
        String(compose(content, locale: .current).characters)
    }

    /// Le texte du message dans SA langue de lecture, précédé de « en espagnol » ou « traduit de l'espagnol » quand elle
    /// n'est pas celle de l'interface (#26430). Site unique des deux bulles. `nil` : rien à lire, ou un contenu voilé.
    static func spokenText(of content: BubbleContent, locale: Locale) -> AttributedString? {
        guard let text = content.text, !text.raw.isEmpty, !isVeiled(content) else { return nil }
        return text.version.introduced(BringMarkPresentation.phrase(text.raw, isBring: content.isBring), locale: locale)
    }

    static func isVeiled(_ content: BubbleContent) -> Bool {
        content.isBlurred || content.requiresVeil
    }

    /// Un message supprimé ou échu ne dit plus rien de ce qu'il portait, sa traduction comprise.
    private static func goneLabel(_ content: BubbleContent) -> String? {
        if content.protection.isExpired || content.kind == .ephemeralExpired {
            return String(localized: "quote.ephemeral.expired", defaultValue: "Message éphémère expiré", bundle: .main)
        }
        guard content.kind == .deleted else { return nil }
        return String(localized: "bubble.system.deleted", defaultValue: "Message supprimé", bundle: .main)
    }

    static func compose(_ content: BubbleContent, locale: Locale) -> AttributedString {
        var parts = SpokenLabel()

        // Un avis système n'est la parole de personne (#12917) : aucun auteur, jamais « Inconnu ».
        if !content.isMe, content.kind != .system {
            parts.append(content.senderName ?? String(localized: "a11y.message.unknown_sender", bundle: .main))
        }

        if let gone = goneLabel(content) {
            parts.append(gone)
            parts.append(content.meta.timeString)
            return parts.text
        }

        // #7618 — une vue unique non ouverte ne se DIT pas plus qu'elle ne se
        // montre : son libellé est la puce, l'heure et l'éphémère qui court.
        if let chip = content.viewOnceChipState {
            parts.append(ViewOnceChip.accessibilityLabel(for: chip))
            parts.append(content.meta.timeString)
            if content.isMe {
                parts.append(deliveryStatusAccessibilityLabel(content.meta.deliveryStatus))
            }
            parts.append(contentsOf: MessageProtectionChrome.accessibilityLabels(for: content.chromeProtection))
            return parts.text
        }

        if let replyLabel = replyAccessibilityLabel(content.reply?.reference, isVeiled: isVeiled(content)) {
            parts.append(replyLabel)
        }

        if let text = spokenText(of: content, locale: locale) {
            parts.append(text)
        }

        parts.append(contentsOf: mediaAccessibilityParts(
            visual: visualAttachments(content.attachments), audio: audioAttachments(content.attachments)
        ))
        parts.append(contentsOf: nonMediaAccessibilityParts(
            hasSharedPlace: content.location != nil,
            nonMedia: nonMediaAttachments(content.attachments),
            isVeiled: isVeiled(content)
        ))

        parts.append(content.meta.timeString)

        if content.isMe {
            parts.append(deliveryStatusAccessibilityLabel(content.meta.deliveryStatus))
        }
        if content.editedAt != nil {
            parts.append(BubbleEditMark.accessibilityLabel(byModerator: content.editedByModerator))
        }
        parts.append(contentsOf: MessageOriginLabels.spoken(isBring: content.isBring, isAgentGenerated: content.isAgentGenerated))
        if content.isPinned {
            parts.append(String(localized: "a11y.message.pinned", bundle: .main))
        }
        // #7452 — la phrase de protection vient du SITE UNIQUE
        // (`MessageProtectionChrome.accessibilityLabels`) : « Message
        // éphémère, disparaît dans 4 minutes », « Vue unique ». L'ancienne
        // ligne disait « Message éphémère » sans échéance, et ne disait RIEN
        // d'une vue unique.
        parts.append(contentsOf: MessageProtectionChrome.accessibilityLabels(for: content.protection))

        if !content.reactions.isEmpty {
            let reactionText = content.reactions.map { "\($0.emoji) \($0.count)" }.joined(separator: ", ")
            parts.append(String(format: String(localized: "a11y.message.reactions", bundle: .main), reactionText))
        }

        return parts.text
    }

    /// « 2 images », « 1 vidéo », « 3 audios » : le même compte pour la bulle et pour la rangée plate.
    static func mediaAccessibilityParts(visual: [MeeshyMessageAttachment], audio: [MeeshyMessageAttachment]) -> [String] {
        let images = visual.filter { $0.type == .image }.count
        let videos = visual.filter { $0.type == .video }.count
        // Le catalogue ne se lit que pour ce qui se dit : ce libellé se compose à chaque rendu d'une rangée.
        return [
            images > 0 ? String(format: String(localized: "a11y.message.images", bundle: .main), images) : nil,
            videos > 0 ? String(format: String(localized: "a11y.message.videos", bundle: .main), videos) : nil,
            audio.isEmpty ? nil : String(format: String(localized: "a11y.message.audios", bundle: .main), audio.count)
        ].compactMap { $0 }
    }

    // MARK: - Attachments par catégorie — miroir de `BubbleStandardLayout`

    private static func visualAttachments(_ attachments: BubbleContent.Attachments) -> [MeeshyMessageAttachment] {
        switch attachments {
        case .visualGrid(let items): return items
        case .mixed(let visual, _, _): return visual
        case .none, .audio, .nonMedia: return []
        }
    }

    private static func audioAttachments(_ attachments: BubbleContent.Attachments) -> [MeeshyMessageAttachment] {
        switch attachments {
        case .audio(let items): return items
        case .mixed(_, let audio, _): return audio
        case .none, .visualGrid, .nonMedia: return []
        }
    }

    private static func nonMediaAttachments(_ attachments: BubbleContent.Attachments) -> [MeeshyMessageAttachment] {
        switch attachments {
        case .nonMedia(let items): return items
        case .mixed(_, _, let items): return items
        case .none, .visualGrid, .audio: return []
        }
    }

    // MARK: - Segments composés — mêmes règles que `BubbleStandardLayout`

    /// Sous un voile, la citation est voilée avec le reste : son auteur se dit, pas son extrait.
    static func replyAccessibilityLabel(_ reference: ReplyReference?, isVeiled: Bool) -> String? {
        guard let reference else { return nil }
        let author: String = reference.isMe
            ? String(localized: "a11y.bubble.replyTo.you", bundle: .main)
            : (reference.authorName.isEmpty
                ? String(localized: "a11y.bubble.replyTo.unknown", bundle: .main)
                : reference.authorName)
        let excerpt = isVeiled ? "" : spokenExcerpt(of: reference)
        if excerpt.isEmpty {
            return String(format: String(localized: "a11y.bubble.replyTo", bundle: .main), author)
        }
        return String(format: String(localized: "a11y.bubble.replyTo.excerpt", bundle: .main), author, excerpt)
    }

    /// Ce que la ligne citée montre : son texte, sinon le genre de sa pièce ou l'emoji de l'humeur (#6122). Une story
    /// sans texte n'en a pas : sa carte la nomme déjà.
    private static func spokenExcerpt(of reference: ReplyReference) -> String {
        let text = reference.previewText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.isEmpty, !reference.isStoryReply || reference.moodEmoji != nil else { return text }
        return QuotedReplyPresentation.previewLine(for: reference)
    }

    /// `internal` (pas `private`) : `FocalNonMediaBlock` (`Row/`, correctif
    /// « rangée vide » 2026-08-17) appelle cette MÊME loi pour son repli
    /// visuel — jamais une seconde résolution du couple lieu/fichier. Élargir
    /// l'accès plutôt que dupliquer une troisième fois ce que
    /// `BubbleStandardLayout.nonMediaAccessibilityParts` (§1.3, la loi
    /// d'origine) porte déjà : `FocalRow.swift`/`Focal/**` ne peuvent PAS
    /// référencer `BubbleStandardLayout` en code (garde plein-arbre
    /// `FocalNoBubbleSourceGuardTests.test_noBubbleAnywhereInFocal`, « aucune
    /// bulle nulle part ») — ce miroir WS-1, déjà dans `Focal/`, est le SEUL
    /// point d'accès légal à cette loi pour tout consommateur du chantier.
    ///
    /// Une pièce voilée se dit par sa nature : ni son nom de fichier, ni le contact qu'elle porte.
    static func nonMediaAccessibilityParts(
        hasSharedPlace: Bool,
        nonMedia: [MeeshyMessageAttachment],
        isVeiled: Bool = false
    ) -> [String] {
        var parts: [String] = []
        if hasSharedPlace {
            parts.append(String(localized: "a11y.message.location", bundle: .main))
        }
        for attachment in nonMedia {
            if attachment.type == .location {
                parts.append(String(localized: "a11y.message.location", bundle: .main))
            } else if isVeiled || attachment.declaresBlur || attachment.declaresViewOnce {
                parts.append(MediaKindLabel.name(.file))
            } else if attachment.isContactCard {
                // #8142 — une carte de visite se dit par le contact, jamais par
                // son fichier : la même phrase que la carte elle-même.
                let card = VCardAttachmentLoader.shared.cachedCard(for: attachment)
                let account = card.flatMap {
                    ContactResolveService.shared.cachedAccounts(
                        for: ContactResolveRequest(card: $0, defaultCountry: ContactSyncService.deviceRegionCode())
                    )?.first
                }
                parts.append(ContactCardView.accessibilityLabel(
                    card: card,
                    account: account,
                    fallbackName: attachment.contactCardFallbackName
                ))
            } else {
                parts.append(String(format: String(localized: "a11y.message.file", bundle: .main), attachment.originalName))
            }
        }
        return parts
    }

    /// Localisé — les chaînes françaises EN DUR (et sans accents : « envoye »,
    /// « distribue ») étaient une régression i18n vs la source bulle
    /// (audit 2026-08-18) : un lecteur d'écran anglophone entendait du
    /// français approximatif.
    static func deliveryStatusAccessibilityLabel(_ status: MeeshyMessage.DeliveryStatus?) -> String {
        switch status {
        case .sending, .invisible, .clock, nil:
            return String(localized: "a11y.delivery.sending", defaultValue: "en cours d'envoi", bundle: .main)
        case .slow:
            return String(localized: "a11y.delivery.slow", defaultValue: "envoi lent", bundle: .main)
        case .sent:
            return String(localized: "a11y.delivery.sent", defaultValue: "envoyé", bundle: .main)
        case .delivered:
            return String(localized: "a11y.delivery.delivered", defaultValue: "distribué", bundle: .main)
        case .read:
            return String(localized: "a11y.delivery.read", defaultValue: "lu", bundle: .main)
        case .failed:
            return String(localized: "a11y.delivery.failed", defaultValue: "échec d'envoi", bundle: .main)
        }
    }
}
