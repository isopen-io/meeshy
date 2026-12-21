import SwiftUI
import Foundation
import MeeshySDK
/// **La piste servie d'un audio SOCIAL — la projection de la loi du fil vers le
/// feed** (#4926).
///
/// ## Ce que ce type ajoute, et ce qu'il ne refait pas
///
/// Il ne résout RIEN lui-même : `AudioTrackLanguageResolver` est la loi, et le
/// témoin `test_laProjection_neReecritPasLaLoi` interdit qu'une boucle « pour
/// aller plus vite » vienne s'écrire ici. C'est la RÉÉCRITURE, pas l'appel
/// manquant, qui a produit trois familles de Prisme divergentes en trois cycles
/// (§ Prisme du `CLAUDE.md` racine).
///
/// Ce qu'il ajoute tient en trois choses, dont aucune n'existait :
///
/// 1. **La lecture du prisme du LECTEUR** — `ConversationLanguagePreferences`
///    sur l'utilisateur courant. Sans elle, les cinq surfaces recopiaient la
///    même ligne, ou, comme mesuré le 2026-09-02, ne la recopiaient pas du tout.
/// 2. **La sentinelle du plein écran.** `AudioFullscreenView` porte son état en
///    `String` avec `"orig"` pour « piste originale », là où la loi rend
///    `String?`. Cette conversion était écrite en dur —
///    `@State private var selectedLanguage: String = "orig"` — et rien ne la
///    recalculait : c'ÉTAIT le défaut, pas un détail de représentation.
/// 3. **La liste des surfaces** (`SocialAudioSurface`), qui donne au témoin de
///    quoi tomber quand une sixième naît.
///
/// ## La règle qu'elle ne doit pas casser
///
/// > **La piste est élue par la langue du TEXTE SERVI, jamais par une descente
/// > indépendante** (§ cycle 128 du `CLAUDE.md` racine).
///
/// Sur ces surfaces, le texte servi EST la transcription, et
/// `AudioPlayerView.initialTranscriptionLanguage` amorce les deux d'un seul
/// paramètre — c'est ce qui rend la règle structurelle ici plutôt que promise :
/// il n'y a qu'une valeur, donc il ne peut pas y avoir deux descentes.
nonisolated enum SocialAudioTrack {

    /// La valeur que `AudioFullscreenView` emploie pour « piste originale ».
    /// Déclarée ici parce que c'est ici qu'on la produit ; la vue ne doit plus
    /// l'écrire en littéral.
    static let originalSentinel = "orig"

    /// La langue de la piste servie — `nil` ⇒ l'ORIGINAL.
    ///
    /// `nil` n'est pas un échec : c'est le verdict juste quand aucune langue du
    /// prisme n'est servie par une piste, ou quand la langue d'origine gagne à
    /// son rang. Ne JAMAIS y substituer `translatedAudios.first` — règle 1 du
    /// Prisme.
    static func language(
        manualOverride: String? = nil,
        originalLanguage: String,
        preferredLanguages: [String],
        translatedAudios: [MessageTranslatedAudio]
    ) -> String? {
        AudioTrackLanguageResolver.resolve(
            manualOverride: manualOverride,
            originalLanguage: originalLanguage,
            preferredLanguages: preferredLanguages,
            translatedAudios: translatedAudios
        )
    }

    /// **La langue d'ORIGINE d'un audio social — et ce n'est PAS celle de son
    /// porteur.**
    ///
    /// La tentation est d'écrire `post.originalLanguage`, et c'est ce que fait
    /// `AudioFullscreenItem.fromFeed(originalLanguage:)`. C'est faux d'un cran :
    /// `FeedPost.originalLanguage` est la langue du TEXTE du post, et rien
    /// n'oblige un vocal espagnol à voyager sous une légende espagnole. La
    /// langue que la règle 3 du Prisme fait concourir à son rang est celle de
    /// la PISTE, pas celle de la prose qui l'accompagne.
    ///
    /// `MessageTranscription.language` est cette langue-là : ce que Whisper a
    /// DÉTECTÉ dans l'audio. Elle prime donc, et le porteur n'est qu'un repli —
    /// utile parce qu'une transcription peut manquer (audio non encore
    /// transcrit), auquel cas il n'y a de toute façon aucune piste traduite et
    /// l'élection rend `nil`.
    ///
    /// > **Cette règle n'est pas neuve : elle est écrite, juste, et appliquée à
    /// > UN seul endroit** — `ReelPageView.metaOriginalLanguage`
    /// > (`ReelsPlayerView.swift`), qui fait exactement
    /// > `audioMedia.transcription?.language ?? reel.originalLanguage`. Le réel
    /// > est le PRÉCÉDENT, pas le retardataire ; ce lot ne l'invente pas, il le
    /// > sort de la vue où il était enfermé pour que les quatre autres surfaces
    /// > y aient accès. Une bonne règle écrite dans un corps de vue est une
    /// > règle que personne d'autre ne peut appliquer.
    ///
    /// **Le repli est INATTEIGNABLE dans le cas nominal, et c'est un invariant de
    /// PIPELINE — pas un invariant de type.** Sans transcription il n'y a pas de
    /// piste traduite (les pistes sont le produit de transcription → traduction
    /// → TTS), et `AudioTrackLanguageResolver` sort sur « aucune piste » AVANT
    /// de regarder la langue d'origine. Mais `FeedMedia.transcription` et
    /// `FeedMedia.translatedAudios` sont deux champs INDÉPENDANTS du fil : une
    /// projection partielle rouvrirait la fenêtre. Dans cette fenêtre, `""`
    /// rendrait le même verdict que le porteur — le repli n'est donc jamais
    /// pire que son absence, et la direction de l'erreur reste réparable d'un
    /// tap sur la puce de langue. Épinglé par
    /// `test_sansPisteTraduite_laLangueDorigine_nAaucunEffet`.
    ///
    /// La chaîne VIDE en dernier ressort n'est pas un repli fabriqué : elle dit
    /// « aucune langue d'origine connue », et `AudioTrackLanguageResolver` la
    /// traite exactement comme telle — elle ne matche aucun rang du prisme,
    /// donc l'origine ne gagne nulle part, donc la première piste servie gagne.
    /// C'est le comportement juste : sans savoir dans quelle langue on parle, on
    /// ne peut pas décider que le lecteur la comprend déjà.
    static func originalLanguage(
        transcription: MessageTranscription?,
        carrier: String?
    ) -> String {
        for candidat in [transcription?.language, carrier] {
            let propre = (candidat ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !propre.isEmpty { return propre }
        }
        return ""
    }

    /// La même élection, dans la forme que le plein écran manipule.
    static func fullscreenSelection(
        manualOverride: String? = nil,
        originalLanguage: String,
        preferredLanguages: [String],
        translatedAudios: [MessageTranslatedAudio]
    ) -> String {
        language(
            manualOverride: manualOverride,
            originalLanguage: originalLanguage,
            preferredLanguages: preferredLanguages,
            translatedAudios: translatedAudios
        ) ?? originalSentinel
    }
}

extension SocialAudioTrack {

    /// **Le prisme du LECTEUR**, lu là où le fil le lit déjà
    /// (`ThemedMessageBubble` : `ConversationLanguagePreferences(user:).resolved`).
    ///
    /// Le nom du type dit « Conversation » et c'est un reste d'histoire : ce
    /// qu'il calcule est l'ordre `systemLanguage > regionalLanguage >
    /// customDestinationLanguage > deviceLocale`, qui n'a rien de propre au fil.
    /// En introduire une seconde lecture ici ferait diverger deux prismes pour
    /// un seul lecteur.
    @MainActor
    static func readerLanguages() -> [String] {
        ConversationLanguagePreferences(user: AuthManager.shared.currentUser).resolved
    }

    /// **L'élection à l'OUVERTURE du plein écran audio** (#4926).
    ///
    /// `AudioFullscreenView.selectedLanguage` naissait sur le littéral `"orig"`
    /// et rien ne le recalculait : les seules écritures étaient le tap de
    /// l'utilisateur sur une puce de langue. Le plein écran d'un vocal s'ouvrait
    /// donc TOUJOURS sur l'original, avec les pistes traduites affichées juste
    /// en dessous — présentes, listées, jamais servies.
    ///
    /// L'élection appartient à l'`init` et non à un `.onAppear` : ce dernier
    /// ferait démarrer la lecture sur l'original avant de basculer, donc rendrait
    /// une image dans la mauvaise langue.
    ///
    /// Elle lit `item.translatedAudios` et non la propriété calculée qui fusionne
    /// les pistes arrivées par socket : à l'`init`, celles-là n'existent pas
    /// encore, et quand elles arrivent c'est APRÈS un geste explicite de
    /// l'utilisateur dans la feuille de traduction — le choix lui appartient
    /// déjà.
    ///
    /// Nommée ICI plutôt qu'écrite au site d'appel : `AudioFullscreenView` est
    /// hors budget de taille, et le POURQUOI d'une règle appartient de toute
    /// façon à la règle, jamais à ce qui l'invoque.
    @MainActor
    static func openingSelection(for item: AudioFullscreenSource) -> String {
        fullscreenSelection(
            originalLanguage: originalLanguage(
                transcription: item.transcription,
                carrier: item.originalLanguage
            ),
            preferredLanguages: readerLanguages(),
            translatedAudios: item.translatedAudios
        )
    }

    /// L'élection prête à poser sur `AudioPlayerView.initialTranscriptionLanguage`,
    /// pour une surface sociale qui n'a pas d'autre source que l'utilisateur
    /// courant.
    @MainActor
    static func servedLanguage(
        originalLanguage: String,
        translatedAudios: [MessageTranslatedAudio]
    ) -> String? {
        language(
            originalLanguage: originalLanguage,
            preferredLanguages: readerLanguages(),
            translatedAudios: translatedAudios
        )
    }
}

/// **La piste qu'on ENTEND pour une langue élue** (#24125).
///
/// `language(…)` dit QUELLE langue sert le texte ; ce type dit quel FICHIER la
/// parle. Sans lui, un commentaire vocal mettait en file `attachment.fileUrl`
/// quoi qu'il arrive : la puce de langue changeait la transcription, la voix
/// restait l'originale, et le karaoké surlignait un texte français au rythme
/// d'une voix espagnole.
///
/// Une langue SANS piste retombe sur l'original, exactement comme la langue
/// d'origine elle-même (`AudioTrackLanguageResolver.url(for:)`).
nonisolated struct SocialAudioServedTrack: Equatable {
    let url: String
    /// `nil` ⇒ l'original.
    let language: String?

    var isTranslated: Bool { language != nil }

    static func of(
        language: String?,
        translatedAudios: [MessageTranslatedAudio],
        originalURL: String
    ) -> SocialAudioServedTrack {
        let wanted = (language ?? "").lowercased()
        guard !wanted.isEmpty, wanted != SocialAudioTrack.originalSentinel,
              let track = translatedAudios.first(where: { $0.targetLanguage.lowercased() == wanted && !$0.url.isEmpty })
        else { return SocialAudioServedTrack(url: originalURL, language: nil) }
        return SocialAudioServedTrack(url: track.url, language: track.targetLanguage)
    }
}

/// **Ce qu'un vocal social ENTEND et ce qu'il AFFICHE, sous une seule valeur**
/// (#24125).
///
/// Les trois surfaces qui montent un vocal social — un commentaire, la carte
/// d'un post, le détail d'un post — mettaient en file `attachment.fileUrl`
/// quoi qu'il arrive, et ne passaient aucun `externalLanguage` au lecteur.
/// Toucher un drapeau changeait donc la transcription et laissait la voix dans
/// la langue de l'auteur ; le karaoké surlignait un texte français au rythme
/// d'une voix espagnole.
///
/// Ce type tient les trois choses ensemble, pour un média :
/// - la langue SERVIE — le choix de l'utilisateur s'il en a fait un, sinon
///   l'élection du Prisme (`SocialAudioTrack.servedLanguage`) ;
/// - la PISTE qui parle cette langue (`SocialAudioServedTrack`), que la file
///   du coordinateur reçoit ;
/// - le `Binding` du drapeau, qui pose le choix ET fait basculer la lecture en
///   cours quand c'est CE média qui joue.
///
/// Les choix vivent chez l'hôte, dans un dictionnaire par id de média : un
/// post peut porter plusieurs vocaux, chacun avec sa langue.
@MainActor
struct SocialVoiceSelection {
    let media: FeedMedia
    /// Langue d'origine du PORTEUR (commentaire, post, repost cité) — repli du
    /// Prisme quand la transcription n'est pas encore revenue (#4926).
    let carrierOriginalLanguage: String?
    let choices: Binding<[String: String]>

    /// L'élection du Prisme, sans tenir compte d'un choix.
    var electedLanguage: String? {
        SocialAudioTrack.servedLanguage(
            originalLanguage: SocialAudioTrack.originalLanguage(
                transcription: media.transcription,
                carrier: carrierOriginalLanguage
            ),
            translatedAudios: media.translatedAudios
        )
    }

    /// La langue servie : le choix s'il existe, sinon l'élection.
    var servedLanguage: String? {
        choices.wrappedValue[media.id] ?? electedLanguage
    }

    /// La piste que la voix joue pour la langue servie.
    var track: SocialAudioServedTrack {
        track(for: servedLanguage)
    }

    /// Le `Binding` à passer en `externalLanguage` : le drapeau touché pose le
    /// choix, et la lecture EN COURS de ce média bascule sur sa piste.
    var language: Binding<String?> {
        Binding(
            get: { servedLanguage },
            set: { code in
                let chosen = code ?? SocialAudioTrack.originalSentinel
                choices.wrappedValue[media.id] = chosen
                follow(track(for: chosen))
            }
        )
    }

    /// Ce que le coordinateur met en file : la piste de la langue SERVIE,
    /// jamais l'original par défaut.
    func queued(
        entityId: String,
        senderName: String,
        senderAvatarURL: String?,
        receivedAt: Date
    ) -> QueuedAudio {
        let served = track
        return QueuedAudio(
            attachmentId: media.id,
            messageId: entityId,
            conversationId: entityId,
            fileUrl: served.url,
            durationMs: media.toMessageAttachment().duration ?? 0,
            senderName: senderName,
            senderAvatarURL: senderAvatarURL,
            receivedAt: receivedAt,
            trackLanguage: served.language,
            isTranslatedTrack: served.isTranslated,
            playsOverMedia: true
        )
    }

    private func track(for language: String?) -> SocialAudioServedTrack {
        SocialAudioServedTrack.of(
            language: language,
            translatedAudios: media.translatedAudios,
            originalURL: media.toMessageAttachment().fileUrl
        )
    }

    /// Muet quand le coordinateur joue autre chose : la piste sera prise au
    /// prochain play, par `queued(…)`.
    private func follow(_ served: SocialAudioServedTrack) {
        let coordinator = ConversationAudioCoordinator.shared
        guard coordinator.activeContext?.attachmentId == media.id else { return }
        coordinator.syncActiveTrack(urlString: served.url, language: served.language, isTranslated: served.isTranslated)
    }
}
