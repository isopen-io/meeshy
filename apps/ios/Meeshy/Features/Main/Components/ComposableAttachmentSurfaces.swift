import Foundation
import MeeshySDK

// MARK: - LA RÈGLE D'OFFRE DE « COMPOSER », UNE POUR TROIS SURFACES (#6085)
//
// **« Composer » appartient à la PIÈCE, pas au message qui la porte**
// (directive porteur 2026-09-11 : « il faut permettre de pouvoir composer les
// pièces jointes d'une conversation, d'un post ou d'une story »).
//
// La règle existait — `ComposableAttachment.seedPlan(in:)` — et ne savait lire
// qu'un `Message`. Trois surfaces la réclament désormais, et une règle produit
// recopiée sur trois sites est une règle qui a déjà commencé à diverger : c'est
// le constat qui a fait naître `ComposableAttachment` au #4025, et il vaut une
// seconde fois à l'échelle des SURFACES.
//
// **La story a QUITTÉ cette règle au #9994.** Une story n'est pas un lot de
// pièces jointes mais une SCÈNE, et « Composer » la recrée entière — textes
// posés, stickers, effets, tous ses médias — par `StoryRecomposition` (SDK).
// La règle « exactement une pièce » ne vaut plus que pour le message et le post.
//
// **Ce qui la rend UNE est la SOURCE, pas un paramètre de surface.** La question
// posée est « cette chose sème-t-elle quelque chose sur un canvas ? », et sa
// réponse ne dépend d'aucun endroit : elle dépend des PIÈCES, du TEXTE et de la
// PROTECTION du porteur. Ajouter un `Surface` que nulle branche ne lirait aurait
// été une décoration — le contraire de ce que `AttachmentReactionOffer` fait,
// où la surface décide VRAIMENT (une tuile solo cède la réaction au message, le
// plein écran non).
//
// > La question de #6084 (« cette pièce offre-t-elle de RÉAGIR, ici ? ») et
// > celle-ci (« cette chose sème-t-elle un canvas ? ») ne se ressemblent que par
// > leur forme. L'une a besoin du lieu, l'autre du contenu. Les fondre aurait
// > donné une loi à deux têtes dont chaque appelant n'aurait lu qu'une moitié.
//
// `nonisolated` : le target app compile en `defaultIsolation MainActor` et le
// bundle de tests est nonisolated — sans ce modificateur, la loi est
// inappelable depuis un témoin (échec de COMPILE, cf. `AttachmentReactionOffer`).

nonisolated extension ComposableAttachment {

    /// **Ce qu'une surface remet à la règle** — et donc tout ce que la règle a le
    /// droit de savoir.
    ///
    /// Trois champs, pas un de plus : un quatrième qui nommerait la surface
    /// rouvrirait la porte à « sauf pour les posts », qui est exactement la
    /// divergence que ce type existe pour rendre impossible.
    nonisolated struct SeedSource {
        /// Les pièces du PORTEUR, déjà ramenées au vocabulaire commun
        /// (`MessageAttachment`). Le fil social les sert en `FeedMedia` ; le
        /// pont `toMessageAttachment()` du SDK est le site unique de la
        /// traduction, et il est déjà celui que le plein écran emprunte.
        let pieces: [MessageAttachment]

        /// Ce qui pré-remplit la DESCRIPTION. Non normalisé ici : la règle s'en
        /// charge, une fois, pour les trois surfaces.
        let text: String?

        /// Le PORTEUR est-il masqué ? Un message le déclare de trois façons
        /// (vue unique, flou, chiffrement) ; un post n'a aucune
        /// de ces colonnes — le champ vaut alors `false`, et le dire au site
        /// de projection vaut mieux que de laisser la règle deviner.
        let carrierIsProtected: Bool
    }

    /// **L'UNIQUE implémentation de la conjonction.** Les trois projections
    /// ci-dessous ne font que composer une `SeedSource` ; aucune ne réécrit un
    /// seul de ces quatre refus (critère 2 de #6085).
    ///
    /// - le PORTEUR n'est pas masqué — publier au-delà de son contexte ce qui y
    ///   est masqué est une divulgation, que la chose masquée soit une image ou
    ///   une phrase ;
    /// - EXACTEMENT une pièce composable — un lot mentirait sur ce qui part ;
    /// - AUCUNE pièce protégée dans le porteur, fût-ce une voisine ;
    /// - quelque chose à semer — sans ce dernier refus, « offert partout » se
    ///   lirait « offert toujours », et la porte s'ouvrirait sur une scène vide.
    static func seedPlan(for source: SeedSource) -> SeedPlan? {
        guard !source.carrierIsProtected else { return nil }

        let composables = source.pieces.filter { form(mimeType: $0.mimeType) != nil }
        let aucuneProtegee = !source.pieces.contains(where: Self.isProtected)
        let media = (composables.count == 1 && aucuneProtegee) ? composables.first : nil

        let texte = (source.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let description = texte.isEmpty ? nil : texte

        guard media != nil || description != nil else { return nil }
        return SeedPlan(media: media, description: description)
    }

    /// **Ce qu'un POST sème** (#6085).
    ///
    /// Le texte servi est `displayContent` — ce que le LECTEUR a sous les yeux,
    /// traduction comprise. Prendre `content` aurait pré-rempli la description
    /// dans la langue de l'auteur pour quelqu'un qui vient de lire la sienne :
    /// le Prisme s'applique à TOUT le contenu, la graine d'un composer comprise.
    static func seedPlan(inPost post: FeedPost) -> SeedPlan? {
        seedPlan(for: .post(post))
    }

    /// **Ce qu'UNE pièce d'un post sème** (#6709) — la pièce qu'une page du plein
    /// écran montre.
    ///
    /// La règle d'offre répond au PORTEUR (« exactement une pièce composable ») : un
    /// post à plusieurs médias n'en offre aucun, parce qu'un lot mentirait sur ce qui
    /// part. Le plein écran, lui, désigne la pièce qu'on REGARDE — et c'est elle que
    /// « Créer avec CE média » promet. La conjonction ne change pas d'une ligne : la
    /// source ne porte que cette pièce, le texte servi et l'absence de protection du
    /// post. `nil` quand le post ne porte pas ce média.
    static func seedPlan(inPost post: FeedPost, mediaId: String) -> SeedPlan? {
        guard let source = SeedSource.post(post, mediaId: mediaId) else { return nil }
        return seedPlan(for: source)
    }

    /// **Ce qu'une story RECOMPOSÉE sème.** La scène entière part par la
    /// recomposition : le plan ne porte aucun média, seulement la description,
    /// normalisée comme ailleurs. Une story n'a aucune colonne de protection,
    /// et le plan existe même sans texte — c'est la scène qui fait la graine.
    /// **Ce qu'une CARTE sème** (#23013) : rien. La carte porte tout, et la
    /// règle qui la refuse vit en amont (`MessageCardExportMenu.request`).
    static var cardSeedPlan: SeedPlan { SeedPlan(media: nil, description: nil) }

    static func seedPlan(recomposingStoryWith description: String?) -> SeedPlan {
        let texte = (description ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return SeedPlan(media: nil, description: texte.isEmpty ? nil : texte)
    }
}

nonisolated extension ComposableAttachment.SeedSource {

    /// Un post n'a AUCUNE colonne de protection — ni vue unique, ni flou, ni
    /// chiffrement, ni sur `Post` ni sur `PostMedia` (mesuré côté serveur au
    /// #6084). `carrierIsProtected: false` n'est donc pas un raccourci : c'est
    /// l'état du modèle, écrit là où un lecteur le cherchera.
    static func post(_ post: FeedPost) -> Self {
        Self(pieces: post.media.map { $0.toMessageAttachment() },
             text: post.displayContent,
             carrierIsProtected: false)
    }

    /// **La source d'UNE pièce du post** (#6709) — même texte servi et même absence
    /// de protection que le post entier, une seule pièce : celle que la page montre.
    /// `nil` quand le post ne porte pas ce média.
    static func post(_ post: FeedPost, mediaId: String) -> Self? {
        guard let media = post.media.first(where: { $0.id == mediaId }) else { return nil }
        return Self(pieces: [media.toMessageAttachment()],
                    text: post.displayContent,
                    carrierIsProtected: false)
    }
}
