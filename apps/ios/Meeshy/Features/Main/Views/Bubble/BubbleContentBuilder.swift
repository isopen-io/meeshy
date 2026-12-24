import Foundation
import MeeshySDK
import MeeshyUI

extension BubbleContent {
    /// Le texte d'un message et ce que ses liens portent (aperçu, façade vidéo,
    /// carte de conversation, carte de contenu) — résolus une seule fois. Partagé par la
    /// bulle et la Rivière (#8139) : deux résolutions de la carte finiraient
    /// par diverger au premier format de lien ajouté.
    ///
    /// Ce que les liens du texte ont le droit de faire SORTIR de l'appareil se
    /// lit sur le MESSAGE (`LinkExposure.of`), jamais sur un réglage que l'hôte
    /// poserait : un hôte qui l'oublierait laisserait fuir (#12768).
    static func text(
        raw: String,
        of message: Message,
        isEmojiOnly: Bool = false,
        emojiFontSize: CGFloat? = nil
    ) -> Text {
        var text = exposedText(raw: raw, of: message, isEmojiOnly: isEmojiOnly, emojiFontSize: emojiFontSize)
        text.fontScale = MessageTextScale.factor(message.effects.flags.textScaleStep)
        return text
    }

    private static func exposedText(raw: String, of message: Message, isEmojiOnly: Bool, emojiFontSize: CGFloat?) -> Text {
        switch LinkExposure.of(message) {
        case .inert:
            return Text(
                raw: raw, isEmojiOnly: isEmojiOnly, emojiFontSize: emojiFontSize,
                firstLinkURL: nil, embeddedVideo: nil, trackedLinks: [:], embedTrackedURL: nil,
                conversationCardTarget: nil, linksAreInert: true
            )
        case .sealed:
            return Text(
                raw: raw, isEmojiOnly: isEmojiOnly, emojiFontSize: emojiFontSize,
                firstLinkURL: nil, embeddedVideo: nil, trackedLinks: [:], embedTrackedURL: nil,
                conversationCardTarget: nil
            )
        case .open:
            return linked(raw: raw, trackedLinks: message.trackedLinkMap, isEmojiOnly: isEmojiOnly, emojiFontSize: emojiFontSize)
        }
    }

    /// Ce que les liens d'un message ont le droit de faire sortir de l'appareil.
    enum LinkExposure: Equatable {
        /// Aperçu OpenGraph, carte de conversation, façade vidéo, lien suivi.
        case open
        /// Le texte n'est lu que par cet appareil (#12768, IOS-05) : ses
        /// adresses restent touchables — ouvrir est un geste explicite —, mais
        /// rien ne part les chercher, ni chez le site tiers (page, image de
        /// l'aperçu, vignette vidéo), ni chez le serveur (carte de
        /// conversation, redirection suivie `/l/<token>`).
        case sealed
        /// L'auteur n'a pas de compte (#10286) : aucune adresse n'est un lien
        /// — ni aperçu, ni carte, ni lecteur, ni lien suivi, ni toucher.
        case inert

        static func of(_ message: Message) -> LinkExposure {
            if message.senderIsAnonymous || !message.senderHasAccount { return .inert }
            return isReadOnlyOnDevice(message) ? .sealed : .open
        }

        /// Le texte de ce message n'est lu que par l'appareil : servi chiffré
        /// (un message chiffré au repos par le serveur est servi en clair,
        /// `isEncrypted` faux), déchiffré ICI (la provenance prime sur les
        /// étiquettes servies), ou annoncé de bout en bout.
        static func isReadOnlyOnDevice(_ message: Message) -> Bool {
            message.isEncrypted
                || message.isContentDecryptedOnDevice
                || EndToEndWireMode.isEndToEnd(message.encryptionMode)
        }
    }

    private static func linked(
        raw: String,
        trackedLinks: [String: String],
        isEmojiOnly: Bool,
        emojiFontSize: CGFloat?
    ) -> Text {
        // Précalcul unique des liens (NSDataDetector) — réutilisé par
        // `hasBubbleBodyContent` et le rendu du link preview sans re-scan.
        let links = LinkPreviewFetcher.urls(in: raw)
        let firstLinkURL = links.first
        // Outbound-link tracking: resolve the embed façade destination ONCE here
        // (firstLinkURL → token → /l/<token>) so the leaf views stay primitive.
        let embedTrackedURL: URL? = firstLinkURL
            .flatMap { trackedLinks[$0] }
            .flatMap { TrackedLink.redirectURL(token: $0) }
        let embeddedVideo = firstLinkURL.flatMap { EmbeddableVideoResolver.resolve(urlString: $0) }
        let conversationCardTarget = firstLinkURL.flatMap { ConversationLinkTarget.target(for: $0) }
        // #19332 — précédence : vidéo > conversation > CONTENU > aperçu
        // générique ; la carte va au premier lien de contenu, pas forcément
        // au premier lien.
        let precedesContent = embeddedVideo != nil || conversationCardTarget != nil
        return Text(
            raw: raw,
            isEmojiOnly: isEmojiOnly,
            emojiFontSize: emojiFontSize,
            firstLinkURL: firstLinkURL,
            embeddedVideo: embeddedVideo,
            trackedLinks: trackedLinks,
            embedTrackedURL: embedTrackedURL,
            conversationCardTarget: conversationCardTarget,
            profileCardHandle: firstLinkURL.flatMap { PersonLink.handle(from: $0) },
            contentLink: precedesContent ? nil : ContentLinkMatch.first(among: links)
        )
    }

    /// Construit le BubbleContent depuis un Message + son contexte de traduction.
    /// Centralise toute la logique aujourd'hui inline dans ThemedMessageBubble :
    /// effectiveContent, currentDisplayLangCode, hasAnyTranslation, isEmojiOnly,
    /// reactionSummaries, etc. Aucune sous-vue n'a besoin de refaire ces calculs.
    init(
        message: Message,
        translations: [MessageTranslation],
        preferredTranslation: MessageTranslation?,
        translatedAudios: [MessageTranslatedAudio] = [],
        userLanguages: (regional: String?, custom: String?) = (nil, nil),
        secondaryLangCode: String? = nil,
        activeDisplayLangCode: String? = nil,
        // Langue de la piste AUDIO préférée du Prisme (résolue en amont via
        // `AudioTrackLanguageResolver` — le builder ne connaît pas la langue
        // primaire de l'utilisateur). Repli de `activeLang` et de
        // `preferredLangCode` quand le message n'a AUCUNE traduction texte :
        // sans lui, le drapeau-toggle d'un vocal traduit restait inerte
        // (`preferredLangCode` nil ⇒ tap sans effet) et affichait la
        // mauvaise face.
        preferredAudioLangCode: String? = nil,
        currentUserId: String,
        timeString: String? = nil,
        isEditSaving: Bool = false,
        hasEditHistory: Bool = false,
        recipientCount: Int = 1,
        // 4th axis of the Prisme étendu — device locale, gated
        // identically to `regional`/`custom` in `buildAvailableFlags` (only
        // surfaced when a translation actually exists for it). Default `nil`
        // keeps every existing call site (none of which pass this yet)
        // unchanged. See CLAUDE.md "Prisme Linguistique" for resolution order.
        deviceLocale: String? = nil
    ) {
        // #7618 — **une vue unique non ouverte n'entre pas dans le modèle.**
        // Le sceau retire texte, pièces, sticker et lieu, et les traductions
        // qui les disent : aucune sous-vue, aucun libellé accessible, aucun
        // chargeur de média ne peut plus rendre ce que ce modèle ne porte pas.
        // #7579 — une vue unique DÉJÀ OUVERTE non plus : son contenu est purgé.
        let isSealed = message.isViewOnceSealed
        let withholdsContent = isSealed || message.isViewOnceOpened
        // #8009 — ce que le toucher de la puce ouvrira, lu AVANT le sceau.
        self.viewOnceOpensFullscreen = isSealed && message.openableViewOnceMedia != nil
        let message = message.sealedForDisplay
        let translations = withholdsContent ? [] : translations
        let preferredTranslation = withholdsContent ? nil : preferredTranslation
        let translatedAudios = withholdsContent ? [] : translatedAudios
        let preferredAudioLangCode = withholdsContent ? nil : preferredAudioLangCode

        self.messageId = message.id
        self.contactCardScope = ContactCardResolutionScope.of(message: message)
        self.isMe = message.isMe
        self.senderName = message.senderName
        // --- Kind ---
        // Une vue unique se consomme PAR PERSONNE (#7579) : l'état « déjà
        // ouvert » vient de la colonne locale de CE lecteur
        // (`viewOnceOpenedAt`), auteur compris — jamais du compteur global
        // `viewOnceCount`, que l'ouverture d'un autre fait monter.
        // System messages (call summaries: "Appel vidéo · 04:32", "Appel
        // refusé", …) render as a centered notice, never as a chat bubble.
        // Checked first so a system message is never mistaken for a deleted /
        // view-once bubble.
        if message.messageSource == .system {
            self.kind = .system
        } else if message.isDeleted {
            self.kind = .deleted
        } else if message.isViewOnceOpened {
            self.kind = .viewOnceOpened
        } else if isSealed {
            self.kind = .viewOnceSealed
        } else {
            self.kind = .standard
        }

        // Resolved once — the compact call bubble and the standard bubble's meta
        // row share the exact same clock label.
        let resolvedTimeString = timeString
            ?? message.cachedTimeString
            ?? MessageRecord.computeTimeString(for: message.createdAt)

        self.callNotice = Self.resolveCallNotice(message: message, currentUserId: currentUserId, timeString: resolvedTimeString)

        // --- Avis d'arrivée ---
        // Une arrivée n'est PAS une prise de parole : sans branche dédiée elle
        // se rendrait comme un message signé de l'arrivant, et le fil
        // raconterait que le premier mot de chaque nouveau venu est l'annonce
        // de sa propre venue. Le texte vient du CATALOGUE au rendu, jamais du
        // `content` stocké — celui-ci n'est qu'un repli français, et le Prisme
        // Linguistique veut que chaque lecteur voie sa langue.
        if message.messageSource == .system, let notice = message.joinNotice {
            self.joinNotice = JoinNotice(
                participantId: notice.participantId,
                displayName: notice.displayName,
                isAnonymous: notice.isAnonymous,
                viaShareLink: notice.viaShareLink,
                fallbackText: message.content,
                username: notice.username,
                givenName: notice.givenName,
                linkRules: notice.linkRules
            )
        } else {
            self.joinNotice = nil
        }

        // --- Text + emoji ---
        let activeLang = Self.activeLanguage(
            of: message, preferredTranslation: preferredTranslation,
            activeDisplayLangCode: activeDisplayLangCode, preferredAudioLangCode: preferredAudioLangCode
        )
        // #9617 — l'avis de capture se compose CHEZ LE LECTEUR (langue
        // d'interface, fuseau) ; son `content` n'est que le repli français.
        // #7759 — la ligne d'arrivées de Meeshy Global, de même.
        let effective = Self.systemNoticeText(for: message)
            ?? Self.resolveEffectiveContent(
            message: message,
            translations: translations,
            preferredTranslation: preferredTranslation,
            activeLangCode: activeLang
        )
        // Emoji-only detection MUST analyze the original `message.content`,
        // not the post-translation `effective`. Translated text may add
        // words for an emoji-only original (or vice-versa); the visual
        // rendering decision tracks the source. We still display `effective`
        // (post-translation) in `text.raw` below.
        //
        // Detection is reply-agnostic: an emoji sent as a reply stays
        // emoji-only. `BubbleStandardLayout` branches on `content.reply` —
        // no reply → free-floating large emoji (no bubble); reply → emoji
        // hosted in the bubble above the quoted-reply card, large & centered.
        let emojiResult = Self.emojiOnlyResult(of: message)
        let isEmojiOnly = emojiResult != .notEmojiOnly
        self.text = effective.isEmpty ? nil : Self.text(
            raw: effective,
            of: message,
            isEmojiOnly: isEmojiOnly,
            emojiFontSize: emojiResult.fontSize
        ).choosingCardLanguage(activeDisplayLangCode)
        (self.arrivalsInvite, self.noticeGlyph) = (ArrivalGreeting.invite(for: message, noticeText: effective), ThreadNoticeGlyph(message))
        // --- Translation panel ---
        let hasAny = !translations.isEmpty || !translatedAudios.isEmpty
        if hasAny && !isEmojiOnly {
            let flags = Self.buildAvailableFlags(
                activeLang: activeLang.lowercased(),
                originalLang: message.originalLanguage.lowercased(),
                preferredLang: preferredTranslation?.targetLanguage.lowercased(),
                regional: userLanguages.regional?.lowercased(),
                custom: userLanguages.custom?.lowercased(),
                deviceLocale: deviceLocale?.lowercased(),
                translations: translations,
                translatedAudios: translatedAudios
            )
            let secondaryContent: String? = {
                guard let code = secondaryLangCode else { return nil }
                let lower = code.lowercased()
                if lower == message.originalLanguage.lowercased() { return message.content }
                return translations.first(where: { $0.targetLanguage.lowercased() == lower })?.translatedContent
            }()
            self.translation = Translation(
                preferredContent: preferredTranslation?.translatedContent,
                activeLangCode: activeLang,
                originalLangCode: message.originalLanguage,
                preferredLangCode: preferredTranslation?.targetLanguage ?? preferredAudioLangCode,
                availableFlags: flags,
                secondaryLangCode: secondaryLangCode,
                secondaryContent: secondaryContent
            )
        } else {
            self.translation = nil
        }

        // --- Reply ---
        if let replyRef = message.replyTo {
            self.reply = Reply(reference: QuotedReplyPresentation.displayed(replyRef), isStory: replyRef.isStoryReply)
        } else {
            self.reply = nil
        }

        // --- Lieu partagé ---
        // `message.location` est la voie serveur actuelle (colonne
        // `locationJson`, hissée par le gateway) : `MessageAttachment` n'a
        // aucun champ géographique en Prisma, le serveur ne peut plus produire
        // de pièce jointe `.location`. Celles-ci ne subsistent que dans
        // d'anciennes lignes du cache local — la branche par pièce jointe
        // reste donc en place pour elles (filtre `nonMedia` ci-dessous).
        (self.location, self.poll) = (message.location, PollReference(message: message))

        // --- Sticker (#4823) ---
        // Un message-sticker arrive avec `content == ""`, UNE pièce jointe
        // image (le PNG rendu, repli des lecteurs qui ne dessinent pas le
        // gabarit) et `message.sticker`. Le PNG est rattaché au sticker et
        // RETIRÉ de la grille visuelle : sans cette exclusion, la bulle
        // rendrait le sticker natif ET, dessous, son propre repli en photo.
        // Un sticker sans rien à peindre vaut absent et laisse la
        // pièce jointe à la grille — mieux vaut la photo qu'un vide.
        let sticker = Self.resolveSticker(of: message)
        self.sticker = sticker
        let stickerPictureId = sticker?.picture?.attachmentId

        // --- Attachments ---
        let visual = message.attachments.filter {
            ($0.type == .image || $0.type == .video) && $0.id != stickerPictureId
        }
        let audio = message.attachments.filter { $0.type == .audio }
        // Exclusivité du rendu de lieu : quand `message.location` est présent,
        // une éventuelle pièce jointe `.location` (doublon hérité du cache)
        // est écartée pour que le lieu ne soit rendu qu'UNE fois.
        let nonMedia = message.attachments.filter {
            $0.type == .file || ($0.type == .location && message.location == nil)
        }

        // Pure single-category cases route to dedicated enum variants. Anything
        // mixing two-or-more categories falls into `.mixed` which carries audio
        // alongside visual/nonMedia so legacy "image + audio + file" rendering
        // is preserved. `audio` carries ALL audio tracks of the message: one
        // renders as the existing widget, several as `AudioStackView`.
        switch (visual.isEmpty, audio.isEmpty, nonMedia.isEmpty) {
        case (true, true, true):
            self.attachments = .none
        case (false, true, true):
            self.attachments = .visualGrid(visual)
        case (true, false, true):
            self.attachments = .audio(audio)
        case (true, true, false):
            self.attachments = .nonMedia(nonMedia)
        default:
            self.attachments = .mixed(visual: visual, audio: audio, nonMedia: nonMedia)
        }

        // --- Protection (éphémère / vue unique / flou) ---
        //
        // UN appel, pour les cinq modes. La règle d'échéance n'est PAS relue
        // ici : `MeeshyMessage.protection` la tient (contrat #7451 point 6), et
        // c'est ce qui permet à la Rivière et au Résumé de projeter exactement
        // la même chose sans passer par `BubbleContent`.
        //
        // L'ancienne ligne (`expiresAt.timeIntervalSinceNow > 0`) lisait
        // l'échéance calculée à l'ENVOI : un destinataire qui ouvrait la
        // conversation après coup héritait d'une horloge démarrée chez
        // quelqu'un d'autre.
        // Une vue unique OUVERTE se lit sans second voile (#7618) : la puce a
        // déjà recueilli le geste, le contenu est là pour être lu.
        let protection = message.protection()
        self.protection = message.isViewOnceRevealed ? protection.withoutViewOnce : protection
        (self.isBurning, self.deviceLayerIntegrity) = (message.isBurning, Self.displayedIntegrity(message.deviceLayerIntegrity, displaysOriginal: effective == message.content))
        self.isViewOnceRevealed = message.isViewOnceRevealed && message.holdsViewOnce
        self.exitGate = message.exitGate
        self.captureVerdict = ContentCaptureVisibility.renderedVerdict(for: message)

        // --- Other flags ---
        self.isBlurred = message.isBlurred
        self.isViewOnce = message.isViewOnce
        (self.isPinned, self.isBring) = (message.pinnedAt != nil, message.bringMark != nil)
        self.forwardAttribution = Self.resolvedForwardAttribution(of: message)
        self.editedAt = message.isEdited ? message.updatedAt : nil
        (self.editedByModerator, self.isExternal) = (message.editedByModerator, ContentOrigin.marksExternal(message: message.origin, attachments: message.attachments.map(\.origin)))
        self.isEditSaving = isEditSaving
        self.hasEditHistory = hasEditHistory

        // --- Reactions ---
        self.reactions = Self.summarizeReactions(message.reactions, currentUserId: currentUserId)

        self.meta = Self.resolveMeta(message: message, timeString: resolvedTimeString, recipientCount: recipientCount)
    }

    /// L'heure et l'accusé de la bulle, et l'instant de départ de MON envoi.
    static func resolveMeta(message: MeeshyMessage, timeString: String, recipientCount: Int) -> Meta {
        // The footer checkmark must EXACTLY represent the real state of every
        // other interlocutor. `message.deliveryStatus` is promoted to
        // delivered/read as soon as a SINGLE recipient does so — correct for a
        // 1:1 but misleading in a group. Re-resolve with the recipient count so
        // ✓✓ (delivered) / indigo ✓✓ (read) only light up once ALL recipients
        // have received / read. `recipientCount <= 1` trusts the stored status.
        return Meta(
            timeString: timeString,
            deliveryStatus: message.isMe
                ? DeliveryStatusResolver.resolve(
                    status: message.deliveryStatus,
                    deliveredCount: message.deliveredCount,
                    readCount: message.readCount,
                    recipientCount: recipientCount,
                    deliveredToAllAt: message.deliveredToAllAt,
                    readByAllAt: message.readByAllAt,
                    // Réciprocité, appliquée UNIQUEMENT ici : c'est le site
                    // d'AFFICHAGE. Les deux autres appelants du résolveur
                    // (ConversationSyncEngine, ConversationSocketHandler) sont
                    // des chemins de persistance — les gater corromprait l'état
                    // stocké, qui doit rester vrai quelle que soit la préférence.
                    // @see docs/superpowers/specs/2026-07-24-read-exactness-design.md
                    showReadReceipts: BloodConversationDirectory.shared.isTraceOpen(.read, in: message.conversationId, privacy: UserPreferencesManager.shared.privacy),
                    showDeliveryReceipts: BloodConversationDirectory.shared.isTraceOpen(.delivery, in: message.conversationId, privacy: UserPreferencesManager.shared.privacy))
                : nil,
            sendStartedAt: message.isMe ? message.createdAt : nil
        )
    }

    // MARK: - Pure helpers (testables)

    /// Le sticker que la bulle dessine, avec le PNG qui l'accompagne — `nil`
    /// quand le message n'en porte pas, ou en porte un NON rendable (ni
    /// gabarit ni emoji ni image jointe : rien à peindre). Un `stickerId` de
    /// bibliothèque seul se dessine par son PNG (#10655).
    ///
    /// Le PNG est la PREMIÈRE pièce jointe image : le composer n'en envoie
    /// qu'une, et un lecteur qui en verrait deux n'aurait aucun moyen de dire
    /// laquelle est le repli. La projection en `Picture` est faite ICI, une
    /// fois, pour que la feuille ne relise jamais `MeeshyMessageAttachment`.
    ///
    /// Une moitié réunie à sa complémentaire (`fusion`, #22858) se dessine
    /// comme le sticker ENTIER de la combinaison : ni emplacements, ni
    /// mouvement de décoration, ni sticker de bibliothèque. Le film porte tout.
    ///
    /// L'emoji se lit par `MessageSticker.displayedEmoji` (#23147) : la RÉFÉRENCE
    /// d'abord (son glyphe quand elle est un emoji), le descripteur hérité sinon.
    ///
    /// Un sticker qui porte une RÉFÉRENCE se dessine par elle (#23147), même sans
    /// image jointe ni descripteur hérité : `ref` et le prisme du lecteur passent
    /// à la feuille. Une fusion d'items de pack porte le sticker ENTIER par sa
    /// référence (`StickerFusion.fusionRef`).
    static func resolveSticker(
        _ sticker: MessageSticker?,
        attachments: [MeeshyMessageAttachment],
        fusion: StickerFusion? = nil,
        senderId: String? = nil,
        readerPrism: [String] = []
    ) -> Sticker? {
        guard let sticker = sticker?.ifWireWorthy else { return nil }
        let picture = attachments.first(where: { $0.type == .image }).map {
            Sticker.Picture(
                attachmentId: $0.id,
                fileUrl: $0.fileUrl,
                thumbnailUrl: $0.thumbnailUrl,
                thumbHash: $0.thumbHash,
                thumbnailColor: $0.thumbnailColor
            )
        }
        // #10655 — un sticker de bibliothèque envoyé du web ne porte que son `stickerId` :
        // il se dessine par son image jointe. Sans image, ni gabarit ni emoji ni référence : rien à peindre.
        guard sticker.isRenderable || picture != nil || sticker.ref != nil else { return nil }
        guard let fusion else {
            return Sticker(
                templateId: sticker.templateId,
                slots: sticker.slots,
                animation: sticker.animation,
                emoji: sticker.displayedEmoji,
                picture: picture,
                libraryStickerId: sticker.stickerId,
                ref: sticker.ref,
                readerPrism: readerPrism,
                senderId: senderId
            )
        }
        if let whole = fusion.fusionRef {
            return Sticker(
                templateId: nil,
                slots: [:],
                animation: nil,
                emoji: whole.alt,
                picture: nil,
                fusion: Sticker.Fusion(
                    halfATemplateId: fusion.combination.a,
                    halfBTemplateId: fusion.combination.b,
                    ownHalfIsA: fusion.authorAId == senderId,
                    signature: fusionSignature(fusion)
                ),
                ref: .pack(whole),
                readerPrism: readerPrism
            )
        }
        return Sticker(
            templateId: fusion.templateId,
            slots: [:],
            animation: nil,
            emoji: sticker.displayedEmoji,
            picture: picture,
            fusion: Sticker.Fusion(
                halfATemplateId: fusion.combination.a,
                halfBTemplateId: fusion.combination.b,
                ownHalfIsA: fusion.authorAId == senderId,
                signature: fusionSignature(fusion),
                whole: fusionWhole(fusion.combination.fusionItem)
            )
        )
    }

    /// L'image du sticker entier d'une fusion de créateur (#22862), telle que
    /// la table des combinaisons la sert. Elle n'est la pièce jointe d'aucun
    /// message : elle ne porte ni identifiant ni vignette.
    static func fusionWhole(_ item: StickerPackItem?) -> Sticker.Picture? {
        guard let item, !item.fileUrl.isEmpty else { return nil }
        return Sticker.Picture(
            attachmentId: "",
            fileUrl: MeeshyConfig.resolveMediaURL(item.fileUrl)?.absoluteString ?? item.fileUrl,
            thumbnailUrl: nil,
            thumbHash: nil,
            thumbnailColor: MeeshyMessageAttachment.image().thumbnailColor
        )
    }

    /// Le sticker d'un message tel que la liste le lui a posé : sa moitié, ou la
    /// fusion qui l'a réunie à sa complémentaire.
    static func resolveSticker(
        of message: MeeshyMessage,
        readerPrism: [String] = ReaderPrism.resolve(for: AuthManager.shared.currentUser)
    ) -> Sticker? {
        resolveSticker(
            message.sticker,
            attachments: message.attachments,
            fusion: message.stickerFusion,
            senderId: message.senderId,
            readerPrism: readerPrism
        )
    }

    /// Les deux auteurs d'une fusion, dans l'ordre des rôles. Sans les deux
    /// noms, pas de signature : un nom seul dirait que le sticker est à lui.
    static func fusionSignature(_ fusion: StickerFusion) -> String? {
        guard let first = fusion.authorAName, !first.isEmpty,
              let second = fusion.authorBName, !second.isEmpty else { return nil }
        return "\(first) + \(second)"
    }

    /// **La phrase d'un avis de capture** (#9617) pour CE lecteur : langue
    /// d'interface, fuseau de l'appareil, heure d'ENVOI de l'éphémère capturé.
    /// `nil` pour tout autre message — et pour un avis dont la métadonnée ne se
    /// lit pas, qui retombe sur son `content`. Partagée par les quatre modes :
    /// Bulles, Focal et Script lisent `text.raw`, la Rivière l'appelle.
    static func captureNoticeText(
        for message: Message,
        language: String? = Bundle.main.preferredLocalizations.first,
        timeZone: TimeZone = .current
    ) -> String? {
        guard message.messageSource == .system, let notice = message.captureNotice else { return nil }
        return CaptureNoticeText.compose(notice, language: language, timeZone: timeZone)
    }

    /// **La ligne d'arrivées de Meeshy Global** (#7759) dans la langue
    /// d'interface du lecteur, avec les clés `system.members.arrived.*` que la
    /// ligne de liste dit déjà. `nil` pour tout autre message — et pour une
    /// ligne dont la métadonnée ne se lit pas, qui retombe sur son `content`.
    static func arrivalsNoticeText(for message: Message, strings: ConversationPreviewStrings? = nil) -> String? {
        guard message.messageSource == .system, let notice = message.arrivalsNotice else { return nil }
        return notice.text(strings ?? ConversationPreviewCatalog.strings())
    }

    /// La phrase d'un avis système composée CHEZ LE LECTEUR depuis sa
    /// métadonnée — capture, arrivées, bascule du chiffrement, action d'un
    /// appel, trace ou réglage du fil —, ou `nil` pour retomber sur le `content`.
    /// Partagée par les quatre modes.
    static func systemNoticeText(for message: Message) -> String? {
        captureNoticeText(for: message) ?? arrivalsNoticeText(for: message) ?? encryptionSwitchNoticeText(for: message)
            ?? callActionNoticeText(for: message) ?? threadNoticeText(for: message)
    }

    /// **Une trace, une durée de vie réglée, un fond posé pour tous** (#26333),
    /// dans la langue d'interface du lecteur. `nil` pour tout autre message, et
    /// pour une métadonnée illisible, qui retombe sur son `content`.
    static func threadNoticeText(for message: Message, strings: ConversationPreviewStrings? = nil) -> String? {
        guard message.messageSource == .system, let notice = message.threadNotice else { return nil }
        return notice.text(strings ?? ConversationPreviewCatalog.strings())
    }

    /// **L'avis d'une action faite pendant un appel** (#24124) — « Karim a fait
    /// une capture d'écran de l'appel » — dans la langue d'interface du
    /// lecteur. `nil` pour tout autre message, et pour un avis dont la
    /// métadonnée ne se lit pas (action inconnue), qui retombe sur son `content`.
    static func callActionNoticeText(
        for message: Message,
        language: String? = Bundle.main.preferredLocalizations.first
    ) -> String? {
        guard message.messageSource == .system, let notice = message.callActionNotice else { return nil }
        return CallActionNoticeText.compose(notice, language: language)
    }

    /// **L'avis d'une bascule du chiffrement** (#12846, #12840) dans la langue
    /// du lecteur, composé depuis sa métadonnée : ce que le fil AFFICHE est ce
    /// que l'envoi compte pour « bascule vue », jamais le texte écrit par le
    /// serveur. `nil` pour tout autre message.
    static func encryptionSwitchNoticeText(for message: Message, strings: ConversationPreviewStrings? = nil) -> String? {
        guard message.messageSource == .system, let notice = message.encryptionSwitchNotice else { return nil }
        return notice.text(strings ?? ConversationPreviewCatalog.strings())
    }

    /// La langue que la bulle AFFICHE : le drapeau basculé par le lecteur
    /// d'abord, puis la traduction préférée, la piste audio préférée, l'original.
    static func activeLanguage(
        of message: Message,
        preferredTranslation: MessageTranslation?,
        activeDisplayLangCode: String?,
        preferredAudioLangCode: String? = nil
    ) -> String {
        activeDisplayLangCode
            ?? preferredTranslation?.targetLanguage
            ?? preferredAudioLangCode
            ?? message.originalLanguage
    }

    /// **Ce que le pied dit de la couche appareil d'un hybride** (#14369). Le
    /// sceau « vérifié » ne couvre que le texte ORIGINAL : à côté d'une
    /// traduction produite par le serveur, il mentirait — il ne s'affiche donc
    /// que sur l'original, et revient quand le lecteur bascule vers lui. Un
    /// écart, lui, se dit dans les deux cas : la traduction vient du texte servi.
    static func displayedIntegrity(_ integrity: HybridDeviceLayerIntegrity?, displaysOriginal: Bool) -> HybridDeviceLayerIntegrity? {
        guard integrity == .verified, !displaysOriginal else { return integrity }
        return nil
    }

    /// **Le texte que la bulle AFFICHE** (#11233) — le site unique que « Copier »
    /// lit, pour copier ce que le lecteur a sous les yeux : la langue du drapeau
    /// qu'il a basculé, jamais la seule traduction préférée.
    static func displayedText(
        of message: Message,
        translations: [MessageTranslation],
        preferredTranslation: MessageTranslation?,
        activeDisplayLangCode: String?
    ) -> String {
        resolveEffectiveContent(
            message: message,
            translations: translations,
            preferredTranslation: preferredTranslation,
            activeLangCode: activeLanguage(
                of: message, preferredTranslation: preferredTranslation, activeDisplayLangCode: activeDisplayLangCode
            )
        )
    }

    static func resolveEffectiveContent(
        message: Message,
        translations: [MessageTranslation] = [],
        preferredTranslation: MessageTranslation?,
        activeLangCode: String
    ) -> String {
        let active = activeLangCode.lowercased()
        if active == message.originalLanguage.lowercased() {
            return message.content
        }
        if let direct = translations.first(where: { $0.targetLanguage.lowercased() == active }) {
            return direct.translatedContent
        }
        if let pref = preferredTranslation,
           pref.targetLanguage.lowercased() == active {
            return pref.translatedContent
        }
        // Prisme rule #1 — no translation matches the active language, which means
        // the content is already in that language (or no translation exists for it):
        // return the ORIGINAL. Never fall back to the preferred-language translation,
        // which would show content in a language the user did not select.
        // Source: apps/ios/CLAUDE.md "Régles critiques du Prisme".
        return message.content
    }

    static func buildAvailableFlags(
        activeLang: String,
        originalLang: String,
        preferredLang: String?,
        regional: String?,
        custom: String?,
        // 4th axis of the Prisme étendu — gated identically to
        // `regional`/`custom`: only surfaced when a translation (text or
        // audio) actually exists for it. Never supplants the first 3 axes.
        deviceLocale: String? = nil,
        translations: [MessageTranslation],
        translatedAudios: [MessageTranslatedAudio]
    ) -> [String] {
        let hasTranslation: (String) -> Bool = { code in
            translations.contains(where: { $0.targetLanguage.lowercased() == code })
            || translatedAudios.contains(where: { $0.targetLanguage.lowercased() == code })
        }
        var all: [String] = [originalLang]
        var seen: Set<String> = [originalLang]
        if let p = preferredLang, !seen.contains(p) {
            all.append(p); seen.insert(p)
        }
        if let r = regional, !seen.contains(r), hasTranslation(r) {
            all.append(r); seen.insert(r)
        }
        if let c = custom, !seen.contains(c), hasTranslation(c) {
            all.append(c); seen.insert(c)
        }
        if let d = deviceLocale, !seen.contains(d), hasTranslation(d) {
            all.append(d); seen.insert(d)
        }
        return all.filter { $0 != activeLang }
    }

    /// Aggregates raw reactions into stable-ordered summaries.
    ///
    /// Tri stable garanti : chaque emoji est positionne selon sa PLUS ANCIENNE
    /// `createdAt` parmi les reactions de cet emoji. Ainsi, meme si le backend
    /// renvoie `message.reactions` dans un ordre different apres un socket
    /// update (re-sync, edit, etc.), l'ordre d'affichage reste celui de la
    /// premiere apparition chronologique reelle. C'est la condition pour que
    /// les pills ne "dansent" pas pendant que l'utilisateur scroll ou
    /// manipule la bulle.
    static func summarizeReactions(
        _ reactions: [MeeshyReaction],
        currentUserId: String
    ) -> [MeeshyReactionSummary] {
        var emojiData: [String: (count: Int, includesMe: Bool, firstSeen: Date)] = [:]
        for reaction in reactions {
            let isMe = reaction.participantId == currentUserId
            if var existing = emojiData[reaction.emoji] {
                existing.count += 1
                existing.includesMe = existing.includesMe || isMe
                if reaction.createdAt < existing.firstSeen {
                    existing.firstSeen = reaction.createdAt
                }
                emojiData[reaction.emoji] = existing
            } else {
                emojiData[reaction.emoji] = (count: 1, includesMe: isMe, firstSeen: reaction.createdAt)
            }
        }
        // Tri primaire par `firstSeen` asc ; tie-break par emoji pour stabilite
        // totale si deux emojis ont exactement la meme date (cas de double-tap).
        return emojiData
            .map { (emoji: $0.key, data: $0.value) }
            .sorted { lhs, rhs in
                if lhs.data.firstSeen == rhs.data.firstSeen {
                    return lhs.emoji < rhs.emoji
                }
                return lhs.data.firstSeen < rhs.data.firstSeen
            }
            .map { entry in
                MeeshyReactionSummary(
                    emoji: entry.emoji,
                    count: entry.data.count,
                    includesMe: entry.data.includesMe
                )
            }
    }

    /// **Le site UNIQUE où l'attribution d'un transfert se tranche** (#5058).
    ///
    /// `forwardedFromId` dit QUE le message est un transfert ;
    /// `ForwardBadgePolicy` dit QUI a le droit d'être nommé — un groupe au
    /// moins public, l'auteur en tête-à-tête, personne sinon. Les deux
    /// doivent être lus ENSEMBLE : une référence absente sur un transfert
    /// avéré rend `.anonymous`, qui est un badge, pas une absence de badge.
    static func resolvedForwardAttribution(of message: MeeshyMessage) -> ForwardAttribution? {
        message.forwardedFromId == nil ? nil : ForwardBadgePolicy.attribution(for: message.forwardedFrom)
    }

    /// Le verdict « emoji seul » d'un message, site UNIQUE : la bulle, Focal,
    /// Script et la Rivière (#10637) lisent la même taille, aucune ne la recalcule.
    /// Un lieu ou une pièce jointe compte comme un contenu : la bulle qui
    /// l'héberge reste une bulle.
    static func emojiOnlyResult(of message: MeeshyMessage) -> EmojiDetector.EmojiOnlyResult {
        guard !message.content.isEmpty,
              message.attachments.isEmpty,
              message.location == nil, message.messageType != .poll else {
            return .notEmojiOnly
        }
        return EmojiDetector.analyze(message.content)
    }

    /// Call notice (rich call-summary system message). When a system message carries structured call
    /// metadata, resolve the per-viewer direction now (outgoing iff the current user initiated) so the leaf
    /// view stays primitive. Absent metadata (legacy summaries) → nil, and the `.system` path falls back to
    /// the plain centered notice.
    static func resolveCallNotice(message: MeeshyMessage, currentUserId: String, timeString: String) -> CallNotice? {
        guard message.messageSource == .system, let summary = message.callSummary else { return nil }
        return CallNotice(
            summary: summary,
            isOutgoing: summary.isOutgoing(currentUserId: currentUserId),
            viewerId: currentUserId,
            fallbackText: message.content,
            timeString: timeString,
            timestamp: message.createdAt,
            recording: CallRecording.from(message.attachments)
        )
    }
}
