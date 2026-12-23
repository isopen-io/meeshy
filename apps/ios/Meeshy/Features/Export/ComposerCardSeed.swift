import Foundation
import UIKit
import MeeshySDK
import MeeshyUI

/// **« Composer » pose une carte Imager dans le studio** (#23013).
///
/// La carte du message est peinte avec un modèle tiré au hasard parmi les six
/// vedettes (`MessageCardTemplates.featured`, décision du porteur),
/// puis posée au PREMIER PLAN de la scène. Le fond reste libre : le studio
/// s'ouvre caméra armée, et la photo prise passe dessous.
///
/// La carte est celle d'« Imager » : même demande (`MessageCardExportMenu.request`,
/// donc les mêmes protections et le texte que le Prisme sert), même peintre
/// (`MessageCardRenderer`). Seul le choix du modèle change.
struct ComposerCardSeed {
    let request: MessageCardExportRequest
    let template: MessageCardTemplateID

    init(request: MessageCardExportRequest, template: MessageCardTemplateID = Self.pickTemplate()) {
        self.request = request
        self.template = template
    }

    /// Un modèle vedette tiré au hasard. `random` rend un nombre de [0, 1),
    /// injecté pour que le témoin le fixe.
    static func pickTemplate(_ random: () -> Double = { Double.random(in: 0..<1) }) -> MessageCardTemplateID {
        let vedettes = MessageCardTemplates.featured
        let index = min(vedettes.count - 1, max(0, Int((random() * Double(vedettes.count)).rounded(.down))))
        return vedettes[index]
    }

    /// La carte telle qu'elle se peint : le format initial, le modèle tiré.
    func input(media: [MessageCardMedia]) -> MessageCardInput {
        MessageCardInput.of(
            subject: request.subject,
            format: MessageCardFormat(template: template),
            handle: request.handle,
            conversationTitle: request.conversationTitle,
            anonymousLabel: MessageCardExportText.text("export.card.anonymous", "Anonyme"),
            formatDate: { MessageCardExportSheet.dateFormatter.string(from: $0) },
            formatTime: { MessageCardExportSheet.timeFormatter.string(from: $0) },
            kindLabel: { ImagerWords.kind($0) },
            media: media
        )
    }
}

/// **La graine du studio à partir d'une carte** — chargement des médias,
/// peinture hors du main actor, écriture du PNG sous `{objectId}.png`.
enum ComposerCardSeeding {

    /// `nil` quand rien ne se peint ou que l'écriture échoue : la porte n'ouvre
    /// alors rien et le dit, plutôt qu'un studio vide.
    @MainActor
    static func seed(for card: ComposerCardSeed) async -> StoryComposerSeed? {
        let loaded = await MessageCardMediaLoader.load(card.request.subject.media)
        let input = card.input(media: loaded.media(of: card.request.subject.media, heroID: card.request.subject.heroID))
        let pictures = loaded.pictures
        let rendered = await paint(input, pictures: pictures)
        guard let rendered, let bitmap = UIImage(data: rendered.png) else { return nil }
        let objectId = UUID().uuidString
        let fichier = FileManager.default.temporaryDirectory.appendingPathComponent("\(objectId).png")
        guard (try? rendered.png.write(to: fichier)) != nil else { return nil }
        return StoryComposerSeed(
            payload: .foregroundImage(bitmap, fileURL: fichier, objectId: objectId),
            origin: StoryComposerSeed.Origin(fileURL: fichier, mimeType: "image/png", objectId: objectId)
        )
    }

    /// La peinture d'une carte (1080 px) ne tient jamais le main actor.
    @concurrent
    private nonisolated static func paint(_ input: MessageCardInput, pictures: MessageCardPictures) async -> MessageCardImage? {
        MessageCardRenderer.render(input, pictures: pictures)
    }
}
