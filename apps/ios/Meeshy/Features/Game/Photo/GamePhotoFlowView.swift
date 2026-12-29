import SwiftUI
import PhotosUI
import AVFoundation
import MeeshySDK
import MeeshyUI

/// LE DÉROULÉ DE LA PHOTO (#9382) — la vue de `GamePhotoSession` : proposition,
/// caméra avant avec le cadre en surimpression, frappe en place, résultat. Plein
/// écran, jamais une feuille qui se glisse : on y fait un geste, pas une lecture.
///
/// Le refus de la caméra n'est pas une impasse : sa raison est dite, et la
/// galerie (`PhotosPicker`, hors processus — aucune permission) comme la carte
/// seule restent possibles depuis tous les états. « Aucune image n'est envoyée au
/// serveur » : tout se passe sur l'appareil.
struct GamePhotoFlowView: View {
    @ObservedObject var session: GamePhotoSession
    let onClose: () -> Void

    @State private var pickerItem: PhotosPickerItem?
    @State private var showsGallery = false
    @State private var showsShare = false
    private var squareFormat: Bool { session.squareFormat }

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            content
        }
        .overlay(alignment: .topTrailing) { closeButton }
        // Le lien d'un jeton EXISTANT se lit pendant que l'utilisateur choisit : la carte est prête quand il
        // déclenche. Aucun jeton ne se crée ici — seul « Partager » en crée un (`prepareShare`).
        .task { await session.prepareReferral() }
        .adaptiveOnChange(of: pickerItem) { _, item in
            guard let item else { return }
            Task {
                await session.chooseGalleryPhoto { try? await PickedMedia.loadImageData(item) }
                pickerItem = nil
            }
        }
        .adaptiveOnChange(of: session.state) { _, state in
            if case .done = state { onClose() }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(
            localized: "game.photo.a11y",
            defaultValue: "Photo : \(session.moment.title)",
            bundle: .main
        ))
        .accessibilityAddTraits(.isModal)
        // Plein écran noir : les contrôles système (sélecteur de format, interrupteurs, feuilles) suivent le
        // schéma SOMBRE quelle que soit l'apparence de l'appareil, sinon leur texte se perd sur le noir (#10294).
        .environment(\.colorScheme, .dark)
        // Une prise en cours ne se perd pas : l'écran RETIENT, la conversation s'ouvre à sa fermeture (#10543).
        .retainsAgainstConversationOpening(.game)
    }

    /// Le verre du kit, dessiné à 36 pt sur le plein écran noir ; sa cible est étendue par le kit.
    private var closeButton: some View {
        MeeshyGlassButton(systemImage: "xmark", label: String(localized: "game.photo.close", defaultValue: "Fermer", bundle: .main),
                          size: .s36, tone: .deep) { session.close() }
            .accessibilityIdentifier("game.photo.close")
            .padding(MeeshySpacing.md)
    }

    @ViewBuilder
    private var content: some View {
        switch session.state {
        case .offer:
            offer
        case .camera(let phase):
            camera(phase)
        case .striking:
            striking
        case .result(_, let kept):
            result(kept: kept)
        case .failed:
            message(String(localized: "game.photo.failed", defaultValue: "La photo n’a pas pu être composée.", bundle: .main))
        case .done:
            Color.clear
        }
    }

    // MARK: - 1. La proposition

    /// La plaque d'auteur du moment (#10816) : présente, la proposition pose la carte qui nomme l'auteur.
    private var plate: AuthorPlate? { GamePhotoAuthorPlate.plate(for: session.moment.emblem, author: session.author) }

    private var offer: some View {
        VStack(spacing: MeeshySpacing.lg) {
            Spacer()
            if let plate {
                GameAuthorCardView(moment: session.moment, plate: plate, dateLabel: GamePhotoComposer.dateLabel(Date()))
            } else {
                MeeStickerFilmView(filmID: "duo-mee-selfie", animated: true, side: 120, animates: true, pixelCap: 240)
                    .frame(width: 120, height: 120)
                    .accessibilityHidden(true)
            }
            Text(String(localized: "game.photo.offer.title", defaultValue: "On immortalise ?", bundle: .main))
                .font(MeeshyFont.relative(26, weight: .bold, design: .rounded))
                .foregroundStyle(Color.white)
            // La carte posée dit déjà le moment : le titre ne se répète pas sous elle.
            if plate == nil {
                Text(session.moment.title)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .medium))
                    .foregroundStyle(MeeshyColors.indigo200)
            }
            VStack(spacing: MeeshySpacing.sm) {
                bigButton(String(localized: "game.photo.selfie", defaultValue: "Selfie avec nous", bundle: .main), "camera.fill", primary: true, id: "game.photo.selfie") {
                    Task { await session.chooseSelfie() }
                }
                bigButton(String(localized: "game.photo.card_only", defaultValue: "Carte seule", bundle: .main), "rectangle.portrait", primary: false, id: "game.photo.card") {
                    Task { await session.chooseCard() }
                }
                bigButton(String(localized: "game.photo.later", defaultValue: "Plus tard", bundle: .main), "clock", primary: false, id: "game.photo.later") {
                    Task { await session.later() }
                }
            }
            .padding(.horizontal, MeeshySpacing.xl)
            Spacer()
        }
    }

    /// Les propositions : le bouton du kit — la principale pleine, les autres en verre — sans capsule redessinée.
    private func bigButton(_ title: String, _ symbol: String, primary: Bool, id: String, action: @escaping () -> Void) -> some View {
        MeeshyButton(title, systemImage: symbol, kind: primary ? .primary : .glass, size: .s50, width: .fill, action: action)
            .accessibilityIdentifier(id)
    }

    // MARK: - 2. La caméra

    /// LE CADRE EST LE DÉCLENCHEUR (#10284) — aucun cercle d'enregistrement à
    /// côté du cadre. La disposition est celle de la caméra du composer (`ComposerLookStrip`, bande repliée) :
    /// la case du cadre choisi photographie d'un toucher, part dans Photos puis ouvre le résultat ; la scène,
    /// touchée deux fois, prend hors cadre et la photo reste dans l'app. La table des gestes du composer
    /// décide (`ComposerCaptureGesture`), la session exécute.
    private func camera(_ phase: PhotoCameraPhase) -> some View {
        VStack(spacing: MeeshySpacing.md) {
            Spacer(minLength: MeeshySpacing.xl)
            framed { size in
                ZStack {
                    switch phase {
                    case .live:
                        CameraPreviewLayer(session: session.camera.session, sessionQueue: session.camera.sessionQueue)
                    case .opening:
                        Color(white: 0.12)
                        ProgressView().tint(.white)
                    case .failed:
                        Color(white: 0.12)
                    }
                    overlay(size: size, background: .clear)
                    if session.isReadingGallery {
                        MeeshyProgressRing(progress: nil, label: AttachmentPreparationStage.loading.spokenLabel,
                                           scrim: true, tone: .deep)
                    }
                }
                .contentShape(Rectangle())
                .onTapGesture(count: 2) {
                    Task { await session.gesture(.doubleTap, on: .scene) }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel(String(localized: "game.photo.scene.a11y", defaultValue: "Aperçu de la caméra : touche deux fois pour prendre sans enregistrer dans Photos", bundle: .main))
                .accessibilityIdentifier("game.photo.scene")
                .composerCaptureAccessibilityActions(zone: .scene, context: session.captureContext) { action in
                    Task { await session.perform(action) }
                }
            }
            // Hors du cadre : posée sur l'aperçu, la note recouvrait le titre et la date du moment (#10295).
            if case .failed(let failure) = phase {
                failureNote(failure)
            }
            if session.galleryUnreadable {
                note(ProfileEditImageCopy.retouchFailed)
                    .accessibilityIdentifier("game.photo.gallery.failure")
            }
            HStack(alignment: .top, spacing: MeeshySpacing.xl) {
                // La galerie s'ouvre par le sélecteur système (hors processus, aucune permission) depuis le verre du kit.
                sideButton("photo.on.rectangle", String(localized: "game.photo.gallery", defaultValue: "Choisir une photo dans la galerie", bundle: .main),
                           id: "game.photo.gallery") { showsGallery = true }
                    .photosPicker(isPresented: $showsGallery, selection: $pickerItem, matching: .images)

                frameTrigger(live: phase == .live)

                sideButton("rectangle.portrait", String(localized: "game.photo.card_only", defaultValue: "Carte seule", bundle: .main),
                           id: "game.photo.card_only") { Task { await session.chooseCard() } }
            }
            .padding(.bottom, MeeshySpacing.lg)
        }
    }

    /// Un geste de côté de la bande de prise : le disque de verre du kit, centré sur la hauteur de la case du cadre.
    private func sideButton(_ symbol: String, _ label: String, id: String, action: @escaping () -> Void) -> some View {
        MeeshyGlassButton(systemImage: symbol, label: label, size: .s48, tone: .deep, action: action)
            .accessibilityIdentifier(id)
            .frame(height: ComposerLookStripRule.cellSize.height)
    }

    /// La case du cadre choisi — celui du moment —, au gabarit de la miniature choisie du composer : le cadre en
    /// réduction, l'anneau blanc, son nom dessous. C'est elle qui déclenche.
    private func frameTrigger(live: Bool) -> some View {
        let cell = ComposerLookStripRule.cellSize
        let scale = cell.width / PhotoFormat.story.size.width
        return VStack(spacing: MeeshySpacing.xxs) {
            GamePhotoCanvasView(
                moment: session.moment,
                dateLabel: GamePhotoComposer.dateLabel(Date()),
                format: .story, background: .card, referral: nil, author: session.author
            )
            .frame(width: PhotoFormat.story.size.width, height: PhotoFormat.story.size.height)
            .scaleEffect(scale, anchor: .topLeading)
            .frame(width: cell.width, height: cell.height, alignment: .topLeading)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous)
                .strokeBorder(Color.white, lineWidth: 3))
            .opacity(live ? 1 : 0.4)
            .shadow(color: .black.opacity(0.35), radius: 4, y: 1)
            Text(session.moment.title)
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .bold))
                .foregroundColor(.white)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .frame(maxWidth: cell.width + MeeshySpacing.xxl)
        }
        .contentShape(Rectangle())
        .onTapGesture {
            Task { await session.gesture(.tap, on: .chosenThumbnail) }
        }
        .accessibilityElement()
        .accessibilityLabel(String(localized: "game.photo.frame_trigger.a11y", defaultValue: "Prendre la photo dans le cadre « \(session.moment.title) »", bundle: .main))
        .accessibilityHint(String(localized: "game.photo.frame_trigger.hint", defaultValue: "Enregistrée dans Photos, puis le résultat s’ouvre.", bundle: .main))
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("game.photo.frame_trigger")
        .composerCaptureAccessibilityActions(zone: .chosenThumbnail, context: session.captureContext) { action in
            Task { await session.perform(action) }
        }
        .allowsHitTesting(live)
    }

    private func failureNote(_ failure: CameraFailure) -> some View {
        let text: String
        switch failure {
        case .denied:
            text = String(localized: "game.photo.camera.denied", defaultValue: "Caméra refusée : autorise-la dans les réglages, ou choisis une photo.", bundle: .main)
        case .unsupported:
            text = String(localized: "game.photo.camera.unsupported", defaultValue: "Caméra indisponible : choisis une photo, ou garde la carte seule.", bundle: .main)
        case .unavailable:
            text = String(localized: "game.photo.camera.unavailable", defaultValue: "Caméra indisponible. Choisis une photo dans ta galerie, ou garde la carte seule.", bundle: .main)
        }
        return note(text).accessibilityIdentifier("game.photo.camera.failure")
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
            .foregroundStyle(Color.white)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, MeeshySpacing.xl)
    }

    // MARK: - 3. La frappe en place

    private var striking: some View {
        VStack {
            Spacer(minLength: MeeshySpacing.xl)
            framed { size in
                ZStack {
                    overlay(size: size, background: strikeBackground, strike: session.strike)
                        // Le « Tchak ! » se CÉLÈBRE : le rebond franc du kit, son fondu court sous réduction.
                        .meeshyAnimation(MeeshyMotion.animation(named: .celebrate, reduce: false),
                                         reduced: MeeshyMotion.reducedFade, value: session.strike)
                    Text(String(localized: "game.mint.tchak", defaultValue: "Tchak !", bundle: .main))
                        .font(MeeshyFont.relative(34, weight: .heavy, design: .rounded))
                        .foregroundStyle(MeeshyColors.warning)
                        .opacity(session.strike)
                        .offset(y: size.height * 0.12)
                }
            }
            Spacer(minLength: MeeshySpacing.xl)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(String(localized: "game.photo.striking", defaultValue: "Mee et Meo frappent le moment dans la photo", bundle: .main))
    }

    private var strikeBackground: GamePhotoCanvasView.Background {
        guard let frozen = session.frozen else { return .card }
        return .photo(frozen, mirrored: session.state == .striking(.selfie))
    }

    // MARK: - 4. Le résultat

    private func result(kept: Bool?) -> some View {
        VStack(spacing: MeeshySpacing.md) {
            Spacer(minLength: MeeshySpacing.xl)
            if let composed = session.composed {
                Image(uiImage: squareFormat ? composed.square : composed.story)
                    .resizable()
                    .scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
                    .accessibilityLabel(String(localized: "game.photo.preview", defaultValue: "Aperçu : \(session.moment.title)", bundle: .main))
                    .overlay { referralQRMark(squareFormat ? .square : .story) }
                    .padding(.horizontal, MeeshySpacing.lg)
                resultSettings
            }
            resultNotice
            resultActions(kept: kept)
        }
        .sheet(isPresented: $showsShare) {
            if session.composed != nil {
                // L'image, puis le lien de parrainage en texte (#7742) : le même partage, un item de plus.
                ShareSheet(activityItems: session.shareItems(square: squareFormat)) { completed in
                    session.shared(completed: completed)
                }
            }
        }
    }

    /// Le format, puis le lien d'invitation et la Flamme, que l'utilisateur retire chacun d'un geste.
    @ViewBuilder
    private var resultSettings: some View {
        Picker("", selection: Binding(get: { session.squareFormat }, set: { session.chooseFormat(square: $0) })) {
            Text(String(localized: "game.photo.format.story", defaultValue: "9:16 · story", bundle: .main)).tag(false)
            Text(String(localized: "game.photo.format.square", defaultValue: "1:1 · profil", bundle: .main)).tag(true)
        }
        .pickerStyle(.segmented)
        .padding(.horizontal, MeeshySpacing.xl)
        // Le lien d'invitation et la Flamme se retirent chacun d'un geste (conformité H-2) : l'utilisateur
        // voit la carte telle qu'elle partira. Sans jeton, l'aperçu montre l'emplacement du lien en pointillé :
        // « Partager » le crée, et la carte part avec le vrai lien. Sans rien de lisible, rien à régler.
        if session.offersLinkChoice {
            Toggle(isOn: Binding(get: { session.linkOnCard }, set: { session.setLinkOnCard($0) })) {
                Text(String(localized: "game.referral.link_toggle", defaultValue: "Mon lien d'invitation sur la carte", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                    .foregroundStyle(Color.white)
            }
            .tint(MeeshyColors.brandPrimary)
            .padding(.horizontal, MeeshySpacing.xl)
            .accessibilityIdentifier("game.photo.link_toggle")
        }
        if session.hasFlame, session.referral != nil {
            Toggle(isOn: Binding(get: { session.flameOnCard }, set: { session.setFlameOnCard($0) })) {
                Text(String(localized: "game.referral.flame_toggle", defaultValue: "Ma Flamme sur la carte", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                    .foregroundStyle(Color.white)
            }
            .tint(MeeshyColors.warning)
            .padding(.horizontal, MeeshySpacing.xl)
            .accessibilityIdentifier("game.photo.flame_toggle")
        }
    }

    /// L'avis reste du TEXTE : quand il propose Photos, c'est le « Enregistrer » de la rangée qui se met en avant.
    @ViewBuilder
    private var resultNotice: some View {
        if let notice = session.notice {
            Text(notice.text)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                .foregroundStyle(notice.tone == .good ? MeeshyColors.success : MeeshyColors.errorSoft)
                .multilineTextAlignment(.center)
                .padding(.horizontal, MeeshySpacing.xl)
                .accessibilityIdentifier("game.photo.notice")
        }
    }

    /// Les trois gestes du résultat : les actions libellées du kit (K32) dans un groupe de verre.
    private func resultActions(kept: Bool?) -> some View {
        let highlightsSave = PhotoNotice.highlightsSave(session.notice, showsSave: session.showsSave)
        return MeeshyGlassGroup {
            HStack(spacing: MeeshySpacing.sm) {
                // « Enregistrer » n'existe que s'il sert : une prise déjà dans Photos avec ce cadre ne le montre pas (#10284).
                if session.showsSave {
                    MeeshyLabeledAction(title: String(localized: "game.photo.save", defaultValue: "Enregistrer", bundle: .main),
                                        systemImage: "square.and.arrow.down", kind: highlightsSave ? .active : .normal) {
                        Task { await session.save() }
                    }
                    .scaleEffect(highlightsSave ? GamePhotoFlowView.highlightScale : 1)
                    .accessibilityIdentifier("game.photo.save")
                }
                MeeshyLabeledAction(title: String(localized: "game.photo.share", defaultValue: "Partager", bundle: .main),
                                    systemImage: "square.and.arrow.up") {
                    // Le jeton se crée AU TOUCHER, la carte est recomposée avec le vrai lien, puis la feuille s'ouvre.
                    Task {
                        await session.prepareShare()
                        showsShare = true
                    }
                }
                .accessibilityIdentifier("game.photo.share")
                MeeshyLabeledAction(title: kept == true
                    ? String(localized: "game.photo.kept", defaultValue: "Gardée", bundle: .main)
                    : String(localized: "game.photo.keep", defaultValue: "Garder", bundle: .main),
                                    systemImage: kept == true ? "checkmark.circle.fill" : "book.closed") {
                    Task { await session.keep() }
                }
                .accessibilityIdentifier("game.photo.keep")
            }
        }
        .meeshyMotion(.morph, value: highlightsSave)
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.bottom, MeeshySpacing.lg)
    }

    /// Le rebond DISCRET qui met « Enregistrer » en avant pendant l'avis.
    static let highlightScale: CGFloat = 1.08

    // MARK: - Briques

    private func message(_ text: String) -> some View {
        Text(text)
            .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .medium))
            .foregroundStyle(Color.white)
            .multilineTextAlignment(.center)
            .padding(MeeshySpacing.xl)
    }

    /// Un cadre 9:16 qui tient dans l'écran, l'aperçu comme la frappe.
    private func framed<Inner: View>(@ViewBuilder _ inner: @escaping (CGSize) -> Inner) -> some View {
        GeometryReader { proxy in
            let ratio = PhotoFormat.story.size.width / PhotoFormat.story.size.height
            let height = min(proxy.size.height, proxy.size.width / ratio)
            let size = CGSize(width: height * ratio, height: height)
            inner(size)
                .frame(width: size.width, height: size.height)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    /// Le carré QR de la carte s'annonce À PART (#9554) : l'image n'est qu'un bloc de pixels pour le lecteur
    /// d'écran, donc un élément est posé SUR le carré, là où le doigt le trouve. Rien sans lien : un
    /// emplacement en pointillé n'est pas un QR code.
    @ViewBuilder
    private func referralQRMark(_ format: PhotoFormat) -> some View {
        if session.referral?.qrLink != nil,
           let qr = GamePhotoLayout.layout(format, referral: true, rightToLeft: GamePhotoLayout.readsRightToLeft()).qr {
            GeometryReader { proxy in
                let scale = proxy.size.width / format.size.width
                Color.clear
                    .frame(width: qr.width * scale, height: qr.height * scale)
                    .contentShape(Rectangle())
                    .accessibilityElement()
                    .accessibilityLabel(String(localized: "game.photo.referral.qr_label", defaultValue: "QR code de ton lien d’invitation", bundle: .main))
                    .accessibilityAddTraits(.isImage)
                    .accessibilityIdentifier("game.photo.referral.qr")
                    .position(x: qr.midX * scale, y: qr.midY * scale)
            }
            .environment(\.layoutDirection, .leftToRight)
        }
    }

    /// Le cadre du moment, dessiné dans l'espace de l'image finale puis mis à l'échelle.
    private func overlay(size: CGSize, background: GamePhotoCanvasView.Background, strike: Double = 1) -> some View {
        let format = PhotoFormat.story
        let scale = size.width / format.size.width
        return GamePhotoCanvasView(
            moment: session.moment,
            dateLabel: GamePhotoComposer.dateLabel(Date()),
            format: format, background: background, strike: strike, referral: session.referral, author: session.author
        )
        .frame(width: format.size.width, height: format.size.height)
        .scaleEffect(scale, anchor: .topLeading)
        .frame(width: size.width, height: size.height, alignment: .topLeading)
        .allowsHitTesting(false)
    }
}
