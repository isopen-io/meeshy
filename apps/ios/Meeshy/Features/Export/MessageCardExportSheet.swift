import SwiftUI
import UIKit
import PhotosUI
import CoreText
import MeeshySDK
import MeeshyUI

/// Ce que la feuille d'export reçoit : la carte telle que le lecteur la lit,
/// les autres langues où elle existe, et qui signe le filigrane.
struct MessageCardExportRequest {
    /// La carte telle que le lecteur la lit — ses médias compris (#8692).
    let subject: MessageCardSubject
    /// Les langues dans lesquelles la réponse existe — l'original d'abord.
    let languages: [String]
    let subjectIn: (String) -> MessageCardSubject?
    /// Le pseudo de qui exporte — il signe le filigrane, anonymat ou pas.
    let handle: String?
    /// `nil` quand la conversation n'en a pas : l'option ne s'offre alors pas.
    let conversationTitle: String?
    let accentColor: String
    /// « Export rapide » : le format par défaut, enregistré dès que la carte est peinte.
    let quick: Bool
    /// Le contenu vient d'un échange chiffré de bout en bout : aucun site externe
    /// n'est interrogé pour un lien qu'il porte. Sans défaut — chaque porte répond.
    let isEndToEndEncrypted: Bool
    /// Un commentaire de post (#9686) : les compositions offertes au-dessus de l'aperçu.
    var composition: MessageCardCommentComposition? = nil
    var lead: MessageCardLead? = nil
    /// Ouvre les pièces chiffrées qui ne sont pas encore sur le disque (#26305), avant que l'atelier les lise.
    var openPieces: (@MainActor () async -> Void)? = nil
}

/// **« IMAGINE » — UN MESSAGE OU UN COMMENTAIRE DEVIENT UNE IMAGE, UN GIF OU
/// UNE VIDÉO** (#8692, ex « Exporter en image », #8667). Miroir natif de
/// `apps/web/src/routes/thread-export-sheet.tsx` : l'atelier ne crée aucun
/// contenu, il choisit comment MONTRER ce qui existe — le template, le format
/// de l'image, la disposition (« Frame »), les médias, les noms ou leur
/// anonymat — montre la carte telle qu'elle partira, puis l'enregistre.
///
/// L'aperçu EST le contrôle : chaque partie de la carte (en-tête, citation,
/// liaison, réponse, médias, lien, fond) se touche, et le plateau ouvre la
/// facette qui la règle — une rangée à la fois (#25966). Les 784
/// templates se parcourent dans une galerie peinte sur le message, qui se
/// cherche. Le plateau, les gestes de fin et les étiquettes sont en Liquid
/// Glass adaptatif : sur iOS 26 ils fondent dans le style du système, et
/// gardent une matière lisible jusqu'à iOS 16.
///
/// La peinture tourne HORS du MainActor : l'aperçu précédent reste affiché
/// pendant que le suivant se peint, jamais de saut ni d'écran vide. Les médias
/// se chargent derrière : la carte se peint d'abord avec leurs couleurs
/// d'attente, puis se repeint quand les pixels arrivent.
struct MessageCardExportSheet: View {
    let request: MessageCardExportRequest
    let onClose: () -> Void

    let store: MessageCardPreferenceStore = UserDefaultsMessageCardStore()

    @Environment(\.accessibilityReduceMotion) var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) var forcedReduceMotion
    @State var savedDefault: MessageCardFormat?
    @State var format: MessageCardFormat = .initial
    @State var usage: [MessageCardTemplateID: Int] = [:]
    @State var exportLanguage: String?
    @State var rendered: Rendered?
    @State var failed = false
    @State var busy = false
    @State var notice: String?
    @State var sharePayload: MessageCardSharePayload?
    /// La carte faite, devant l'écran d'envoi unique (#26305).
    @State var sending: ImagerSending?
    @State var quickSent = false
    @State var loaded = false
    @State var navigation = ImagerTrayNavigation()
    /// Les éléments masqués et les visuels retirés — propres à cette ouverture.
    @State var choices: ImagerChoices = .untouched
    @State var focus: MessageCardPartID?
    @State var touched = false
    @State var galleryOpen = false
    @State var thumbnails = MessageCardThumbnailStore()
    @State var loadedMedia: MessageCardLoadedMedia = .empty
    @State var mediaVersion = 0
    @State var mediaAttempt = 0
    @State var output: MessageCardOutput = .image
    /// L'utilisateur a choisi sa sortie : le départ en vidéo d'un texte long ne la reprend plus (#18806).
    @State var outputChosen = false
    @State var motionTask: Task<Void, Never>?
    @StateObject var motion = MessageCardMotionProgress()
    /// Le passage exporté d'un son ou d'une vidéo (#8979) — propre à ce message et à la sortie choisie.
    @State var clipChoice = ImagerClipChoice()
    /// La vidéo dont on tire l'extrait, lue quand une sortie animée est choisie.
    @State var clipFile: ImagerClipFile?
    /// L'écoute de l'extrait dans l'aperçu — seules ses feuilles l'observent.
    @State var clipPlayer = ImagerClipPlayer()
    /// Le pincement en cours sur une partie de l'aperçu (#8979).
    @State var pinch: MessageCardPinch?
    /// La composition choisie d'un commentaire de post (#9686) — mode, post en tête, réponses cochées.
    @State var compositionMode: PostCommentCardMode?
    @State var showsPost = true
    @State var chosenReplies: Set<String> = []
    /// Le média du support choisi pour la tête (#11783) — `nil` : le premier visuel.
    @State var headMediaID: String?
    @State var lead: MessageCardSubjectMedia?
    @State var leadSettled = false
    /// Les pixels qui étaient déjà en mémoire à l'ouverture.
    @State var glance: MessageCardPictures = .none
    /// L'aperçu du lien de la réponse, tel qu'il est arrivé.
    @State var glimpse: ImagerLinkGlimpse?
    @State var linkWaived = false
    /// L'export demandé avant l'arrivée de l'aperçu du lien.
    @State var pendingExport: Destination?
    @State var memo = ImagerCardMemo()
    /// Le fond choisi dans la photothèque (#18672) — propre à cet export, jamais enregistré.
    @State var chosenBackdrop: MessageCardChosenBackdrop?
    @State var backdropItem: PhotosPickerItem?
    @State var backdropLoading = false
    /// La vitesse de la vidéo qui fait défiler un message long (#18671).
    @State var scrollSpeed: MessageCardScrollSpeed = .standard
    /// Le cadrage choisi de chaque photo recadrée (#18805) — gardé jusqu'à l'export, propre à cet export.
    @State var framings: [String: MessageCardFraming] = [:]
    /// Le visuel que règlent les gestes et le curseur du cadrage.
    @State var framedID: String?
    let links: ImagerLinkPreviewProviding = ImagerLinkPreviews()

    struct Rendered {
        let key: String
        let image: UIImage
        let png: Data
        let truncated: Bool
        let size: CGSize
        let regions: [MessageCardRegion]
        /// Les noms peints, posés sur les blocs qu'ils signent (#26087).
        var nameRegions: [MessageCardRegion] = []
        /// La coupe vient des médias — l'avis le dit (revue #8979).
        var crowdedByMedia = false
        /// L'échelle la plus grande que la carte laisse aux médias — le pincement s'y arrête.
        var mediaScaleLimit = MessageCardScales.range.upperBound
        /// La hauteur de la carte SANS PLAFOND et celle de son format (#18671).
        var scrollContent: Double = 0
        var viewport: Double = 0
        /// Les photos recadrées et leur cadre (#18805).
        var framedMedia: [MessageCardFramedMedia] = []
    }

    var accent: Color { Color(hex: request.accentColor) }

    /// Le contenu ENTIER, avant tout choix de cette ouverture.
    var whole: MessageCardSubject {
        let base: MessageCardSubject
        if let composition = request.composition, let compositionMode,
           let composed = composition.subject(mode: compositionMode, showsPost: showsPost, chosen: chosenReplies, headMediaID: headMediaID) {
            base = composed
        } else {
            base = exportLanguage.flatMap(request.subjectIn) ?? request.subject
        }
        return lead.map(base.replacing(lead:)) ?? base
    }

    /// La carte de l'aperçu : ce qu'elle peint, et ce qu'elle offre à régler.
    var shown: ImagerCard { memo.card(cardKey(format.disposition)) }

    /// Le contenu tel qu'il se peint : éléments masqués, visuels retirés et lien peint à part déjà ôtés.
    var subject: MessageCardSubject { shown.subject }

    private func cardKey(_ disposition: MessageCardDisposition) -> ImagerCardMemo.Key {
        ImagerCardMemo.Key(whole: whole, choices: choices, disposition: disposition,
                           linkImage: glimpse?.picture != nil, linkContent: glimpse?.content != nil,
                           backdrop: chosenBackdrop != nil)
    }

    private func card(for disposition: MessageCardDisposition) -> ImagerCard {
        disposition == format.disposition ? shown : cardKey(disposition).card
    }

    /// L'œuvre composée se rend encore : la carte montre sa vignette.
    var leadPending: Bool { request.lead != nil && lead == nil && !leadSettled }
    private var leadFailed: Bool { request.lead != nil && lead == nil && leadSettled }

    /// Le choix de composition, dans la clé de peinture : changer de mode repeint l'aperçu.
    var compositionKey: String {
        guard let compositionMode else { return "" }
        return "\(compositionMode.rawValue)|\(showsPost)|\(chosenReplies.sorted().joined(separator: ","))|\(headMediaID ?? "")"
    }

    /// Les médias tels qu'on les peint — chaque son avec l'onde et la durée de
    /// SA piste (celle que sert la langue d'export) dès qu'elle est lue.
    var currentMedia: [MessageCardMedia] {
        // Une vignette n'est pas au rapport de l'œuvre : son cadre 9:16 ne bouge pas à son arrivée.
        loadedMedia.over(glance).media(of: subject.media, heroID: leadPending ? nil : subject.heroID)
            .map { $0.id == clipFile?.id ? $0.with(duration: clipFile?.duration) : $0 }
    }

    /// Le format tel que la carte le peint : avec le visuel choisi (#9235).
    func painting(_ format: MessageCardFormat) -> MessageCardFormat {
        let card = card(for: format.disposition)
        var painted = format
        painted.disposition = card.disposition(format.disposition)
        painted.disposition.heroMediaID = card.subject.heroID
        return painted
    }

    /// Ce que la carte MONTRE — les sorties offertes, le plan animé et la vidéo
    /// décodée suivent ces médias, jamais ceux que la disposition cache (#9235).
    var paintedMedia: [MessageCardMedia] {
        painting(format).disposition.paintedMedia(of: currentMedia)
    }

    /// Ce qui peut bouger : les médias peints, et la vidéo choisie en fond (#18672).
    var movingMedia: [MessageCardMedia] {
        guard let chosenBackdrop, chosenBackdrop.isVideo else { return paintedMedia }
        return paintedMedia + [chosenBackdrop.media]
    }

    /// Les pixels de la carte : ceux des médias, la première image du fond choisi et l'image du lien.
    var paintedPictures: MessageCardPictures {
        loadedMedia.over(glance).pictures
            .replacing(MessageCardBackdrop.mediaID, with: chosenBackdrop?.poster)
            .replacing(MessageCardWebLink.mediaID, with: glimpse?.picture)
            .replacing(MessageCardWebLink.avatarID, with: glimpse?.avatar)
    }

    /// Le plan d'une carte animée : la durée choisie, à partir du passage choisi (#8979).
    var motionPlan: MessageCardMotionPlan? {
        MessageCardMotionPlan.of(output, media: movingMedia, length: format.disposition.clip,
                                 start: clipChoice.start, passage: clipChoice.passage)
    }

    /// Le texte dépasse son format à sa taille naturelle : il peut défiler (#18671).
    var textScrolls: Bool {
        guard let rendered else { return false }
        return rendered.scrollContent > rendered.viewport + 1
    }

    /// En vidéo comme en GIF, un message long DÉFILE (#18671, #18806) — sauf un son,
    /// que sa propre animation montre.
    var scrollPlan: MessageCardScrollPlan? {
        guard output != .image, !paintedMedia.contains(where: { $0.kind == .audio }), let rendered else { return nil }
        return MessageCardScrollPlan.of(contentHeight: rendered.scrollContent, viewportHeight: rendered.viewport,
                                        speed: scrollSpeed, output: output)
    }

    /// Ce qui reste à choisir dans la vidéo d'un média — rien quand c'est le texte qui défile.
    var clip: ImagerClipOffer {
        scrollPlan == nil ? .of(output: output, media: movingMedia, length: format.disposition.clip, choice: clipChoice) : .none
    }

    var facts: ImagerFacts {
        shown.facts(format: format, hasTitle: title != nil, composes: request.composition?.showsBar == true,
                    languages: request.languages.count, moving: !clip.isEmpty, scrolls: scrollPlan != nil)
    }

    /// La facette ouverte — jamais une que la carte n'offre plus, même le temps d'une image.
    var facet: ImagerFacet { navigation.facet.settled(for: facts) }

    /// L'extrait que l'aperçu montre — celui que la vidéo emportera.
    private var windowKey: String {
        motionPlan.map { "\($0.start)+\($0.duration)" } ?? ""
    }

    /// Les pistes à lire — une langue d'export qui sert une autre piste en fait charger une autre.
    private var soundsKey: String {
        whole.media.filter { $0.media.kind == .audio }.map(\.fileURL).joined(separator: "|")
    }

    private var title: String? {
        guard let trimmed = request.conversationTitle?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return trimmed
    }

    /// Tout ce qui repeint une carte, hors de son format.
    private var stateKey: String {
        [choices.key, exportLanguage ?? "", "\(mediaVersion)", windowKey, compositionKey, chosenBackdrop?.key ?? "",
         MessageCardCropRule.key(framings), glimpse?.key ?? ""].joined(separator: "|")
    }

    private var mediaKey: String { "\(loaded)|\(lead?.fileURL ?? "")|\(mediaAttempt)|\(soundsKey)|\(compositionKey)" }

    var renderKey: String { "\(format.serialized)|\(stateKey)" }
    var ready: Bool { rendered?.key == renderKey }
    private var isDefault: Bool { (savedDefault ?? .initial) == format }

    /// L'adresse dont l'aperçu habille la carte — aucune si le lien est masqué.
    private var linkAddress: String? { shown.link?.link.url }

    /// L'aperçu du lien est encore en chemin, et la carte le montrerait.
    var linkHeld: Bool {
        ImagerLinkGate.holds(form: shown.link?.form, settled: glimpse?.settled == true && glimpse?.address == linkAddress, waived: linkWaived)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: MeeshySpacing.md) {
                stage
                notices
                MeeshyGlassGroup(spacing: 12) {
                    VStack(spacing: MeeshySpacing.md) {
                        tray
                        outputPicker
                        actions
                    }
                }
            }
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.bottom, MeeshySpacing.md)
            .background(ambient)
            .background(clipWatch)
            .navigationTitle(MessageCardExportText.text("export.card.title", "Imager"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
        }
        .tint(accent)
        .onAppear(perform: load)
        .onDisappear {
            motionTask?.cancel()
            discardLead()
            chosenBackdrop?.discard()
        }
        .task(id: backdropItem) { await loadBackdrop() }
        .adaptiveOnChange(of: facts) { _, facts in navigation.settle(facts: facts) }
        .adaptiveOnChange(of: exportMayLeave) { _, may in if may { releasePendingExport() } }
        .task(id: pendingExport) { await waitForTheLink() }
        .task(id: "\(loaded)|\(rendered != nil)|\(linkAddress ?? "")") { await loadLink() }
        // Une sortie que la carte n'offre plus (une seule photo choisie après « GIF ») retombe sur l'image (#9235).
        .adaptiveOnChange(of: offeredOutputs) { _, offered in
            if !offered.contains(output) { output = .image }
        }
        // Un texte qui dépasse son format part en vidéo qui défile plutôt qu'en image tronquée (#18806).
        .adaptiveOnChange(of: textScrolls) { _, scrolls in
            output = MessageCardOutput.preferred(current: output, scrolls: scrolls, offered: offeredOutputs, userChose: outputChosen)
        }
        // Une autre composition, un autre fond choisi : le cadrage repart du centre (#18805).
        .adaptiveOnChange(of: compositionKey) { _, _ in framings = [:] }
        .adaptiveOnChange(of: chosenBackdrop?.key) { _, _ in framings[MessageCardBackdrop.mediaID] = nil }
        .task(id: "\(loaded)|\(mediaAttempt)") { await settleLead() }
        .task(id: mediaKey) { await loadMedia() }
        .task(id: "\(loaded)|\(renderKey)") { await render() }
        .sheet(isPresented: $galleryOpen) {
            MessageCardExportGallery(
                usage: usage,
                selected: format.template,
                source: thumbSource,
                onPick: { id in
                    format.template = id
                    if let model = currentModel, !model.accepts(id.link) { format.model = nil }
                    galleryOpen = false
                },
                onClose: { galleryOpen = false }
            )
        }
        .sheet(item: $sharePayload) { payload in
            ShareSheet(activityItems: payload.activityItems) { completed in
                sharePayload = nil
                finish(completed ? .shared : .cancelled)
            }
        }
        .sheet(item: sendingBinding) { sending in
            ShareSheetView(model: sending.model, accentColor: request.accentColor, onDismiss: {})
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }

    // MARK: - En-tête

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button(MessageCardExportText.text("common.cancel", "Annuler")) {
                motionTask?.cancel()
                onClose()
            }
        }
        ToolbarItemGroup(placement: .primaryAction) {
            Button {
                var next = MessageCardTemplates.random()
                if let model = currentModel, !model.accepts(next.link) {
                    next = MessageCardTemplateID(palette: next.palette, typeface: next.typeface, link: model.link)
                }
                format.template = next
            } label: {
                Image(systemName: "shuffle")
            }
            .accessibilityLabel(MessageCardExportText.text("export.card.random", "Au hasard"))
            Menu {
                Button {
                    galleryOpen = true
                } label: {
                    Label(MessageCardExportText.text("export.card.gallery.title", "Tous les styles"), systemImage: "square.grid.3x3")
                }
                if !isDefault {
                    Button(action: saveDefault) {
                        Label(MessageCardExportText.text("export.card.default.save", "Utiliser comme format par défaut"), systemImage: "bookmark")
                    }
                }
            } label: {
                Image(systemName: "ellipsis.circle")
            }
            .accessibilityLabel(String(localized: "composer.camera.more", defaultValue: "Plus d’options", bundle: .main))
            .accessibilityIdentifier("imager.more")
        }
    }

    private func saveDefault() {
        MessageCardFormat.writeDefault(format, to: store)
        savedDefault = format
        FeedbackToastManager.shared.showSuccess(MessageCardExportText.text("export.announce.defaultSaved", "Format par défaut enregistré"))
    }

    // MARK: - Aperçu

    /// « Réduire les animations », du système ou de l'app : une seule lecture.
    var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    /// Le fond de la feuille : la carte elle-même, floutée — la scène prend la couleur du style choisi.
    private var ambient: some View {
        ZStack {
            Color(uiColor: .systemBackground)
            if let image = rendered?.image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .blur(radius: 48)
                    .opacity(0.5)
                    .animation(MeeshyMotion.animation(named: .reveal, reduce: reduceMotion), value: rendered?.key)
            }
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }

    private var stage: some View {
        GeometryReader { proxy in
            ZStack {
                if let rendered {
                    card(rendered, in: proxy.size)
                } else if failed {
                    Text(MessageCardExportText.text("export.announce.failed", "Impossible de créer l’image"))
                        .font(.footnote)
                        .foregroundStyle(MeeshyColors.error)
                } else {
                    VStack(spacing: MeeshySpacing.sm) {
                        ProgressView()
                        Text(MessageCardExportText.text("export.card.rendering", "Préparation de l’image…"))
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .overlay(alignment: .bottom) { hint }
    }

    @ViewBuilder
    private var hint: some View {
        if facet != .framing, !touched, rendered != nil {
            Label(MessageCardExportText.text("export.card.hint.pinch", "Touchez pour régler, pincez pour redimensionner"), systemImage: "hand.tap")
                .font(.footnote.weight(.semibold))
                .padding(.horizontal, MeeshySpacing.mdPlus)
                .padding(.vertical, MeeshySpacing.sm)
                .meeshyGlass(in: Capsule(), tone: .theme)
                .padding(.bottom, MeeshySpacing.smPlus)
                .allowsHitTesting(false)
                .transition(.opacity)
        }
    }

    @ViewBuilder
    private var notices: some View {
        if let notice {
            Text(notice)
                .font(.footnote)
                .foregroundStyle(MeeshyColors.error)
        } else if let failure = MessageCardExportText.mediaFailure(count: mediaFailures.count) {
            mediaFailure(failure)
        } else if ready, let rendered, rendered.truncated, scrollPlan == nil {
            Text(rendered.crowdedByMedia
                 ? MessageCardExportText.text("export.card.truncated.media", "Les médias prennent la place : la fin du texte est coupée.")
                 : offeredOutputs.contains(.video) && textScrolls
                    ? MessageCardExportText.text("export.card.truncated.scroll", "Message long : choisissez Vidéo pour le faire défiler en entier.")
                    : MessageCardExportText.text("export.card.truncated", "Message long : la fin est coupée sur l’image."))
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
    }

    // MARK: - Plateau

    private var tray: some View {
        let facts = facts
        let card = shown
        return MessageCardExportTray(
            offers: ImagerSectionOffer.offered(for: facts),
            facet: facet,
            card: card,
            format: $format,
            choices: $choices,
            stylesRow: stylesRow,
            links: currentModel?.offeredLinks ?? MessageCardLinkID.allCases,
            hasTitle: title != nil,
            hasHandle: MessageCardForwarder.mention(request.handle) != nil,
            hasMediaAuthors: card.subject.hasMediaAuthors,
            media: currentMedia,
            kinds: Dictionary(whole.media.map { ($0.media.id, $0.media.kind) }, uniquingKeysWith: { first, _ in first }),
            clip: clip,
            clipChoice: $clipChoice,
            clipPlayer: clipPlayer,
            clipLoading: clipAwaited,
            onListen: listen,
            languages: request.languages,
            exportLanguage: $exportLanguage,
            thumbs: thumbSource,
            contentPanel: contentPanel,
            backdropPanel: backdropPanel,
            framingRow: framingRow,
            scrollRow: scrollPlan.map { MessageCardScrollSpeedRow(speed: $scrollSpeed, duration: $0.duration) },
            onFacet: openFacet,
            onSection: { section in
                var next = navigation
                next.open(section, facts: facts)
                openFacet(next.facet)
            }
        )
    }

    var backdropPanel: MessageCardBackdropPanel {
        let crop: (() -> Void)? = backdropCrops ? {
            framedID = MessageCardBackdrop.mediaID
            openFacet(.framing)
        } : nil
        return MessageCardBackdropPanel(
            chosen: chosenBackdrop,
            loading: backdropLoading,
            item: $backdropItem,
            onVeil: { chosenBackdrop?.veil = $0 },
            onRemove: {
                chosenBackdrop?.discard()
                chosenBackdrop = nil
                backdropItem = nil
            },
            onCrop: crop
        )
    }

    /// Le fond choisi est peint et se recadre : le panneau du fond l'offre aussi (#18810).
    private var backdropCrops: Bool {
        guard let rendered else { return false }
        let backdrops = rendered.framedMedia.filter(\.isBackdrop)
        return chosenBackdrop != nil && MessageCardCropRule.offers(framed: backdrops, pictured: Set(paintedPictures.images.keys))
    }

    /// Toucher une partie de la carte ouvre la facette qui la règle.
    func pick(_ part: MessageCardPartID) {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            touched = true
            focus = part
            navigation.open(ImagerFacet.touched(ImagerTouch(part), facts: facts))
        }
    }

    /// Choisir une facette à la main désigne la partie qu'elle règle.
    func openFacet(_ next: ImagerFacet) {
        let painted = Set(((rendered?.regions ?? []) + (rendered?.nameRegions ?? [])).map(\.part))
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            navigation.open(next)
            focus = ImagerTrayNavigation.part(settledBy: next, painted: painted, current: focus)
        }
    }

    // MARK: - Vignettes

    var thumbSource: MessageCardThumbSource {
        var neutral = format
        neutral.template = MessageCardTemplates.defaultID
        let state = "\(neutral.serialized)|\(stateKey)"
        let format = format
        return MessageCardThumbSource(
            store: thumbnails,
            keyOf: { "\($0.rawValue)|\(state)" },
            inputOf: { id in
                var styled = format
                styled.template = id
                return input(for: styled)
            },
            pictures: paintedPictures
        )
    }

    /// La maquette du format — celle par défaut tant qu'aucune n'est choisie.
    var currentModel: MessageCardModel? {
        MessageCardModels.model(id: format.model ?? MessageCardModels.defaultID)
    }

    /// Les maquettes, chacune peinte sur le message (#18673).
    var stylesRow: MessageCardModelRow {
        let neutral = MessageCardModels.model(id: MessageCardModels.defaultID)?.applied(to: format) ?? format
        let state = "\(neutral.serialized)|\(stateKey)"
        let format = format
        return MessageCardModelRow(
            models: MessageCardModels.builtIn,
            selectedID: format.model ?? MessageCardModels.defaultID,
            source: MessageCardModelThumbSource(
                store: thumbnails,
                keyOf: { "model:\($0.id)|\(state)" },
                inputOf: { input(for: $0.applied(to: format)) },
                pictures: paintedPictures
            ),
            onPick: { model in
                self.format = model.applied(to: self.format)
            },
            onCombinations: { galleryOpen = true }
        )
    }

    /// La carte telle qu'elle partira — animée, sur l'extrait que la vidéo emportera (#8979).
    func input(for format: MessageCardFormat) -> MessageCardInput {
        let shown = card(for: format.disposition)
        var card = MessageCardInput.of(
            subject: shown.subject,
            format: painting(format),
            handle: request.handle,
            conversationTitle: title,
            anonymousLabel: MessageCardExportText.text("export.card.anonymous", "Anonyme"),
            formatDate: { Self.dateFormatter.string(from: $0) },
            formatTime: { Self.timeFormatter.string(from: $0) },
            kindLabel: { ImagerWords.kind($0) },
            media: currentMedia,
            forwardedBy: MessageCardExportText.forwardedBy(request.handle, on: Self.dateFormatter.string(from: Date()))
        ).clipped(to: motionPlan?.clip)
        card.backdrop = chosenBackdrop?.backdrop
        // L'aperçu d'une autre adresse n'habille jamais ce lien.
        let preview = glimpse?.address == shown.link?.link.url ? glimpse : nil
        card.webLink = shown.webLink(preview: preview?.preview, place: format.disposition.linkPlace, image: preview?.media,
                                     content: preview?.content, hasAvatar: preview?.avatar != nil, withheld: shown.subject.maskedNames(format))
        card.framings = framings
        return card
    }

    // MARK: - Chargement et peinture

    private func load() {
        guard !loaded else { return }
        loaded = true
        let stored = MessageCardFormat.readDefault(from: store)
        savedDefault = stored
        format = stored ?? .initial
        usage = MessageCardUsage.read(from: store)
        if let composition = request.composition, let first = composition.modes.first {
            compositionMode = first
            showsPost = first.showsPostByDefault
            chosenReplies = composition.initialChoice
        }
        glance = MessageCardLoadedMedia.glance(at: whole.media)
        glimpse = linkAddress.map { links.known($0, isEndToEndEncrypted: request.isEndToEndEncrypted) }
    }

    /// « Un média n'a pas pu se charger » + « Réessayer » (#8901) — jamais un cadre muet.
    private func mediaFailure(_ message: String) -> some View {
        HStack(spacing: 12) {
            Label(message, systemImage: "exclamationmark.triangle")
                .font(.footnote)
                .foregroundStyle(MeeshyColors.error)
            Button(MessageCardExportText.text("export.card.media.retry", "Réessayer")) {
                mediaAttempt += 1
            }
            .font(.footnote.weight(.semibold))
            .frame(minHeight: 44)
        }
        .accessibilityElement(children: .contain)
    }

    /// Les pixels et l'onde réelle des médias, chargés HORS du MainActor —
    /// la carte est déjà peinte avec leurs couleurs d'attente. Rejoué par
    /// « Réessayer » (`mediaAttempt`), et par une langue d'export qui sert une
    /// autre piste : seul ce qui manque se charge.
    private func loadMedia() async {
        let key = mediaKey
        let items = whole.media
        // L'œuvre qui se rend n'a pas encore de fichier : sans vignette, rien à lire.
        let wanted = loadedMedia.missing(items).filter { !$0.fileURL.isEmpty || $0.posterURL != nil }
        guard loaded, !wanted.isEmpty else { return }
        await request.openPieces?()
        let result = await Task.detached(priority: .userInitiated) {
            await MessageCardMediaLoader.load(wanted)
        }.value
        // Une vignette tardive n'écrase jamais l'œuvre arrivée entre-temps.
        guard !Task.isCancelled, key == mediaKey else { return }
        loadedMedia = loadedMedia.merging(result, for: items)
        mediaVersion += 1
    }

    /// Les pixels des médias peints sont là : la carte montre ce qui partira.
    private var mediaArePainted: Bool {
        !leadPending && !leadFailed && loadedMedia.holds(subject.media)
    }

    /// Les médias peints qui ne sont pas arrivés — une œuvre qui se rend encore n'a pas échoué.
    private var mediaFailures: [String] {
        let painted = Set(subject.media.map(\.media.id))
        let failed = loadedMedia.failures(of: subject.media, output: output).filter { painted.contains($0) && $0 != request.lead?.id }
        guard let id = request.lead?.id, leadFailed, painted.contains(id) else { return failed }
        return failed + [id]
    }

    /// L'œuvre se rend derrière sa vignette. Ses pixels se chargent AVANT de la
    /// remplacer : l'aperçu passe de l'une à l'autre en une seule peinture.
    private func settleLead() async {
        guard loaded, lead == nil else { return }
        guard let pending = request.lead else {
            leadSettled = true
            return
        }
        leadSettled = false
        let file = await pending.render()
        guard let file else {
            leadSettled = !Task.isCancelled
            return
        }
        let arrived = pending.media(rendered: file)
        let result = await Task(priority: .userInitiated) { @concurrent in await MessageCardMediaLoader.load([arrived]) }.value
        guard !Task.isCancelled else { return Self.discard(file) }
        guard result.holds([arrived]) else {
            leadSettled = true
            return Self.discard(file)
        }
        lead = arrived
        leadSettled = true
        loadedMedia = loadedMedia.merging(result, for: whole.media)
        mediaVersion += 1
    }

    /// L'aperçu du lien arrive APRÈS la première peinture : la mémoire d'abord,
    /// puis le magasin des aperçus.
    private func loadLink() async {
        guard loaded, let address = linkAddress else { return }
        if glimpse?.address != address {
            glimpse = links.known(address, isEndToEndEncrypted: request.isEndToEndEncrypted)
            linkWaived = false
            framings[MessageCardWebLink.mediaID] = nil
        }
        guard rendered != nil, glimpse?.settled != true else { return }
        let resolved = await links.resolved(address, isEndToEndEncrypted: request.isEndToEndEncrypted)
        guard !Task.isCancelled else { return }
        glimpse = resolved
    }

    /// Le fond choisi se charge hors du MainActor ; l'ancien fichier part quand le nouveau arrive.
    private func loadBackdrop() async {
        guard let item = backdropItem else { return }
        backdropLoading = true
        let veil = chosenBackdrop?.veil ?? MessageCardBackdrop.defaultVeil
        let chosen = await Task(priority: .userInitiated) { @concurrent in await MessageCardBackdropLoader.load(item, veil: veil) }.value
        backdropLoading = false
        guard !Task.isCancelled else {
            chosen?.discard()
            return
        }
        guard let chosen else {
            notice = MessageCardExportText.text("export.card.backdrop.failed", "Impossible d’utiliser ce fond")
            return
        }
        chosenBackdrop?.discard()
        notice = nil
        chosenBackdrop = chosen
    }

    private func discardLead() {
        guard let file = lead.flatMap({ URL(string: $0.fileURL) }) else { return }
        Self.discard(file)
    }

    private static func discard(_ file: URL) {
        guard file.isFileURL else { return }
        try? FileManager.default.removeItem(at: file)
    }

    private func render() async {
        guard loaded else { return }
        let key = renderKey
        failed = false
        let input = input(for: format)
        let pictures = paintedPictures
        let (card, tall) = await Task(priority: .userInitiated) { @concurrent in
            (MessageCardRenderer.render(input, pictures: pictures), MessageCardRenderer.scrollLayout(input))
        }.value
        guard !Task.isCancelled, key == renderKey else { return }
        guard let card, let image = UIImage(data: card.png) else {
            failed = true
            return
        }
        rendered = Rendered(
            key: key,
            image: image,
            png: card.png,
            truncated: card.truncated,
            size: CGSize(width: card.width, height: card.height),
            regions: card.regions,
            nameRegions: card.nameRegions,
            crowdedByMedia: card.crowdedByMedia,
            mediaScaleLimit: card.mediaScaleLimit,
            scrollContent: tall.height,
            viewport: tall.viewportHeight ?? tall.height,
            framedMedia: card.framedMedia
        )
        // L'export rapide attend les pixels des médias : il ne part jamais
        // avec leurs couleurs d'attente.
        // Un média en échec retient l'export rapide : l'atelier le dit et attend « Réessayer ».
        if request.quick && !quickSent && mediaArePainted {
            quickSent = true
            save()
        }
        #if DEBUG
        if mediaArePainted { VitrineRendu.shared.signaler(.imagine) }
        #endif
    }

    static let dateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .long
        formatter.timeStyle = .none
        return formatter
    }()

    static let timeFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .none
        formatter.timeStyle = .short
        return formatter
    }()
}

/// La progression d'une carte animée — écrite depuis l'encodeur, lue par le plateau.
final class MessageCardMotionProgress: ObservableObject {
    @Published private(set) var value: Double?
    /// Le bouton qui a lancé l'animation : seul lui porte l'avancement.
    @Published private(set) var destination: MessageCardExportSheet.Destination?
    private(set) var run = 0

    /// Commence un export : son avancement n'écrit plus rien dès qu'il est fini, annulé ou remplacé.
    func begin(for destination: MessageCardExportSheet.Destination) -> @Sendable (Double) -> Void {
        run += 1
        value = 0
        self.destination = destination
        let started = run
        let motion = self
        return { fraction in
            Task { @MainActor in motion.advance(to: fraction, run: started) }
        }
    }

    func advance(to fraction: Double, run started: Int) {
        guard isRunning(started) else { return }
        value = fraction
    }

    func isRunning(_ started: Int) -> Bool { started == run && value != nil }

    func end() { value = nil }

    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au démontage.
    // Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}
}
