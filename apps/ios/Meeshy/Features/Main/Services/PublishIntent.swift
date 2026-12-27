import Foundation
import MeeshySDK

/// **Ce que l'auteur a produit, composé UNE seule fois.**
///
/// Un même geste — enregistrer sa voix, puis publier — était composé à deux
/// endroits, et les deux compositions divergeaient sur trois points à la fois :
/// l'une DÉTRUISAIT le fichier dans son `catch` et l'autre le laissait
/// orphelin ; l'une étiquetait l'enregistrement avec la langue de la
/// TRANSCRIPTION et l'autre avec celle du sélecteur de TEXTE du composer ;
/// elles ne portaient pas les mêmes mentions. Aucune de ces trois divergences
/// ne se voit en lisant l'un des deux sites.
///
/// Ce type est la réponse : **la matière d'une publication se compose une fois,
/// à un endroit nommé, et le reste du chemin ne fait que la transporter.**
///
/// ## Trois règles gravées ici, et pourquoi
///
/// 1. **Aucune valeur par défaut sur les fabriques.** Un défaut fait
///    disparaître un champ d'un site d'appel sans casser la moindre
///    compilation. Ce n'est pas une crainte théorique : `CreatePostPayload.init`
///    pose un défaut sur ses dix derniers paramètres, et c'est très exactement
///    par là que la branche hors ligne de `StatusViewModel.setStatus` a perdu la
///    source et la voix d'un mood pendant que sa jumelle en ligne les passait.
///    Chaque geste DÉCLARE tout ce qu'il publie, `nil` compris. Une garde de
///    source le tient (`PublishIntentTests`).
/// 2. **L'init est PRIVÉ.** On n'entre dans ce type que par un geste NOMMÉ. Un
///    huitième site de publication ne peut donc pas se composer une intention à
///    sa façon : il doit d'abord dire QUEL GESTE il publie.
/// 3. **`type` est une chaîne SERVEUR (`"POST"` / `"REEL"`), pas un format
///    d'UI.** Ce qui voyage sur le fil est ce que `ReelComposition.defaultType`
///    élit ; faire dépendre la matière d'une publication du vocabulaire d'une
///    surface la ferait bouger à chaque refonte du meuble.
///
/// ## Ce que ce type n'est PAS
///
/// Ce n'est **pas** une table de routage. Il n'existe aucun `PublishRouting`
/// dans le dépôt, et il ne doit pas en naître ici : le routage du document est
/// déjà tranché par `ComposerDocumentSendRouting`, qui vit dans le meuble et
/// n'a le droit qu'à UN appelant. Une seconde table répondant à la même
/// question serait un second chemin d'envoi — et elle divergerait dès sa
/// naissance, pas un jour.
///
/// Ce n'est pas non plus le format ON-DISK : `CreatePostPayload` le reste.
/// L'intention est la porte d'entrée SANS défaut ; la charge persistée est
/// construite en aval par `OfflineQueue`.
///
/// `nonisolated` : l'app compile sous `defaultIsolation(MainActor)`, et cette
/// matière se compose depuis une vue puis se lit depuis un modèle — la clouer
/// au main actor la rendrait intransportable, exactement comme pour
/// `CreatePostBody`.
nonisolated struct PublishIntent: Equatable, Sendable {

    /// Le jeton d'ENVOI, jamais une empreinte de contenu : deux envois d'une
    /// même matière sont deux envois. Un identifiant dérivé du contenu ferait
    /// prendre le second pour un rejeu du premier, et le gateway répondrait le
    /// résultat du premier au lieu de publier.
    let clientMutationId: String
    /// Le type SERVEUR (`"POST"` / `"REEL"`), élu par `ReelComposition`.
    let type: String
    /// Les fichiers LOCAUX à téléverser. Ils ne sont ni effacés ni déplacés par
    /// ce type : la file durable les relocalise, et c'est elle qui en dispose.
    let localMediaURLs: [URL]
    /// Le MIME **DÉCLARÉ** de chaque fichier, aligné par INDEX sur
    /// `localMediaURLs`.
    ///
    /// Il était REÇU par la fabrique et JETÉ : il ne servait qu'à élire le type
    /// (`ReelComposition`), après quoi le dispatcher re-dérivait un MIME depuis
    /// l'EXTENSION du fichier relocalisé. Pour un vocal importé depuis Fichiers
    /// en `.caf` / `.aiff` / `.opus`, cette dérivation rendait
    /// `application/octet-stream` : le gateway, qui ne reconnaît un média audio
    /// qu'à `mimeType.startsWith('audio/')`, ignorait alors la transcription
    /// embarquée ET ne déclenchait pas Whisper — et la carte optimiste
    /// s'affichait comme une IMAGE. Un paramètre consommé puis jeté se lit
    /// comme s'il voyageait ; celui-ci voyage.
    let localMediaMimeTypes: [String]
    let content: String?
    let visibility: String
    let visibilityUserIds: [String]?
    /// La langue DÉCLARÉE du contenu. `nil` ⇒ le serveur détecte.
    let originalLanguage: String?
    let mentions: [PostMentionInput]?
    let location: SharedPlace?
    let discoverabilityPrecision: DiscoverabilityPrecision?
    /// Ce qui QUALIFIE un enregistrement vocal : le texte transcrit SUR
    /// L'APPAREIL, celui que l'auteur a relu avant d'envoyer. Sans lui, le
    /// serveur re-transcrit et jette ce travail en silence.
    let mobileTranscription: MobileTranscriptionPayload?

    /// **LE CANVAS — ce que l'auteur a COMPOSÉ sur la scène** (#4756).
    ///
    /// ## Le défaut, mesuré à l'écran le 2026-09-04
    ///
    /// Un post composé avec un fond et un objet texte a été publié depuis
    /// `Meeshy-iOS26` : la carte du fil affichait **le texte seul**. Ni fond, ni
    /// objet, ni dessin, ni sticker — la scène entière perdue, sans une erreur,
    /// sans un log, sans un état d'échec.
    ///
    /// La cause tenait en une ligne : `PublishIntent` portait douze champs et
    /// aucun n'était `storyEffects`. Le blob existe pourtant de bout en bout —
    /// `CreatePostRequest.storyEffects` le déclare, `CreatePostSchema` l'accepte,
    /// et `createCanvasPost` s'en sert déjà. Seule la voie DOCUMENT, celle que
    /// prend tout post du meuble, ne le transportait pas.
    ///
    /// > **Un champ absent d'une charge ne rougit nulle part.** Le compilateur
    /// > ne le réclame pas, le schéma le tolère, le serveur publie. Le seul
    /// > témoin possible est ce que l'auteur VOIT — et il faut aller le
    /// > regarder.
    ///
    /// ## Pourquoi ici, et pas seulement dans le brouillon du meuble
    ///
    /// Parce que ce type est la matière composée UNE fois. La voie durable
    /// (`CreatePostPayload` → `OutboxDispatcher`) est la seule que prenne un
    /// post du meuble, en ligne comme hors ligne : un canvas qui s'arrêterait au
    /// brouillon serait perdu au premier flush, silencieusement.
    ///
    /// `nil` ⇒ aucune scène. C'est le cas nominal d'un post TEXTE, et un blob
    /// vide encodé à sa place ferait croire à une scène composée puis effacée.
    let storyEffects: StoryEffects?

    /// **La LÉGENDE de chaque fichier, alignée par INDEX sur `localMediaURLs`**
    /// (#4756, seconde moitié).
    ///
    /// ## Pourquoi un tableau plutôt qu'une carte
    ///
    /// La destination est `PostMedia.caption`, une colonne clée par un id
    /// SERVEUR — attribué à l'upload, dans `OutboxDispatcher`, bien après que
    /// cette matière soit composée. Poser ici une carte clée par URL locale
    /// aurait produit une charge dont aucune clé n'existe chez le destinataire :
    /// le gateway filtre en silence les ids qu'il ne reconnaît pas
    /// (`PostService.applyMediaText`), et la légende serait perdue SANS erreur.
    ///
    /// L'INDEX est la seule identité qui survive au voyage : `localMediaURLs[i]`
    /// devient `relativePaths[i]` à l'enfilage, puis `uploadedIds[i]` à
    /// l'upload. C'est la même discipline que `localMediaMimeTypes` juste
    /// au-dessus, et pour la même raison — ce champ-là avait déjà été « reçu
    /// puis jeté », et son doc-comment porte la leçon.
    ///
    /// `nil` à une position ⇒ ce fichier n'a pas de légende. Vide et `nil` s'y
    /// disent pareil, et c'est voulu : une chaîne vide poserait une légende
    /// BLANCHE sur le média, le contraire de « pas de légende »
    /// (`ComposerSlideTextRole.applyCaption`).
    let mediaCaptions: [String?]

    /// **Le texte ALTERNATIF par média, dans le même ordre que les fichiers**
    ///
    /// Jumeau de `mediaCaptions` dans sa FORME, et distinct dans son SENS : la
    /// légende s'adresse à qui VOIT le média, l'alternative à qui ne le voit
    /// pas. Ce sont deux textes, deux champs du schéma (`CreatePostSchema.
    /// mediaCaption` / `.mediaAlt`), et jamais un repli l'un sur l'autre —
    /// servir une légende comme alternative dirait à un lecteur d'écran
    /// « voici ce que l'image montre » à partir d'un texte écrit pour
    /// accompagner ce qu'on voit déjà.
    ///
    /// Même convention que ci-dessus : `nil` à une position ⇒ ce fichier n'a
    /// pas d'alternative.
    let mediaAlts: [String?]

    /// **L'identifiant d'OBJET de canvas que chaque fichier représente**
    /// (#5280).
    ///
    /// Ni un texte ni une donnée d'affichage : le chaînon qui permet au
    /// dispatcher d'ADOPTER, dans le canvas, l'identité serveur qu'il vient de
    /// créer. Sans lui, le canvas publié désigne la ligne `PostMedia` de la
    /// PRÉ-MONTÉE — celle faite à la pose sur la scène — et le lecteur cherche
    /// un id absent de `post.media` : la scène se peint VIDE.
    ///
    /// Même forme et même alignement que les deux textes ci-dessus, pour la
    /// même raison : c'est la POSITION dans `localMedia` qui survit à la
    /// relocalisation des fichiers, jamais l'URL.
    ///
    /// `nil` à une position ⇒ ce fichier ne correspond à aucun objet de canvas
    /// (un post sans scène, une pièce jointe simple).
    let mediaObjectIds: [String?]

    /// **L'autorisation d'extraction du son** (#3996) — une autorisation sur
    /// ce qui PART, décidée une fois pour la publication.
    ///
    /// Déclarée (`ComposerMediaAccessibility.allowSoundExtraction`) et déjà
    /// transmise sur la voie STORY
    /// (`publishStoryInBackground(allowSoundExtraction:)`), elle mourait sur
    /// la voie DOCUMENT — celle que prend tout post/réel du meuble : ni
    /// `PublishIntent` ni la charge durable ne la portaient, si bien que
    /// l'auteur croyait décider et le serveur ne l'apprenait jamais.
    let allowSoundExtraction: Bool?

    /// **La publication naît fermée aux commentaires** (#16541), décidé une
    /// fois pour la publication. `PublishIntent.document` reçoit le choix de ⋯
    /// et rend `nil` pour une publication ouverte : la clé reste hors du corps.
    let commentsDisabled: Bool?

    /// **La communauté où la publication est posée** (#21455) — celle de
    /// l'onglet Publications d'où le composer s'est ouvert, `nil` partout
    /// ailleurs. Elle suit la loi de `CommunityPublication` : une story n'en
    /// porte jamais.
    let communityId: String?

    /// **Permission de garder le RENDU dans un Kernel** (#22821) — un geste qui ne l'offre pas la laisse
    /// `nil` : refus, la clé reste hors du corps.
    private(set) var allowKeeping: Bool? = nil

    /// L'intention du meuble, avec la permission que son ⋯ tient.
    func allowingKeeping(_ allowed: Bool) -> PublishIntent {
        var intent = self
        intent.allowKeeping = allowed ? true : nil
        return intent
    }

    private init(
        clientMutationId: String,
        type: String,
        localMediaURLs: [URL],
        localMediaMimeTypes: [String],
        content: String?,
        visibility: String,
        visibilityUserIds: [String]?,
        originalLanguage: String?,
        mentions: [PostMentionInput]?,
        location: SharedPlace?,
        discoverabilityPrecision: DiscoverabilityPrecision?,
        mobileTranscription: MobileTranscriptionPayload?,
        storyEffects: StoryEffects?,
        mediaCaptions: [String?],
        mediaAlts: [String?],
        mediaObjectIds: [String?],
        allowSoundExtraction: Bool?,
        commentsDisabled: Bool?,
        communityId: String?
    ) {
        self.clientMutationId = clientMutationId
        self.type = type
        self.localMediaURLs = localMediaURLs
        self.localMediaMimeTypes = localMediaMimeTypes
        self.content = content
        self.visibility = visibility
        self.visibilityUserIds = visibilityUserIds
        self.originalLanguage = originalLanguage
        self.mentions = mentions
        self.location = location
        self.discoverabilityPrecision = discoverabilityPrecision
        self.mobileTranscription = mobileTranscription
        self.storyEffects = storyEffects
        self.mediaCaptions = mediaCaptions
        self.mediaAlts = mediaAlts
        self.mediaObjectIds = mediaObjectIds
        self.allowSoundExtraction = allowSoundExtraction
        self.commentsDisabled = commentsDisabled
        self.communityId = communityId
    }

    /// Le geste « **j'ai composé un document** » — un post ou un réel né du
    /// meuble, portant ses fichiers LOCAUX, sa position et sa langue déclarée.
    ///
    /// AUCUN paramètre n'a de valeur par défaut : même discipline que
    /// `audioRecording`, vérifiée par la même garde de source. Un média local
    /// part par la file durable (le type l'enfile) — jamais un upload direct.
    ///
    /// **`transcription` — le CRUX du lot T2.6.** Le meuble peut composer un
    /// vocal comme sixième outil de sa rangée (`.microphone`), et cet
    /// enregistrement entre par CE geste — `localMedia` porte le fichier,
    /// `transcription` porte ce que Whisper a compris SUR L'APPAREIL. La règle
    /// tranchée par `audioRecording` s'applique ICI À L'IDENTIQUE, et c'est la
    /// régression que 7.4b avait fermée sur les deux jumeaux audio :
    /// **quand une transcription a une langue, elle GAGNE sur la capsule.**
    /// `originalLanguage: transcription?.language ?? originalLanguage` — jamais
    /// `originalLanguage: originalLanguage` telle quelle, qui laisserait un
    /// vocal wolof composé dans un meuble réglé « fr » partir étiqueté
    /// français, et le Prisme le traduirait FR→WO sur un texte déjà wolof.
    static func document(
        localMedia: [ComposerDocumentMedia],
        declaredType: PostType?,
        forcePlainPost: Bool,
        content: String?,
        visibility: String,
        visibilityUserIds: [String]?,
        originalLanguage: String?,
        mentions: [PostMentionInput]?,
        location: SharedPlace?,
        discoverabilityPrecision: DiscoverabilityPrecision?,
        transcription: MobileTranscriptionPayload?,
        /// **Le canvas composé sur la scène** (#4756). `nil` pour un post
        /// TEXTE — la règle 1 de ce fichier interdit un défaut : un site qui
        /// n'a pas de scène l'écrit en toutes lettres, sinon le champ
        /// disparaîtrait demain d'un appelant sans casser la compilation.
        storyEffects: StoryEffects?,
        /// **Les légendes du composer, clées par URL LOCALE** (#4756). Elles
        /// sont RÉALIGNÉES sur l'index de `localMedia` ci-dessous — c'est le
        /// seul endroit qui voie les deux, la carte et l'ordre des fichiers.
        mediaCaptions: ComposerMediaCaptions,
        /// **Les alternatives textuelles, clées par URL LOCALE elles aussi.**
        /// Le meuble les tient par identifiant d'OBJET (c'est ce que l'éditeur
        /// de scène édite) et les traduit en URL avant de les remettre :
        /// `documentMediaObjectIdBySource` est le pont, et il ne peut vivre
        /// que là où les deux clés coexistent.
        mediaAlts: ComposerMediaCaptions,
        /// `URL source → identifiant d'objet de canvas`, tel que
        /// `applyContentMedia` l'a rendu et que le meuble l'accumule
        /// (`documentMediaObjectIdBySource`). Vide pour un post sans scène.
        mediaObjectIds: ComposerMediaCaptions,
        /// **L'autorisation d'extraction du son** (#3996) — même champ,
        /// même sémantique que `ComposerMediaAccessibility.allowSoundExtraction`
        /// (`nil` ⇒ l'auteur n'a rien décidé). La règle 1 de ce fichier
        /// interdit un défaut : un site qui n'expose aucun toggle l'écrit
        /// `nil` en toutes lettres.
        allowSoundExtraction: Bool?, commentsDisabled: Bool, communityId: String?
    ) -> PublishIntent {
        // La règle de composition vit dans `ReelComposition`, jamais ici —
        // un `"REEL"`/`"POST"` codé en dur ferait diverger la surface
        // d'atterrissage d'un document de celle d'un vocal ou d'un média.
        // **Un type DÉCLARÉ gagne sur un type déduit**. `ReelComposition` répond à « qu'est-ce que cette
        // composition RESSEMBLE à être ? » — une question de médias, qui ne
        // sait rendre que POST ou RÉEL. Depuis que la story se compose sur
        // cette surface, l'auteur peut avoir CHOISI son format dans
        // l'éventail : une déduction faite sur les mimes publierait alors
        // un post là où il vient de dire « story ».
        //
        // `nil` laisse la déduction faire son travail — c'est le cas des
        // portes qui n'offrent aucun choix de format.
        let type = declaredType ?? ReelComposition.defaultType(
            mimeTypes: localMedia.map(\.mimeType),
            durationsMs: localMedia.map(\.durationMs),
            forcePlainPost: forcePlainPost
        )
        // **Un réel sans texte publie sa légende de scène** (#9179) — les deux
        // portes document (`DocumentComposerDoor`, la voie durable) passent
        // ICI, donc la règle n'a qu'un site sur ce canal.
        let servedContent = ReelPublishedContent.content(
            type: type, text: content, captions: localMedia.map { mediaCaptions[$0.url] })
        return PublishIntent(
            clientMutationId: ClientMutationId.generate(),
            type: type.rawValue,
            localMediaURLs: localMedia.map(\.url),
            localMediaMimeTypes: localMedia.map(\.mimeType),
            content: servedContent,
            visibility: visibility,
            visibilityUserIds: visibilityUserIds,
            // **E2 (#3887) — texte et média portent DEUX langues distinctes,
            // SANS rouvrir la régression 7.4b.** La bascule est le TEXTE :
            //  • `content == nil` (vocal/média PUR) → il n'y a pas de texte,
            //    donc la langue PARLÉE de la transcription EST celle du contenu
            //    et gagne sur la capsule — exactement 7.4b, gardé par
            //    `ComposerDocumentToolChainTests.test_leCrux…`.
            //  • `content != nil` (texte + média) → le TEXTE garde la langue
            //    DÉCLARÉE (la capsule) ; le MÉDIA garde SA propre langue sur
            //    `mobileTranscription` ci-dessous, résolue à part (famille
            //    audio). Les conflater faisait un audio wolof retitrer le
            //    texte français, ou l'inverse.
            originalLanguage: servedContent == nil ? (transcription?.language ?? originalLanguage) : originalLanguage,
            mentions: mentions,
            location: location,
            discoverabilityPrecision: discoverabilityPrecision,
            mobileTranscription: transcription,
            storyEffects: storyEffects,
            // **La carte devient un tableau, ICI et nulle part ailleurs.** Ce
            // site est le seul qui tienne à la fois les légendes (par URL) et
            // l'ORDRE des fichiers ; plus bas, l'URL n'existe plus — la file
            // relocalise les fichiers et n'en garde que des chemins relatifs.
            mediaCaptions: localMedia.map { mediaCaptions[$0.url] },
            // Le MÊME réalignement, sur la même liste et dans le même ordre :
            // deux boucles écrites séparément se décaleraient au premier
            // fichier sauté.
            mediaAlts: localMedia.map { mediaAlts[$0.url] },
            // Le TROISIÈME réalignement, sur la même liste et dans le même
            // ordre — un quatrième tableau écrit séparément se décalerait au
            // premier fichier sauté.
            mediaObjectIds: localMedia.map { mediaObjectIds[$0.url] },
            allowSoundExtraction: allowSoundExtraction, commentsDisabled: commentsDisabled ? true : nil, communityId: CommunityPublication.destination(communityId, postType: type)
        )
    }

    /// Le geste « **j'ai enregistré ma voix** ».
    ///
    /// **AUCUN paramètre n'a de valeur par défaut**, et une garde de source le
    /// vérifie sur le code dépouillé de ses commentaires. Un appelant qui n'a
    /// ni lieu ni mentions écrit `nil` en toutes lettres : c'est le prix, et
    /// c'est le seul moyen qu'un champ ajouté demain ne disparaisse pas
    /// silencieusement d'un site d'appel.
    ///
    /// **La langue n'est PAS un paramètre, et c'est le cœur du correctif.**
    /// Elle est celle de la transcription — celle qu'on a PARLÉE — ou aucune.
    /// L'un des deux jumeaux empruntait la langue du sélecteur de TEXTE du
    /// composer quand la transcription manquait : un vocal en wolof composé
    /// dans un composer réglé sur « fr » partait déclaré français, et le Prisme
    /// le servait au rang 0 sous une étiquette fausse. Accepter ici un
    /// `composerLanguage`, même optionnel, garderait l'occasion de refaire
    /// exactement cela.
    static func audioRecording(
        fileURL: URL,
        mimeType: String,
        durationMs: Int,
        transcription: MobileTranscriptionPayload?,
        forcePlainPost: Bool,
        content: String?,
        visibility: String,
        visibilityUserIds: [String]?,
        mentions: [PostMentionInput]?,
        location: SharedPlace?,
        discoverabilityPrecision: DiscoverabilityPrecision?
    ) -> PublishIntent {
        PublishIntent(
            clientMutationId: ClientMutationId.generate(),
            // La règle de composition vit dans `ReelComposition`, et nulle part
            // ailleurs : un `"REEL"` codé en dur ici ferait diverger la surface
            // d'atterrissage d'un vocal de celle d'un média visuel.
            type: ReelComposition.defaultType(
                mimeTypes: [mimeType],
                durationsMs: [durationMs],
                forcePlainPost: forcePlainPost
            ).rawValue,
            localMediaURLs: [fileURL],
            localMediaMimeTypes: [mimeType],
            content: content,
            visibility: visibility,
            visibilityUserIds: visibilityUserIds,
            originalLanguage: transcription?.language,
            mentions: mentions,
            location: location,
            discoverabilityPrecision: discoverabilityPrecision,
            mobileTranscription: transcription,
            // **Un vocal n'a pas de scène**, et ce `nil` est écrit ici plutôt
            // que porté par un défaut : la règle 1 de ce fichier veut que
            // chaque geste DÉCLARE tout ce qu'il publie. Le jour où un
            // enregistrement gagnera un canvas, c'est cette ligne qui refusera
            // de rester fausse en silence.
            storyEffects: nil,
            // Un vocal n'a pas non plus de légende par média : il EST le média,
            // et ce qui le décrit est sa transcription.
            mediaCaptions: [nil],
            // Ni alternative : un vocal ne se REGARDE pas. Ce qui le rend
            // accessible est sa transcription, déjà portée ci-dessus.
            mediaAlts: [nil],
            // Un vocal n'a pas de canvas : aucun objet à adopter.
            mediaObjectIds: [nil],
            // Un vocal n'a rien à EXTRAIRE, il EST déjà l'audio : aucun toggle
            // ne s'offre sur ce geste, donc `nil` — « aucune décision » —
            // plutôt qu'un `false` qui affirmerait un refus jamais exprimé.
            allowSoundExtraction: nil,
            // Un vocal ne s'offre pas ce choix : il naît ouvert, comme le veut
            // la passerelle.
            commentsDisabled: nil,
            // La porte du vocal est le fil : il ne naît dans aucune communauté.
            communityId: nil
        )
    }
}

/// **Publier DANS une communauté** (#21455) — la loi du client, miroir de
/// `communityPublicationFields` (`apps/web/src/lib/stories/publication-community.ts`).
///
/// Un POST ou un RÉEL composé depuis l'onglet Publications part avec la
/// communauté ; une story n'y part jamais (elle vit dans le tray, pas dans un
/// fil de communauté), un mood non plus. La passerelle reste seule juge du
/// droit (`mayPublishInCommunity`) : le client n'offre l'action qu'à qui elle
/// l'accorde, il ne la décide pas.
nonisolated enum CommunityPublication {

    static func destination(_ communityId: String?, postType: PostType) -> String? {
        guard let communityId, !communityId.isEmpty else { return nil }
        switch postType {
        case .post, .reel: return communityId
        case .story, .status: return nil
        }
    }

    /// L'action « Créer une publication » ne s'offre qu'à qui la passerelle
    /// laisse publier : un membre de tout rôle, ou le créateur.
    static func offersCreation(isMember: Bool, isCreator: Bool) -> Bool {
        isMember || isCreator
    }
}
