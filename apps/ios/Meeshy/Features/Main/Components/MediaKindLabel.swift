import Foundation
import MeeshySDK

/// **SOURCE UNIQUE de l'étiquette humaine d'un média.**
///
/// Le dépôt portait la même arithmétique de libellés à **huit** endroits, sur
/// **deux** familles de clés au contenu identique (`attachment.kind.*` et
/// `attachment.label.*`), dont **deux** copies en français gravé — invisibles
/// pour `FrenchDefaultValueRatchetTests`, qui n'inspecte que les appels
/// `String(localized:defaultValue:)` : une chaîne française qui n'est jamais
/// devenue une clé ne franchit jamais son extracteur.
///
/// Deux REGISTRES, parce que deux surfaces différentes :
///
/// | registre | forme | où |
/// |---|---|---|
/// | ``name(_:bundle:locale:)`` | « Photo », « Vidéo » | une **icône** double déjà le texte (tuile, puce, bouton de défilement) |
/// | ``summary(_:bundle:locale:)`` | « 📷 Photo », « 🎥 Vidéo » | un **aperçu** seul en ligne (liste, citation, message épinglé) |
///
/// Un aperçu porte son emoji parce qu'aucune icône ne l'accompagne ; une
/// étiquette compacte ne le porte pas parce qu'elle en aurait deux.
///
/// `nonisolated` au niveau du type : la cible app compile sous
/// `SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor`, le bundle de tests non.
nonisolated enum MediaKindLabel {

    /// Les cinq natures de média du dépôt — l'image EXACTE de
    /// `MessageAttachment.AttachmentType`, sans cas fourre-tout : un `default:`
    /// est ce qui a laissé une citation de lieu s'annoncer « 📎 Piece jointe »
    /// pendant que la même donnée, dans la liste, disait « 📍 Position ».
    enum Kind: String, CaseIterable, Sendable {
        case photo, video, audio, file, location
    }

    // MARK: - Registre COMPACT

    /// Étiquette NUE de la nature du média, pour une surface où une icône ou
    /// une vignette porte déjà le sens visuel.
    static func name(_ kind: Kind,
                     bundle: Bundle = .main,
                     locale: Locale = .current) -> String {
        switch kind {
        case .photo:
            return String(localized: "attachment.label.photo", defaultValue: "Photo", bundle: bundle, locale: locale)
        case .video:
            return String(localized: "attachment.label.video", defaultValue: "Vidéo", bundle: bundle, locale: locale)
        case .audio:
            return String(localized: "attachment.label.audio", defaultValue: "Audio", bundle: bundle, locale: locale)
        case .file:
            return String(localized: "attachment.label.file", defaultValue: "Fichier", bundle: bundle, locale: locale)
        case .location:
            return String(localized: "attachment.label.location", defaultValue: "Position", bundle: bundle, locale: locale)
        }
    }

    /// Le nom d'un message vocal, SANS emoji, pour une surface qui le pose en
    /// TITRE à côté de son propre glyphe — l'îlot dynamique et l'activité en
    /// direct d'un vocal en lecture (#9783). Même mot que ``summary(_:bundle:locale:)``
    /// pour `.audio`, sans l'emoji qu'une icône double déjà.
    static func voiceMessageTitle(bundle: Bundle = .main, locale: Locale = .current) -> String {
        String(localized: "liveActivity.playback.voiceMessage", defaultValue: "Message vocal", bundle: bundle, locale: locale)
    }

    // MARK: - Registre APERÇU

    /// Étiquette PRÉFIXÉE de son emoji, pour un aperçu qui tient seul sur une
    /// ligne : ligne de la liste des conversations, carte de citation, message
    /// épinglé.
    ///
    /// `.audio` rend « 🎙️ Message vocal » et non « 🎵 Audio » : dans Meeshy un
    /// attachement audio EST un message vocal (le pipeline audio est un
    /// pipeline de voix — transcription puis synthèse). C'est déjà ce que
    /// disait la ligne de liste ; les deux copies de la citation disaient
    /// « 🎵 Message vocal », le même texte sous un autre emoji.
    static func summary(_ kind: Kind,
                        bundle: Bundle = .main,
                        locale: Locale = .current) -> String {
        switch kind {
        case .photo:
            return String(localized: "media.summary.photo", defaultValue: "📷 Photo", bundle: bundle, locale: locale)
        case .video:
            return String(localized: "media.summary.video", defaultValue: "🎥 Vidéo", bundle: bundle, locale: locale)
        case .audio:
            return String(localized: "media.summary.voice", defaultValue: "🎙️ Message vocal", bundle: bundle, locale: locale)
        case .file:
            return String(localized: "media.summary.file", defaultValue: "📎 Fichier", bundle: bundle, locale: locale)
        case .location:
            return String(localized: "media.summary.location", defaultValue: "📍 Position", bundle: bundle, locale: locale)
        }
    }

    /// L'aperçu d'une pièce RÉELLE (#21179) : un audio dit ce qu'il EST, depuis sa nature déclarée — le vocal
    /// reste « 🎙️ Message vocal », le talkie et la messagerie reprennent les libellés de la ligne de liste
    /// (`attachment.talkie`, `attachment.voicemail`) sous leur glyphe, un fichier audio montre son nom. Sans
    /// nature déclarée, l'aperçu de sa famille.
    static func summary(for attachment: MessageAttachment,
                        bundle: Bundle = .main,
                        locale: Locale = .current) -> String {
        guard attachment.type == .audio, let declared = attachment.audioKind else {
            return summary(kind(for: attachment.type), bundle: bundle, locale: locale)
        }
        switch declared {
        case .voice:
            return summary(.audio, bundle: bundle, locale: locale)
        case .talkie:
            let label = String(localized: "attachment.talkie", defaultValue: "Talkie", bundle: bundle, locale: locale)
            return "\(ConversationPreviewIcon.talkie.glyph) \(label)"
        case .voicemail:
            let label = String(localized: "attachment.voicemail", defaultValue: "Message après un appel manqué",
                               bundle: bundle, locale: locale)
            return "\(ConversationPreviewIcon.voicemail.glyph) \(label)"
        case .file:
            let label = attachment.originalName.isEmpty
                ? String(localized: "attachment.audio", defaultValue: "Audio", bundle: bundle, locale: locale)
                : attachment.originalName
            return "\(ConversationPreviewIcon.audio.glyph) \(label)"
        }
    }

    // MARK: - Cas nommé : la puce d'un vocal fraîchement enregistré

    /// Titre d'un vocal REÇU, sans durée ni nom de fichier : la surface porte
    /// déjà sa durée, et le nom d'origine trahirait la piste originale (#9010).
    static func voiceMessage(bundle: Bundle = .main,
                             locale: Locale = .current) -> String {
        String(localized: "attachment.voice", defaultValue: "Message vocal", bundle: bundle, locale: locale)
    }

    /// Nom porté par la puce du composeur pour un vocal qui vient d'être
    /// enregistré : « Message vocal (0:12) ».
    ///
    /// Registre à part — ni ``name(_:bundle:locale:)`` (« Audio » perd que
    /// c'est la VOIX de l'utilisateur qu'il s'apprête à envoyer), ni
    /// ``summary(_:bundle:locale:)`` (la puce porte déjà son glyphe d'onde).
    /// La durée passe par ``LocalizedNumber/duration(seconds:)`` : sans elle
    /// une interface arabe mêlait chiffres arabo-indiens et chiffres latins
    /// sur la même puce (247i).
    static func voiceRecording(duration: TimeInterval,
                               bundle: Bundle = .main,
                               locale: Locale = .current) -> String {
        let formatted = MediaFormat.duration(duration)
        return String(localized: "composer.attachment.voice",
                      defaultValue: "Message vocal (\(formatted))",
                      bundle: bundle,
                      locale: locale)
    }

    // MARK: - Étiquette d'une pièce jointe RÉELLE

    /// Étiquette de la puce d'une pièce jointe déjà constituée.
    ///
    /// Une pièce jointe préfère TOUJOURS son identité propre à son type : la
    /// durée pour un audio, le nom d'origine pour un fichier. Le libellé de
    /// type n'est que le repli quand cette identité manque — « Audio » plutôt
    /// qu'une puce muette.
    ///
    /// Cette règle vivait en DEUX copies rigoureusement identiques
    /// (`ConversationView+Composer.labelForAttachment`,
    /// `FeedView+Attachments.feedLabelForAttachment`), la seconde surmontée
    /// d'un commentaire qui la déclarait déjà « la même SSOT » que la première.
    /// Un commentaire ne fait pas d'une copie une source unique. La seconde
    /// n'existe plus : elle est partie avec le composer inline du fil (#6016).
    static func attachmentLabel(for attachment: MessageAttachment,
                                bundle: Bundle = .main,
                                locale: Locale = .current) -> String {
        switch attachment.type {
        case .audio:
            return attachment.durationFormatted ?? name(.audio, bundle: bundle, locale: locale)
        case .file:
            return attachment.originalName.isEmpty
                ? name(.file, bundle: bundle, locale: locale)
                : attachment.originalName
        case .image, .video, .location:
            return name(kind(for: attachment.type), bundle: bundle, locale: locale)
        }
    }

    /// Étiquette de la puce d'un LIEU en attente d'envoi : son nom quand il en
    /// porte un, « Position » sinon. Six copies dans le dépôt, toutes écrites
    /// `place.name ?? String(localized: "attachment.label.location", …)`.
    ///
    /// Le `??` seul laissait passer la chaîne VIDE — un lieu au nom vide
    /// rendait une puce muette là où le repli existait ; `isEmpty` la ferme.
    static func placeLabel(_ placeName: String?,
                           bundle: Bundle = .main,
                           locale: Locale = .current) -> String {
        guard let placeName, !placeName.isEmpty else {
            return name(.location, bundle: bundle, locale: locale)
        }
        return placeName
    }

    /// **Le TITRE d'un lieu (#4034)** — ce qui l'IDENTIFIE, par précision
    /// décroissante : son nom, à défaut son adresse, à défaut seulement le mot
    /// générique.
    ///
    /// `placeLabel` ci-dessus s'arrête au nom, et c'est juste pour une PUCE
    /// d'inventaire, qui répond à « y a-t-il un lieu attaché ? ». Un TITRE
    /// répond à « lequel ? » — et un point posé à la main n'a pas de nom tout
    /// en portant l'adresse que le sélecteur venait d'afficher. Retomber sur
    /// « Position » juste à côté d'une adresse connue est le défaut même que
    /// #4034 corrige, une couche plus bas : mesuré au simulateur le
    /// 2026-08-28, l'entête du composant Position affichait « Location » sous
    /// un lieu dont l'adresse complète était à l'écran une seconde plus tôt.
    ///
    /// Le mot générique reste le DERNIER recours, jamais le premier : un lieu
    /// sans nom ni adresse existe (un point posé en mer), et un titre vide
    /// serait pire que le mot.
    static func placeTitle(name placeName: String?,
                           address: String?,
                           bundle: Bundle = .main,
                           locale: Locale = .current) -> String {
        if let placeName, !placeName.isEmpty { return placeName }
        if let address, !address.isEmpty { return address }
        return name(.location, bundle: bundle, locale: locale)
    }

    // MARK: - Passerelles depuis les vocabulaires de type du dépôt

    /// Depuis le type d'une pièce jointe. Total par construction : les cinq
    /// cas de `AttachmentType` sont les cinq ``Kind``.
    static func kind(for type: MessageAttachment.AttachmentType) -> Kind {
        switch type {
        case .image: return .photo
        case .video: return .video
        case .audio: return .audio
        case .file: return .file
        case .location: return .location
        }
    }

    /// Depuis le type d'un message. Rend `nil` pour `.text`, `.poll` et `.sticker`, qui ne
    /// sont pas des médias : c'est à l'appelant de dire ce qu'il affiche à la place, pas à
    /// cette table d'inventer un libellé.
    static func kind(for type: Message.MessageType) -> Kind? {
        switch type {
        case .image: return .photo
        case .video: return .video
        case .audio: return .audio
        case .file: return .file
        case .location: return .location
        case .text, .poll, .sticker: return nil
        }
    }

    /// Depuis le vocabulaire SÉRIALISÉ (`"image"`, `"video"`, `"audio"`,
    /// `"file"`, `"location"`) que portent les instantanés persistés.
    /// Rend `nil` sur un jeton inconnu — jamais un libellé par défaut.
    static func kind(forAttachmentRawValue raw: String) -> Kind? {
        // Appel APPLIQUÉ, jamais `.map(kind(for:))` : `kind(for:)` est surchargé
        // sur deux types de départ, et une référence non appliquée l'expose à
        // une résolution ambiguë.
        guard let type = MessageAttachment.AttachmentType(rawValue: raw) else { return nil }
        return kind(for: type)
    }
}

// MARK: - Ce que VoiceOver dit d'une pièce visuelle (#25195)

/// **Le nom VoiceOver d'une pièce visuelle**, une loi pour toutes les surfaces :
/// la tuile d'une grille de bulle, la page vidéo de la galerie et l'aperçu
/// d'une pièce. Sans elle, la grille rendait des boutons sans nom et la page
/// vidéo deux éléments muets.
nonisolated enum MediaPieceSpeech {

    /// « Photo 2 sur 4 », « Vidéo 1 sur 2 » : le rang d'une pièce dans son lot.
    static func position(isVideo: Bool, index: Int, count: Int) -> String {
        position(kind: isVideo ? .video : .photo, index: index, count: count)
    }

    /// « Fichier 2 sur 3 », « Audio 3 sur 3 » : le même rang pour toute nature de pièce.
    static func position(kind: MediaKindLabel.Kind, index: Int, count: Int) -> String {
        let format: String
        switch kind {
        case .video: format = String(localized: "message.piece.a11y.video", defaultValue: "Vidéo %1$lld sur %2$lld", bundle: .main)
        case .photo: format = String(localized: "message.piece.a11y.photo", defaultValue: "Photo %1$lld sur %2$lld", bundle: .main)
        case .audio: format = String(localized: "message.piece.a11y.audio", defaultValue: "Audio %1$lld sur %2$lld", bundle: .main)
        case .file, .location: format = String(localized: "message.piece.a11y.file", defaultValue: "Fichier %1$lld sur %2$lld", bundle: .main)
        }
        return String(format: format, index + 1, count)
    }

    /// La tuile d'une grille : son rang dans un lot, sa nature seule sinon,
    /// puis la description servie quand elle existe.
    static func gridTile(isVideo: Bool, position: Int?, count: Int, description: String?) -> String {
        let head = position.flatMap { count > 1 ? self.position(isVideo: isVideo, index: $0, count: count) : nil }
            ?? MediaKindLabel.name(isVideo ? .video : .photo)
        return [head, description].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: ", ")
    }

    /// La page vidéo de la galerie : sa légende servie, sinon « Vidéo, 0:12 ».
    static func galleryVideo(caption: String?, durationMs: Int?) -> String {
        if let caption, !caption.isEmpty { return caption }
        let seconds = (durationMs ?? 0) / 1000
        let duration = seconds > 0 ? MediaFormat.duration(seconds) : nil
        return [MediaKindLabel.name(.video), duration].compactMap { $0 }.joined(separator: ", ")
    }
}
