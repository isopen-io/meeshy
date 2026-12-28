import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La légende servie et ce que VoiceOver en dit

// Extrait de `ConversationMediaGalleryView.swift` (#8095) : le fichier touchait
// le plafond de 1 200 lignes, et le lot qui fait feuilleter à la galerie les
// médias jamais chargés devait y ajouter une propriété et un suivi de page. On
// extrait d'abord, on ajoute ensuite. La découpe suit une RESPONSABILITÉ — ce
// que la galerie DIT d'une pièce (légende, langues, libellés VoiceOver) — et
// ne change aucun comportement : les corps sont déplacés à l'identique.

extension ConversationMediaGalleryView {

    /// **Le texte de la légende, dans la langue courante** — source UNIQUE pour
    /// l'affichage ET pour VoiceOver (#4934).
    ///
    /// Les deux la partagent parce qu'un lecteur d'écran qui énoncerait une
    /// autre langue que celle affichée serait pire qu'un lecteur muet : il
    /// affirmerait quelque chose de faux. C'est la leçon de
    /// `reference_one_string_for_sight_and_for_voiceover_serves_one_of_them`,
    /// prise par l'autre bout.
    func servedCaption(_ id: String) -> String? {
        if let affichee = servedCaptions[id] { return affichee }
        if let serving = captionServings[id] { return serving.text.isEmpty ? nil : serving.text }
        guard let simple = captionMap[id], !simple.isEmpty else { return nil }
        return simple
    }

    /// Libellé VoiceOver d'une image plein écran : la légende si le call site en
    /// fournit une, sinon un libellé générique (l'image ne doit jamais être muette).
    func imageAccessibilityLabel(_ attachment: MessageAttachment) -> String {
        if let caption = servedCaption(attachment.id) {
            return caption
        }
        return String(localized: "gallery.image", defaultValue: "Image", bundle: .main)
    }

    /// #25195 — la page vidéo se dit comme la page image : sa légende servie,
    /// sinon « Vidéo, 0:12 ».
    func videoAccessibilityLabel(_ attachment: MessageAttachment) -> String {
        MediaPieceSpeech.galleryVideo(caption: servedCaption(attachment.id), durationMs: attachment.duration)
    }

    /// Le texte que cette légende montre se traduit, et par quoi : la légende d'une scène par sa propre source, celle
    /// d'un média de publication par ce que le lot en sait. `nil` : une légende de message, qui ne se traduit pas d'ici.
    func translatableCaption(_ id: String) -> TranslatableContent? {
        if let context = sceneContext, let anchor = context.captions[id] { return anchor.content(in: context.post) }
        return captionServings[id]?.content
    }

    func translatedCaptionBlock(_ content: TranslatableContent, of id: String) -> some View {
        GalleryCaptionBlock(
            content: content,
            trackedLinks: sceneContext?.post.trackedLinkMap ?? captionLinks[id] ?? [:],
            validUsernames: sceneContext?.post.validMentionUsernames,
            isExpanded: captionExpanded,
            maxExpandedHeight: cadreCaptionMaxHeight,
            onToggle: {
                meeshyWithMotion(.rise, reduceMotion: motionReduced) {
                    captionExpanded.toggle()
                }
            },
            onServe: { servedCaptions[id] = $0 }
        )
        .id(id)
    }

    /// **La légende du plein écran rejoint la couche PARTAGÉE.**
    ///
    /// Une troisième façon de replier la même chose — `Text` brut,
    /// `lineLimit(4)`, aucune bascule — serait la forme INERTE : une légende de
    /// cinq lignes s'y arrêterait au milieu d'une phrase, sans que rien n'indique
    /// qu'il en reste, ni ne permette de la lire.
    ///
    /// > Deux surfaces converties sur trois, c'est une règle qui a l'air
    /// > partagée. La troisième ne rougit pas : elle affiche un texte, tronqué
    /// > proprement, et seule la comparaison avec ses sœurs le révèle.
    ///
    /// Ce qui passe au composant est la RÈGLE — 15 mots de tête au-delà de 30,
    /// l'invite, l'ancrage bas-gauche déplié. Le retrait reste 16 pt, celui de
    /// `bottomMetadataOverlay` juste au-dessus : la légende s'aligne sur sa
    /// colonne, comme en réel.
    func captionOverlay(_ text: String, links: [String: String]) -> some View {
        MediaCaptionOverlay(caption: text,
                            isExpanded: captionExpanded,
                            trackedLinks: links,
                            horizontalInset: 16,
                            maxExpandedHeight: cadreCaptionMaxHeight,
                            // **« JUSTE afficher le texte déplié avec effet
                            // ombre »** — donc pas de voile en plus. Le
                            // dégradé noir du composant sert les hôtes qui
                            // n'ont rien d'autre pour détacher le texte ; ici
                            // l'ombre suffit, et le voile masquait le média
                            // que l'utilisateur est venu regarder.
                            dimsBackgroundWhenExpanded: false,
                            onToggle: {
                                meeshyWithMotion(.rise, reduceMotion: motionReduced) {
                                    captionExpanded.toggle()
                                }
                            })
            .padding(.vertical, MeeshySpacing.sm)
    }
}
