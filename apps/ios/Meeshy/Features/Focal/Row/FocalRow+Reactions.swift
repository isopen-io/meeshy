import SwiftUI
import MeeshySDK
import MeeshyUI

extension FocalRow {
    // La production du drapeau passe par `LanguageFlagChip.flag(for:)`, source
    // unique (`LanguageDisplay`) : un repli unique sur 🌐 ne distinguerait
    // AUCUNE langue d'une autre, d'où le code en capitales — « un code se lit
    // et se reconnaît ».

    /// Drapeau-toggle + réactions sur LA MÊME LIGNE, le drapeau en PREMIER
    /// (jamais sur une ligne à part).
    /// Rendue pour tout message multi-versions (texte traduit ET attachement
    /// audio porteur de traductions — le builder pose `content.translation`
    /// dès que `translations` OU `translatedAudios` est non vide) et/ou
    /// porteur de réactions.
    /// Le (+) et les pastilles se montent selon la règle de la bulle —
    /// calculé HORS de `flagAndReactionsRow` (garde « drapeau en premier »).
    var mountsReactions: Bool {
        BubbleReactionsOverlay.isMounted(
            hasReactions: !content.reactions.isEmpty,
            isMe: content.isMe,
            isLastReceivedMessage: input.isLastReceivedMessage
        )
    }

    @ViewBuilder
    /// La ligne BASSE — drapeaux et réactions.
    ///
    /// **Elle ne se monte QUE si elle a quelque chose à montrer**, et c'est
    /// `mountsBottomLine` qui en décide.
    ///
    /// La date et les coches vivent dans une COLONNE à part : la ligne n'a donc
    /// aucune raison de se monter sans drapeau ni réaction, et la garde
    /// (`translation != nil || showsReactions`) est la bonne — élargie de ses
    /// deux exceptions.
    var flagAndReactionsRow: some View {
        // `mountsReactions` lu DIRECTEMENT plutôt que lié à un `let` : la
        // liaison imposait un `return` explicite, qui DÉSARME le `ViewBuilder`
        // de la propriété. Inoffensif tant que le corps tient en une
        // expression — et un piège dès qu'on y ajoutera une seconde vue, qui
        // ne se monterait alors pas.
        HStack(alignment: .center, spacing: MeeshySpacing.xsPlus) {
            // Jamais de drapeau EN CLAIR sur un message protégé : la bulle floute sa bande de
            // drapeaux avec le contenu — révéler la langue d'origine
            // d'un message voilé fuirait une information. Les réactions,
            // elles, restent hors voile (parité bulle historique).
            //
            // UN SEUL jeu de drapeaux par groupe, sur son DERNIER message
            // TRADUISIBLE (#24663 : un sticker ou un emoji en fin de groupe ne
            // les emporte plus) (miroir du mode Bulles,
            // où c'est déjà le dernier message qui porte l'identité). Le
            // choix posé ici s'applique à TOUT le groupe
            // (`onSetActiveDisplayLanguageForGroup`) ; changer la langue d'UN
            // message précis du groupe reste possible via la magnification
            // (`focusStrip`, `onSetActiveDisplayLanguage`) ou le long-press.
            if let translation = content.translation, !content.requiresVeil, input.carriesGroupLanguageFlags {
                HStack(spacing: MeeshySpacing.xs) {
                    plainLanguageFlags(translation)
                    translationDoor
                }
                .padding(.vertical, -FocalMetrics.Row.flagLineTuck)
                .transition(GroupFlagArrival.transition)
            }
            if mountsReactions {
                BubbleReactionsOverlay(
                    messageId: content.messageId,
                    summaries: content.reactions,
                    isMe: content.isMe,
                    isDark: input.isDark,
                    isLastReceivedMessage: input.isLastReceivedMessage,
                    accentHex: input.accentHex,
                    onAddReaction: actions.onAddReaction,
                    onToggleReaction: actions.onToggleReaction,
                    onOpenReactPicker: actions.onOpenReactPicker,
                    onShowReactions: actions.onShowReactions
                )
                .equatable()
                .animation(nil, value: input.carriesGroupLanguageFlags)
            }

            // Ni `Spacer` ni méta : la ligne se rétracte sur ce
            // qu'elle porte. La date et les coches vivent dans `FocalMetaColumn`.
        }
        .padding(.leading, indent)
    }

    // MARK: - Bordure basse du message EN FOCUS

    /// Les langues proposées sur la bordure : l'originale d'abord, puis les
    /// traductions disponibles, puis la langue AFFICHÉE (sans doublon,
    /// ordre du Prisme) — l'active porte l'anneau plein.
    /// Les drapeaux proposés par une rangée, dédupliqués et PLAFONNÉS.
    ///
    /// Un message qui a plusieurs traductions disponibles liste les 3 premiers
    /// drapeaux sans magnificence, et les 5 premiers en magnificence. Sans
    /// plafond, un message très traduit remplirait sa ligne de drapeaux
    /// jusqu'à la noyer.
    ///
    /// L'ORDRE porte le sens et survit à la coupe : l'original d'abord — c'est
    /// la version que le message est —, puis les traductions disponibles, puis
    /// la langue affichée. Cette dernière est ajoutée en queue et pourrait
    /// donc tomber sous le plafond : elle est ramenée en tête de la coupe
    /// quand elle n'y figure pas, car un drapeau ACTIF invisible serait un
    /// état sans son témoin.
    nonisolated static func focusFlagCodes(
        originalLangCode: String,
        availableFlags: [String],
        activeLangCode: String,
        limit: Int
    ) -> [String] {
        var seen = Set<String>()
        let ordered = ([originalLangCode] + availableFlags + [activeLangCode])
            .filter { seen.insert($0.lowercased()).inserted }
        guard limit > 0, ordered.count > limit else { return ordered }
        let kept = Array(ordered.prefix(limit))
        guard !kept.contains(where: { $0.lowercased() == activeLangCode.lowercased() }) else { return kept }
        return [activeLangCode] + kept.dropLast()
    }

    /// Les drapeaux, puis l'icône « traduire » (#24725).
    ///
    /// L'icône n'a PAS d'horloge à elle : elle passe par `FocalRevealedDetail`,
    /// la fenêtre qui montre déjà l'heure et les coches pendant le défilement et
    /// les efface `lingerMs` après. Elle paraît et s'efface donc exactement avec
    /// elles, et au repos elle ne se touche pas. Son toucher ouvre la vue Langue,
    /// comme l'icône de la bande du message magnifié.
    ///
    /// Le groupe se pose sur la hauteur du dessin (`flagLineTuck`) : la cible de
    /// 22 pt des drapeaux déborde dans les marges de la rangée, sans en sortir.
    @ViewBuilder
    private var translationDoor: some View {
        if let showTranslation = actions.onShowTranslationDetail {
            let messageId = content.messageId
            FocalRevealedDetail { FocalTranslationDoor(accentColor: input.accentHex) { showTranslation(messageId) } }
        }
    }

    /// Les drapeaux d'une rangée ORDINAIRE — trois au plus.
    ///
    /// Elle n'en montrait qu'UN, le basculeur original/traduction. Un message
    /// disponible en six langues n'en laissait donc rien paraître hors
    /// magnificence : il fallait l'élire pour découvrir qu'il y avait à
    /// choisir. Toucher un drapeau affiche cette langue — la même action que
    /// sur la ligne du message magnifié, jamais une seconde grammaire.
    @ViewBuilder
    private func plainLanguageFlags(_ translation: BubbleContent.Translation) -> some View {
        HStack(spacing: 4) {
            ForEach(
                Self.focusFlagCodes(
                    originalLangCode: translation.originalLangCode,
                    availableFlags: translation.availableFlags,
                    activeLangCode: translation.activeLangCode,
                    limit: FocalMetrics.FocusStrip.flagLimitPlain
                ),
                id: \.self
            ) { code in
                // Le drapeau-contrôle ne dit pas son état par l'OPACITÉ seule : elle ne
                // dit rien à VoiceOver (WCAG
                // 1.4.1), et « Français » nu ressemble à une étiquette, pas à
                // une action : la source unique porte les deux (trait
                // `.isSelected` + « Afficher en Français »).
                LanguageFlagChip(
                    code: code,
                    isActive: code.lowercased() == translation.activeLangCode.lowercased(),
                    metrics: .compact
                ) {
                    // Rangée ORDINAIRE, montée sur le porteur du groupe : le
                    // choix s'applique à tout le groupe.
                    actions.onSetActiveDisplayLanguageForGroup?(content.messageId, code)
                }
            }
        }
    }
}
