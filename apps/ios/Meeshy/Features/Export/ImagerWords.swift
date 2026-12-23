import Foundation
import MeeshySDK

/// **LES MOTS ET LES GLYPHES DE L'ATELIER** (#25966) — un site dit quel mot
/// nomme quel réglage, table § 7 de `docs/product/imager-vue-finale.md`.
/// « Lien » nomme une adresse, « Liaison » le trait entre la citation et la
/// réponse.
enum ImagerWords {

    private static func text(_ key: StaticString, _ fallback: String.LocalizationValue) -> String {
        MessageCardExportText.text(key, fallback)
    }

    static func section(_ section: ImagerSection) -> String {
        switch section {
        case .style: return text("export.card.section.style", "Style")
        case .content: return text("export.card.section.content", "Contenu")
        case .media: return text("export.card.section.media", "Médias")
        case .link: return text("export.card.section.link", "Lien")
        case .format: return text("export.card.section.format", "Format")
        }
    }

    static func facet(_ facet: ImagerFacet) -> String {
        switch facet {
        case .models: return text("export.card.facet.models", "Modèles")
        case .palette: return text("export.card.facet.palette", "Couleurs")
        case .backdrop: return text("export.card.facet.backdrop", "Fond")
        case .typeface: return text("export.card.facet.typeface", "Police")
        case .connector: return text("export.card.facet.connector", "Liaison")
        case .decor: return text("export.card.facet.decor", "Décor")
        case .compose: return text("export.card.facet.compose", "Composition")
        case .parts: return text("export.card.facet.parts", "Éléments")
        case .names: return text("export.card.facet.names", "Noms")
        case .signature: return text("export.card.facet.signature", "Signature")
        case .language: return text("export.card.facet.language", "Langue")
        case .mediaPlace, .linkPlace: return text("export.card.facet.place", "Place")
        case .arrangement: return text("export.card.facet.arrangement", "Agencement")
        case .pick: return text("export.card.facet.pick", "Choix")
        case .framing: return text("export.card.facet.framing", "Cadrage")
        case .sound: return text("export.card.facet.sound", "Son")
        case .clip: return text("export.card.facet.clip", "Extrait")
        case .linkForm: return text("export.card.facet.linkForm", "Forme")
        case .aspect: return text("export.card.facet.aspect", "Taille")
        case .header: return text("export.card.facet.header", "En-tête")
        case .tilt: return text("export.card.facet.tilt", "Rotation")
        case .scroll: return text("export.card.facet.scroll", "Défilement")
        }
    }

    static func part(_ part: ImagerPart) -> String {
        switch part {
        case .quote: return text("export.card.part.quote", "Citation")
        case .text: return text("export.card.part.text", "Texte")
        case .media: return section(.media)
        case .link: return section(.link)
        }
    }

    static func linkForm(_ form: ImagerLinkForm) -> String {
        switch form {
        case .text: return text("export.card.linkForm.text", "Dans le texte")
        case .chip: return text("export.card.linkForm.chip", "Pastille")
        case .card: return text("export.card.linkForm.card", "Carte")
        case .banner: return text("export.card.linkForm.banner", "Bannière")
        case .backdrop: return text("export.card.linkForm.backdrop", "En fond")
        }
    }

    static func linkPlace(_ place: ImagerLinkPlace) -> String {
        switch place {
        case .above: return text("export.card.linkPlace.above", "Au-dessus")
        case .below: return text("export.card.linkPlace.below", "En dessous")
        }
    }

    static var lastPart: String { text("export.card.parts.last", "Il faut garder au moins un élément") }
    static var zoom: String { text("export.card.framing.zoom", "Zoom") }
    static var recenter: String { text("export.card.framing.recenter", "Recentrer") }

    /// « ×1,0 » — le zoom d'un cadrage, chiffré dans la langue de l'interface.
    static func zoomValue(_ zoom: Double) -> String {
        "×" + zoom.formatted(.number.precision(.fractionLength(1)))
    }
}

enum ImagerSymbols {

    static func section(_ section: ImagerSection) -> String {
        switch section {
        case .style: return "paintpalette"
        case .content: return "text.alignleft"
        case .media: return "photo.on.rectangle"
        case .link: return "link"
        case .format: return "aspectratio"
        }
    }

    static func linkForm(_ form: ImagerLinkForm) -> String {
        switch form {
        case .text: return "text.alignleft"
        case .chip: return "capsule"
        case .card: return "rectangle.lefthalf.inset.filled"
        case .banner: return "rectangle.tophalf.inset.filled"
        case .backdrop: return "photo.fill"
        }
    }

    static func linkPlace(_ place: ImagerLinkPlace) -> String {
        switch place {
        case .above: return "rectangle.tophalf.inset.filled"
        case .below: return "rectangle.bottomhalf.inset.filled"
        }
    }
}
