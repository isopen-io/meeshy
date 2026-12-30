import Foundation

// MARK: - Conversion helpers

private func thumbnailColorForMime(_ mimeType: String?) -> String {
    // Defers to `AttachmentKind.hexTintColor` — the single source of truth
    // for attachment palette. Used by the feed thumbnail generator.
    AttachmentKind(mimeType: mimeType ?? "").hexTintColor
}

extension APIPostMedia {
    /// Single source of truth `APIPostMedia → FeedMedia` mapping, shared by post
    /// media, repost media AND comment media. Carries the full Prisme Linguistique
    /// payload (transcription + per-language TTS variants) so a comment's inline
    /// media plays + switches language exactly like a message bubble or a reel.
    public func toFeedMedia() -> FeedMedia {
        let transcription: MessageTranscription? = self.transcription.map { t in
            let segments: [MessageTranscriptionSegment] = (t.segments ?? []).map { seg in
                MessageTranscriptionSegment(
                    text: seg.text,
                    startTime: seg.startTime,
                    endTime: seg.endTime,
                    speakerId: seg.speakerId
                )
            }
            return MessageTranscription(
                attachmentId: id,
                text: t.resolvedText,
                language: t.language ?? "und",
                confidence: t.confidence,
                durationMs: t.durationMs,
                segments: segments,
                speakerCount: t.speakerCount
            )
        }
        let translatedAudios: [MessageTranslatedAudio] = (translations ?? [:]).compactMap { (lang, trans) in
            guard let url = trans.url, !url.isEmpty else { return nil }
            let segments = (trans.segments ?? []).map {
                MessageTranscriptionSegment(
                    text: $0.text,
                    startTime: $0.startTime,
                    endTime: $0.endTime,
                    speakerId: $0.speakerId
                )
            }
            return MessageTranslatedAudio(
                id: "\(id)_\(lang)",
                attachmentId: id,
                targetLanguage: lang,
                url: url,
                transcription: trans.transcription ?? "",
                durationMs: trans.durationMs ?? 0,
                format: trans.format ?? "mp3",
                cloned: trans.cloned ?? false,
                quality: trans.quality ?? 0,
                voiceModelId: trans.voiceModelId,
                ttsModel: trans.ttsModel ?? "xtts",
                segments: segments
            )
        }
        // Aplatit `captionTranslations` (carte → objet riche) en `langue → texte` —
        // la forme qu'attend `PrismTranslationResolver`, même dialecte que
        // `MeeshyConversation.lastMessageTranslations`. Une traduction VIDE
        // n'en est pas une (règle #3 du Prisme) : elle est sautée ici, jamais
        // portée jusqu'au résolveur.
        let flatCaptionTranslations: [String: String]? = captionTranslations.map { entries in
            entries.reduce(into: [String: String]()) { acc, pair in
                guard !pair.value.text.isEmpty else { return }
                acc[pair.key] = pair.value.text
            }
        }
        return FeedMedia(
            id: id, type: mediaType, url: fileUrl,
            thumbnailUrl: thumbnailUrl, thumbHash: thumbHash,
            thumbnailColor: thumbnailColorForMime(mimeType),
            width: width, height: height,
            duration: duration.map { $0 / 1000 },
            fileName: originalName ?? fileName,
            fileSize: fileSize.map { MediaFormat.bytes(Int64($0)) },
            caption: caption,
            alt: alt,
            captionLanguage: captionLanguage,
            captionTranslations: flatCaptionTranslations,
            transcription: transcription,
            translatedAudios: translatedAudios,
            imageVariants: imageVariants,
            mimeType: mimeType,
            byteCount: fileSize,
            audioKind: audioKind
        )
    }
}

extension APIPost {
    /// Ce post appartient-il au TRAY (stories/statuts) plutot qu'a un FIL ?
    ///
    /// Le serveur partage deja ses lectures ainsi — `getFeed` et `getUserPosts`
    /// servent `[POST, REEL]`, `getStories` sert `STORY` — mais le broadcast
    /// `post:reposted` n'est PAS type : contrairement a la creation, qui
    /// aiguille vers `story:created` / `status:created` / `post:created` selon
    /// le type, le repost part toujours sur le canal des posts avec sa charge
    /// utile telle quelle. Une story repostee entrait donc dans le fil en
    /// direct tout en vivant dans le tray — le meme contenu se voyait aux deux
    /// endroits, jusqu'au rafraichissement qui le retirait du fil.
    ///
    /// La source de ces reposts types STORY est tarie cote serveur (un repost
    /// nait POST, `PostService.repostPost`), mais une
    /// surface n'a pas a faire confiance au type de ce qu'on lui pousse.
    ///
    /// Formule par EXCLUSION, et non par liste blanche : `type` est un
    /// `String?`, donc une valeur hors nomenclature est representable — une
    /// liste blanche la ferait disparaitre en silence de toutes les surfaces.
    /// Miroir web : `feedServesType` dans `use-post-socket-cache-sync.ts`.
    public var belongsToStoryTray: Bool {
        guard let type else { return false }
        return ["STORY", "STATUS"].contains(type.uppercased())
    }

    public func toFeedPost(userLanguage: String? = nil, preferredLanguages: [String] = []) -> FeedPost {
        let langs = preferredLanguages.isEmpty ? (userLanguage.map { [$0] } ?? []) : preferredLanguages

        let feedMedia: [FeedMedia] = (media ?? []).map { $0.toFeedMedia() }

        let feedComments = Self.feedComments(comments, preferredLanguages: langs)

        let repost: RepostContent? = repostOf?.toRepostContent(preferredLanguages: langs)

        let postTranslations: [String: PostTranslation]? = translations?.mapValues { entry in
            PostTranslation(text: entry.text, translationModel: entry.translationModel, confidenceScore: entry.confidenceScore)
        }
        let postTranslatedContent: String? = Self.resolveTranslation(
            translations: translations, originalLanguage: originalLanguage, preferredLanguages: langs
        )

        if let username = author.username {
            UserDisplayNameCache.shared.track(username: username, displayName: author.name)
        }

        var feedPost = FeedPost(id: id, author: author.name, authorId: author.id,
                        authorUsername: author.username,
                        authorAvatarURL: author.avatar,
                        type: type, content: content ?? "",
                        timestamp: createdAt, likes: likeCount ?? 0,
                        comments: feedComments, commentCount: commentCount ?? feedComments.count,
                        repost: repost, repostAuthor: repostOf != nil ? author.name : nil,
                        isQuote: isQuote ?? false,
                        media: feedMedia,
                        originalLanguage: originalLanguage, translations: postTranslations, translatedContent: postTranslatedContent)
        feedPost.isLiked = isLikedByMe ?? false
        feedPost.isBookmarkedByMe = isBookmarkedByMe ?? false
        feedPost.isRepostedByMe = isRepostedByMe ?? false
        feedPost.isRepostSourceUnavailable = repostOf == nil && !(repostOfId ?? "").isEmpty
        // Map the three remaining server-issued counters. The init signature
        // doesn't expose them (kept stable for legacy callers), so we set
        // them post-construction. Missing fields default to 0 — which is
        // honest for pre-migration backends.
        feedPost.repostCount = repostCount ?? 0
        feedPost.bookmarkCount = bookmarkCount ?? 0
        feedPost.shareCount = shareCount ?? 0
        feedPost.viewCount = viewCount ?? 0
        feedPost.postOpenCount = postOpenCount ?? 0
        feedPost.impressionCount = impressionCount ?? 0
        feedPost.anonymousViewCount = anonymousViewCount
        feedPost.uniqueViewCount = uniqueViewCount
        feedPost.anonymousUniqueViewCount = anonymousUniqueViewCount
        feedPost.qualifiedViewCount = qualifiedViewCount ?? 0
        feedPost.playCount = playCount ?? 0
        // Story canvas + legacy audio (top-level story posts). The init keeps a
        // stable signature, so we set these post-construction like the counters.
        feedPost.storyEffects = storyEffects
        feedPost.storyEffectsUndecodable = storyEffectsUndecodable
        feedPost.audioUrl = audioUrl
        // Lieu partagé — décodé sur APIPost depuis toujours, mais jeté ici
        // jusqu'au 2026-07-30 : aucun post du feed ne portait sa position.
        feedPost.location = location
        // Outbound-link tracking map (runtime-only, like the counters above).
        feedPost.trackedLinkMap = trackedLinkMap
        feedPost.mentions = mentions
        // Audience : sans ce hissage, la sheet d'édition rouvrirait toujours
        // sur « Public » et un post en ONLY perdrait ses destinataires.
        feedPost.visibility = visibility
        feedPost.visibilityUserIds = visibilityUserIds
        feedPost.viewerPoints = viewerPoints
        feedPost.authorRing = author.avatarRing
        feedPost.commentsDisabled = commentsDisabled ?? false
        feedPost.allowKeeping = allowKeeping ?? false
        feedPost.copiesEphemeralSource = copiesEphemeralSource
        return feedPost
    }

    /// Les commentaires embarqués, résolus par le Prisme du lecteur.
    private static func feedComments(_ comments: [APIPostComment]?, preferredLanguages langs: [String]) -> [FeedComment] {
        (comments ?? []).map { c in
            let commentTranslatedContent: String? = Self.resolveTranslation(
                translations: c.translations, originalLanguage: c.originalLanguage, preferredLanguages: langs
            )
            if let username = c.author.username {
                UserDisplayNameCache.shared.track(username: username, displayName: c.author.name)
            }
            var comment = FeedComment(id: c.id, author: c.author.name, authorId: c.author.id,
                        authorUsername: c.author.username,
                        authorAvatarURL: c.author.avatar,
                        content: c.content,
                        timestamp: c.createdAt, likes: c.likeCount ?? 0, replies: c.replyCount ?? 0,
                        parentId: c.parentId, effectFlags: c.effectFlags ?? 0,
                        originalLanguage: c.originalLanguage, translatedContent: commentTranslatedContent,
                        translations: c.translations?.mapValues { entry in
                            PostTranslation(text: entry.text, translationModel: entry.translationModel,
                                            confidenceScore: entry.confidenceScore)
                        },
                        currentUserReactions: c.currentUserReactions,
                        media: (c.media ?? []).map { $0.toFeedMedia() },
                        location: c.location,
                        quotedMedia: c.quotedCitation,
                        trackedLinkMap: c.trackedLinkMap,
                        sticker: c.postedSticker)
            comment.authorRing = c.author.avatarRing
            comment.reactionSummary = c.reactionSummary
            return comment
        }
    }

    /// Prisme Linguistique resolution: walk preferred languages in order.
    /// If original is already in a preferred language, return nil (no translation needed).
    /// Internal (pas private) : `PostRecord.toFeedPost` réutilise la MÊME
    /// règle — jamais de résolution de langue dupliquée (stores-05).
    ///
    /// Projection de `PrismTranslationResolver`. La boucle vivait ici, et elle
    /// rapprochait les codes par un `.lowercased()` BRUT là où la SSOT canonise
    /// (`MeeshyUser.normalizeLanguageForDedup` : casse repliée ET région
    /// strippée). Un lecteur dont le rang 4 est la locale appareil `"en-US"`
    /// ne rencontrait donc jamais une clé `"en"` — la traduction existait, le
    /// post restait dans la langue de l'auteur, et cela ressemblait à une
    /// traduction absente.
    static func resolveTranslation(
        translations: [String: APIPostTranslationEntry]?,
        originalLanguage: String?,
        preferredLanguages: [String]
    ) -> String? {
        guard let translations, !translations.isEmpty else { return nil }
        return PrismTranslationResolver.resolve(
            originalLanguage: originalLanguage,
            candidates: translations.map { PrismCandidate(language: $0.key, value: $0.value.text) },
            preferredLanguages: preferredLanguages
        )?.text
    }
}

extension APIRepostOf {
    /// Conversion partagée `APIRepostOf` → `RepostContent` — utilisée par
    /// `APIPost.toFeedPost` (réseau) ET `PostRecord.toFeedPost` (cache GRDB,
    /// stores-05) : une seule projection, pas deux qui divergent.
    func toRepostContent(preferredLanguages: [String] = []) -> RepostContent {
        let repostMedia: [FeedMedia] = (media ?? []).map { m in
            FeedMedia(
                id: m.id, type: m.mediaType, url: m.fileUrl,
                thumbnailUrl: m.thumbnailUrl, thumbHash: m.thumbHash,
                thumbnailColor: thumbnailColorForMime(m.mimeType),
                width: m.width, height: m.height,
                duration: m.duration.map { $0 / 1000 },
                fileName: m.originalName ?? m.fileName,
                fileSize: m.fileSize.map { MediaFormat.bytes(Int64($0)) },
                mimeType: m.mimeType,
                byteCount: m.fileSize,
                audioKind: m.audioKind
            )
        }
        let repostTranslations: [String: PostTranslation]? = translations?.mapValues { entry in
            PostTranslation(text: entry.text, translationModel: entry.translationModel, confidenceScore: entry.confidenceScore)
        }
        var repost = RepostContent(id: id, author: author.name, authorId: author.id,
                             authorUsername: author.username,
                             authorAvatarURL: author.avatar,
                             content: content ?? "",
                             timestamp: createdAt, likes: likeCount ?? 0,
                             isQuote: isQuote ?? false,
                             type: type,
                             originalLanguage: originalLanguage,
                             audioUrl: audioUrl,
                             moodEmoji: moodEmoji,
                             storyEffects: storyEffects,
                             media: repostMedia,
                             translations: repostTranslations,
                             originalRepostOfId: originalRepostOfId,
                             visibility: nil,
                             expiresAt: nil,
                             location: location,
                             mentions: mentions)
        repost.authorRing = author.avatarRing
        repost.commentsDisabled = commentsDisabled ?? false
        repost.allowKeeping = allowKeeping ?? false
        repost.copiesEphemeralSource = copiesEphemeralSource ?? false
        return repost.resolved(preferredLanguages: preferredLanguages)
    }
}
