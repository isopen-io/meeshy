import UIKit
import AVFoundation
import MeeshySDK
import os

// MARK: - Configure

extension StoryBackgroundLayer {
    /// Disables implicit CoreAnimation actions for the duration of `block`, so
    /// programmatic `contents`/`videoGravity`/`addSublayer` mutations don't
    /// trigger the default `kCAFadeIn` / opacity animations that cause
    /// 1-frame flashes when the renderer rebuilds layers.
    @MainActor
    static func withDisabledCAActions(_ block: () -> Void) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        block()
        CATransaction.commit()
    }

    /// Applies a user transform to the bg CONTENT (image/video/gradient/color
    /// sublayer) instead of to `self`. The backgroundLayer itself always
    /// covers the full canvas — scaling its content while the layer stays
    /// fixed gives the "zoom inside the bg" UX (Instagram-style), with
    /// `masksToBounds = true` clipping anything that overflows.
    ///
    /// Why not scale `self.transform` ? Because that scales the WHOLE
    /// backgroundLayer relative to the rootLayer parent — the bg overflows
    /// the canvas and the user perceives "everything is zooming" (seen in the
    /// `.background` manipulation layer). Items in
    /// `itemsContainer` (sibling of backgroundLayer) stay in place because
    /// they're not affected by `backgroundLayer.transform`, but the bg
    /// growing past its bounds is what the user sees.
    @MainActor
    public func applyContentTransform(_ t: CATransform3D) {
        Self.withDisabledCAActions {
            // Apply to whichever content sublayer is active. For image and
            // video we scale the content sublayer so the backgroundLayer
            // itself stays put (clipped to canvas bounds via masksToBounds).
            // For solid color (no content sublayer) we fall back to scaling
            // self — visually a no-op because a uniform color fill doesn't
            // change under any affine transform, but it preserves the
            // contract that "applyContentTransform always applies somewhere".
            if let img = contentLayer {
                img.transform = t
                return
            }
            if let pl = avPlayerLayer {
                pl.transform = t
                return
            }
            self.transform = t
        }
    }

    /// Commit le live transform appliqué pendant un geste (pan / pinch /
    /// rotation sur le background) au MODÈLE `transform3D` du layer. Appelé
    /// par `StoryCanvasUIView.handle*.ended` AVANT `slide = updated` pour que
    /// le `configure()` qui suit (déclenché par `slide.didSet → rebuildLayers`)
    /// détecte `nothingChanged` (transform3D == bgTransform construit depuis
    /// le slide mis à jour) et SKIP la reconfiguration des contentLayer
    /// frames — sinon le `contentLayer?.frame = bounds` du chemin reuse-content
    /// sur un sublayer encore transformé produit un glitch visuel au release
    /// ("bg grandi momentanément puis se replace incorrectement").
    @MainActor
    public func commitLiveTransform(_ transform: BackgroundTransform) {
        self.transform3D = transform
        // Idempotent : le drag avait déjà posé `img.transform = t` via
        // `applyContentTransform`. Réappliquer ici garantit la cohérence
        // si un caller appelle `commitLiveTransform` sans `applyContentTransform`
        // préalable (ex. tests).
        applyContentTransform(transform.caTransform())
    }

    /// Loads a UIImage from a URL, supporting both `file://` and HTTP(S) (via
    /// CacheCoordinator with NSCache + disk TTL + dedup). Returns `nil` on any
    /// error — the caller decides whether to fallback to another URL or give up.
    /// Lecture ET décodage vivent hors du MainActor : voir
    /// `StoryLayerImageDecoding`.
    @MainActor
    static func loadImage(from url: URL) async -> UIImage? {
        if url.isFileURL {
            return await StoryLayerImageDecoding.decodedImage(fileAt: url)
        }
        guard let data = try? await CacheCoordinator.shared.images.data(for: url.absoluteString) else {
            return nil
        }
        return await StoryLayerImageDecoding.decodedImage(from: data)
    }

    @MainActor
    public func configure(kind: Kind,
                          transform: BackgroundTransform,
                          geometry: CanvasGeometry,
                          resolver: ((String) -> URL?)?,
                          imageCache: ImageCacheReader?,
                          playerProvider: (any StoryCarrierPlayerProviding)? = nil,
                          letterboxColor: UIColor? = nil,
                          slidePreviewThumbHash: String? = nil,
                          letterboxFillHashes: [String] = [],
                          filter: StoryFilter? = nil,
                          filterIntensity: Float = 1.0,
                          adjustments: ImageAdjustments? = nil, mediaLook: StoryMediaLook? = nil,
                          contentVersion: UInt64 = 0) {
        // FAST PATH ANTI-FLASH :
        // `configure(...)` est appelé à CHAQUE `rebuildLayers()` du canvas
        // (i.e. à chaque slide.didSet, drop d'un élément foreground, lancement
        // preview / viewer, etc.). Le clear+rebuild systématique détachait
        // `contentLayer` puis le recréait vide en attendant un `img.contents`
        // async — visible 1-2 frames comme un FLASH NOIR / TRANSPARENT à
        // travers `StoryCanvasUIView`.
        //
        // Quand l'IDENTITÉ du contenu n'a pas changé (même postMediaId pour
        // image / video, même type pour color/gradient), on garde le
        // `contentLayer` existant et on rafraîchit juste frame + transform.
        // Le bitmap déjà affiché reste à l'écran sans interruption.
        self.playerProvider = playerProvider
        let previousContentIdentity = Self.contentIdentity(for: self.kind)
        let nextContentIdentity = Self.contentIdentity(for: kind)

        // NO-OP DIFF (D3): when kind+transform+geometry are all unchanged AND we
        // already have FINAL visible content, skip the entire configure pipeline.
        // This prevents the flash on text keystrokes that trigger rebuildLayers()
        // → configure() with the same parameters as the previous tick.
        //
        // The "final visible content" check is per-kind because a CALayer is
        // created synchronously for `.image` BEFORE the async fetch stamps the
        // bitmap. If we skipped on `contentLayer != nil` alone, an image whose
        // first fetch failed (offline, dead file://, 404) would never re-trigger
        // — the loader would stay stuck at 0% forever (bug pré-existant aggravé
        // par le diff naïf : audio bg + image bg, ThumbHash bloqué à 0%).
        let hasVisibleContent: Bool = {
            switch kind {
            case .solidColor:
                return backgroundColor != nil && backgroundColor != UIColor.clear.cgColor
            case .gradient:
                return contentLayer is CAGradientLayer
            case .image:
                // Le `contentLayer` est créé synchronement mais reste un layer
                // vide tant que l'async load n'a pas stampé `contents`.
                // `hasFinalContentStamped` est armé exclusivement par les
                // chemins qui stampent un bitmap FINAL (warm cache hit ou
                // bytes téléchargés), jamais par le placeholder ThumbHash —
                // donc tant qu'il est false on doit autoriser un re-trigger.
                return hasFinalContentStamped
            case .video:
                // AVPlayer démarre quasi instantanément ; la présence du layer
                // est suffisante pour considérer le contenu prêt.
                return avPlayerLayer != nil
            }
        }()
        let filterUnchanged = (self.activeFilter == filter)
            && (self.activeFilterIntensity == filterIntensity)
            && (self.lastContentVersion == contentVersion)
        let adjustmentsUnchanged = (self.activeAdjustments == adjustments) && (self.activeMediaLook == mediaLook)
        let sameScene = (previousContentIdentity == nextContentIdentity)
            && (self.transform3D == transform)
            && (self.configuredRenderSize == geometry.renderSize)
            && hasVisibleContent
            && (self.lastContentVersion == contentVersion)
        if sameScene && filterUnchanged && adjustmentsUnchanged { return }

        // **Seul le RENDU change** : un curseur de réglage, un autre
        // filtre : le fond se repeint EN PLACE, sans détacher son contenu. Une
        // image repart de son bitmap brut retenu ; une vidéo garde son player
        // (la lecture ne saute pas) et reçoit la composition de ses réglages.
        if sameScene, restyleInPlace(filter: filter, filterIntensity: filterIntensity, adjustments: adjustments, mediaLook: mediaLook) {
            return
        }

        // **Une reconfiguration qui ne sait pas résoudre son NOUVEAU sujet n'a
        // rien à dire sur l'ANCIEN.**
        //
        // Quand un média de fond reçoit son id SERVEUR (pré-montée aboutie), la
        // couche est reconfigurée sur cette nouvelle identité. Le média n'a pas
        // disparu : **il a changé de nom**, et la couche peut ne pas savoir résoudre
        // le nouveau (`resolved=nil`) — le fond se serait affiché si le
        // téléversement avait duré une seconde de plus.
        //
        // Les deux branches replient sur une ABSENCE, chacune en supposant que la
        // résolution reviendra : la vidéo laisse la couche transparente (« le
        // resolver peut retourner nil 1-2 frames le temps que le postMediaId soit
        // enregistré côté cache ») et l'image sort par un `guard let uiImage else
        // { return }` muet. Ces replis sont justes pour une attente de deux frames ;
        // ici le `nil` est DÉFINITIF — rien ne reconfigure une troisième fois — et
        // une garde écrite pour un état transitoire tient une absence permanente.
        //
        // > **Attendre n'est pas abandonner.** C'est le pendant, un étage plus
        // > bas, du « ne rien faire n'est pas laisser passer » des gestes de
        // > lecture : une décision juste dont l'hypothèse implicite ne tient
        // > plus.
        //
        // ## Ce que cette garde fait, et ce qu'elle NE fait pas
        //
        // Elle refuse la SEULE reconfiguration nuisible : celle qui change
        // l'identité, ne sait pas résoudre la nouvelle, et détruirait un
        // contenu visible. Détruire est une affirmation ; ici la couche n'en a
        // aucune à faire. Tout le reste passe — même identité, identité
        // résolvable, ou absence de contenu à préserver (auquel cas les replis
        // d'origine gardent leur rôle, y compris le placeholder ThumbHash).
        //
        // Elle ne touche PAS au modèle : `self.kind` n'est pas réécrit, donc
        // la couche continue de peindre ce qu'elle peignait, pendant que le
        // document porte bien le nouvel id — c'est lui, et non cette couche,
        // que la publication relit. Une résolution ultérieure du même id
        // repassera d'elle-même par ce point et sera acceptée.
        if hasVisibleContent,
           previousContentIdentity != nextContentIdentity,
           !Self.canResolve(kind, resolver: resolver) {
            storyMediaLog.info("bg configure IGNORÉE — nouvelle identité non résolvable, fond conservé")
            return
        }

        // Reuse the existing content sublayer ONLY when identity AND filter AND
        // content version are unchanged. A filter switch or an in-place bitmap
        // edit (same id, bumped version) must fall through to a fresh fetch +
        // re-stamp so the baked filter / edited pixels actually update.
        let canReuseContent = (previousContentIdentity == nextContentIdentity)
            && (contentLayer != nil)
            && filterUnchanged
            && adjustmentsUnchanged

        self.kind = kind
        self.transform3D = transform
        setLook(filter: filter, filterIntensity: filterIntensity, adjustments: adjustments, mediaLook: mediaLook)
        self.lastContentVersion = contentVersion
        self.frame = CGRect(origin: .zero, size: geometry.renderSize)
        self.configuredRenderSize = geometry.renderSize

        if canReuseContent {
            // Même contenu visuel : on garde le sublayer en place pour éviter
            // un détachement transitoire. Resync frame (resize du canvas) +
            // transform (pinch / pan utilisateur sur l'image bg) + gravity
            // (changement de videoFitMode via double-tap, sans rebuild).
            //
            // CoreAnimation footgun : assigner `.frame` à un layer dont le
            // `.transform` est non-identité donne des bounds/position INDÉFINIS
            // (le frame setter suppose transform == identité). Pendant un drag
            // du fond, `updateManipulatedItemLayer → applyContentTransform` a
            // posé un transform live sur `contentLayer` SANS mettre à jour
            // `transform3D` ; au `.ended`, ce `rebuildLayers → configure` arrive
            // donc ici avec un sublayer encore transformé. Sans reset préalable,
            // `frame = bounds` corromprait les bounds (÷ scale du drag) et le
            // fond « reviendrait à sa position initiale » au relâchement, alors que
            // le mini-preview resterait correct (piloté par `mediaObjects[bg]`).
            // On remet le transform à l'identité AVANT de réécrire le frame,
            // puis `applyContentTransform` réapplique le transform résolu. Ce
            // chemin est atteint parce que l'unification BG/FG n'a plus de seam
            // `commitLiveTransform` qui le court-circuitait via `nothingChanged`.
            Self.withDisabledCAActions {
                contentLayer?.transform = CATransform3DIdentity
                avPlayerLayer?.transform = CATransform3DIdentity
                contentLayer?.frame = bounds
                avPlayerLayer?.frame = bounds
            }
            // Transform appliqué au CONTENT, pas à self : le backgroundLayer
            // reste fixe (couvre tout le canvas) et seul son contenu zoom /
            // pan dedans (Instagram-style "zoom inside bg").
            applyContentTransform(transform.caTransform())

            // Refresh gravity for the new videoFitMode override. Auto cases
            // (override nil) need the naturalSize to compute — for video,
            // attachBackgroundPlayer's Task already wrote the resolved gravity,
            // so we only override here when the user explicitly chose fit/fill.
            // For image, contentsGravity is already periodically refreshed by
            // the async load Task each time it stamps a new bitmap; here we
            // pick up the override change immediately.
            if let override = transform.videoFitMode {
                let videoGravity: AVLayerVideoGravity = (override == "fit") ? .resizeAspect : .resizeAspectFill
                let imageGravity: CALayerContentsGravity = (override == "fit") ? .resizeAspect : .resizeAspectFill
                Self.withDisabledCAActions {
                    avPlayerLayer?.videoGravity = videoGravity
                    if let img = contentLayer, !(img is CAGradientLayer) {
                        img.contentsGravity = imageGravity
                    }
                    // Letterbox color refresh : same logic as initial paint.
                    if videoGravity == .resizeAspect || imageGravity == .resizeAspect {
                        backgroundColor = letterboxColor?.cgColor ?? UIColor.clear.cgColor
                    }
                }
            }
            // Le double-tap OUVRE ou REFERME les bandes sans rebuild : elles se
            // peignent (ou se retirent) ici, sur le même geste qui change la
            // gravity. Sans cette ligne, basculer en AJUSTÉ laisserait la bande
            // nue jusqu'au prochain rebuild — un même geste avec deux résultats,
            // selon un chemin que l'auteur ne voit pas.
            refreshLetterboxFill(hashes: letterboxFillHashes)
            return
        }

        // Clear existing content
        contentLayer?.removeFromSuperlayer()
        letterboxFillLayer?.removeFromSuperlayer()
        letterboxFillLayer = nil
        letterboxSourceImage = nil
        releaseBackgroundPlayer()
        contentLayer = nil
        stampedSource = nil
        backgroundVideoLookTask?.cancel()
        backgroundVideoLookTask = nil
        appliedBackgroundVideoLook = nil
        attachedVideoAsset = nil
        // Reset readiness flag — sera re-armé par les fast-paths (warm hit /
        // HTTP load) en `case .image`. Couleur / gradient n'utilisent pas ce
        // flag (ils ont leur propre chemin `.solidColor` / `.gradient` dans
        // `scheduleContentReadyEvaluation`).
        hasFinalContentStamped = false

        switch kind {
        case .solidColor(let color):
            backgroundColor = color.cgColor
            // Overlay the slide-level thumbHash ON TOP of the solid color so
            // the preview image is visible during loading AND after (until
            // foreground media stamps a real bitmap): the thumbHash or thumbnail of
            // the story goes above the flat colour, not below it. Without this,
            // color-only stories with a published thumbHash would show only the flat
            // colour and the preview would be confined to the letterbox bands via
            // `storyBlurredBackdrop`.
            stampSlidePreviewThumbHashLayerIfAvailable(slidePreviewThumbHash)
        case .gradient(let colors, let direction):
            backgroundColor = nil
            let g = CAGradientLayer()
            g.frame = bounds
            g.colors = colors.map { $0.cgColor }
            switch direction {
            case .topToBottom:
                g.startPoint = CGPoint(x: 0.5, y: 0); g.endPoint = CGPoint(x: 0.5, y: 1)
            case .leftToRight:
                g.startPoint = CGPoint(x: 0, y: 0.5); g.endPoint = CGPoint(x: 1, y: 0.5)
            case .topLeftToBottomRight:
                g.startPoint = .zero; g.endPoint = CGPoint(x: 1, y: 1)
            }
            addSublayer(g)
            contentLayer = g
            // Same overlay logic as solidColor — gradient bg + thumbHash on top.
            stampSlidePreviewThumbHashLayerIfAvailable(slidePreviewThumbHash)
        case .image(let postMediaId, let thumbHash):
            let img = CALayer()
            img.frame = bounds
            // Initial fallback gravity, refined when UIImage loads (warm cache or async)
            img.contentsGravity = {
                if let o = self.transform3D.videoFitMode {
                    return o == "fit" ? .resizeAspect : .resizeAspectFill
                }
                return .resizeAspectFill
            }()
            img.masksToBounds = true
            addSublayer(img)
            contentLayer = img

            // Composer in-place edits live in `loadedImages` keyed by the media
            // object id, but the bg routing key (postMediaId) is the file://
            // mediaURL. Derive the id from the temp filename ({id}.jpg) so an
            // edited bitmap is surfaced — parity with StoryMediaLayer's media.id
            // fallback. Used for the synchronous prime AND the async lookup below.
            let directURLForWarm = Self.directURLIfAny(from: postMediaId)
            let composerKey = directURLForWarm?.deletingPathExtension().lastPathComponent
            let stampId = composerKey ?? postMediaId
            var hasVisual = false

            // (0) SYNCHRONOUS composer-cache prime — an edited bitmap written by
            // the composer (loadedImages[id]) wins over the
            // on-disk file:// (which still holds the ORIGINAL). This is what makes
            // an image edit appear live on the canvas; the filter is baked via
            // `stampFinalImage` so the canvas shows the edited+filtered bitmap.
            if let synchronousReader = imageCache as? ComposerImageCacheReader,
               let edited = (composerKey.flatMap { synchronousReader.images[$0] }) ?? synchronousReader.images[postMediaId] {
                stampFinalImage(edited, imageId: stampId, on: img)
                hasVisual = true
            }

            // (1) Warm NSCache hit (revisited story) → stamp directly (filtered),
            // no ThumbHash placeholder flash.
            let warmURL: URL? = directURLForWarm ?? resolver?(postMediaId)
            if !hasVisual, let warm = warmURL,
               let warmImage = CacheCoordinator.warmedImage(for: warm.absoluteString) {
                stampFinalImage(warmImage, imageId: stampId, on: img)
                hasVisual = true
            }

            // Synchronous thumbHash placeholder (si pas de hit cache chaud).
            if !hasVisual,
               let hash = thumbHash,
               let placeholderImage = ThumbHashDecoder.decodeIfAvailable(hash) {
                Self.withDisabledCAActions {
                    img.contents = CanvasImageOrientation.displayCGImage(placeholderImage)
                }
                hasVisual = true
            }

            // Toujours `.clear` : le parent (`StoryCanvasUIView` lui-même
            // déjà `.clear`, qui laisse voir le composer ou le viewer
            // derrière) porte le fond cinéma. Un `.black` cgColor en fallback
            // "aucun visuel" ferait flasher cette couche NOIR ~1 frame pendant les
            // transitions (slide change, rebuildLayers pendant un edit /
            // validation d'élément), avant que le bitmap réel arrive — un
            // scintillement. Garder `.clear` rend la couche
            // muette pendant la latence d'async ; le parent reste visible.
            backgroundColor = letterboxColor?.cgColor ?? UIColor.clear.cgColor

            // Charge le bitmap réel par-dessus le placeholder thumbHash.
            // Trois sources, dans l'ordre : (1) cache image fourni par le
            // reader (preview composer via `PreloadedImageCacheReader`, ou un
            // cache disque), (2) URL directe embarquée dans `postMediaId`
            // (file:// du composer après PhotosPicker, ou URL distante),
            // (3) resolver `postMediaId` distant → URL → cache global.
            //
            // Le chemin (3) n'est pas imbriqué dans un `if let imageCache` : le viewer
            // en ligne passe `imageCache: nil` (seul le preview en fournit un), et une
            // story publiée dont le background référence un `postMediaId` distant ne
            // chargerait jamais son image (rectangle noir + loader infini, le timer ne
            // démarrant jamais car `onContentReady` ne se déclencherait pas). Le
            // chemin (3) est gardé par le `resolver` seul, et passe
            // par `CacheCoordinator.shared.images` (NSCache → disque TTL 1 an →
            // réseau, requêtes dédupliquées) : une slide déjà vue — ou
            // préchauffée par le prefetcher — s'affiche sans re-télécharger.
            let directURL = Self.directURLIfAny(from: postMediaId)
            let imageCacheReader = imageCache
            let urlResolver = resolver
            if directURL != nil || imageCacheReader != nil || urlResolver != nil {
                Task { @MainActor [weak self, weak img] in
                    // (1) Composer/disk cache — try the media-id key first (edited
                    // bitmap), then the routing key (published / disk). Filtered via
                    // stampFinalImage so the baked filter survives the async path.
                    if let imageCacheReader {
                        var cached: UIImage? = nil
                        if let key = composerKey { cached = await imageCacheReader.cachedImage(for: key) }
                        if cached == nil { cached = await imageCacheReader.cachedImage(for: postMediaId) }
                        if let cached {
                            self?.stampFinalImage(cached, imageId: stampId, on: img)
                            return
                        }
                    }
                    // (2) URL directe embarquée, sinon (3) resolver distant.
                    // Stories publiées avant le `sanitizedForServerPublish()`
                    // peuvent contenir un `file://` mediaURL pointant vers la
                    // sandbox de l'auteur, inaccessible côté lecteur. Plus
                    // largement, n'importe quelle erreur sur l'URL primaire
                    // (404, timeout, network error, fichier supprimé...) doit
                    // déclencher un fallback sur l'URL canonique CDN obtenue
                    // via le postMediaId (resolver) — c'est la vérité serveur,
                    // toujours valide tant que le post existe.
                    let primary = directURL ?? urlResolver?(postMediaId)
                    guard let url = primary else { return }

                    var loadedImage: UIImage? = await Self.loadImage(from: url)
                    if loadedImage == nil,
                       let fallback = urlResolver?(postMediaId),
                       fallback != url {
                        loadedImage = await Self.loadImage(from: fallback)
                    }

                    guard let uiImage = loadedImage else { return }
                    self?.stampFinalImage(uiImage, imageId: stampId, on: img)
                }
                break
            }
        case .video(let postMediaId, let looping, let mute, let thumbHash):
            // Édition composer : même fallback URL directe qu'en image.
            let resolvedURL: URL? = {
                if let direct = Self.directURLIfAny(from: postMediaId) { return direct }
                return resolver?(postMediaId)
            }()
            storyMediaLog.info("bg video configure id=\(postMediaId.suffix(24), privacy: .public) resolved=\(resolvedURL?.absoluteString.suffix(40) ?? "nil", privacy: .public)")
            guard let remoteURL = resolvedURL else {
                // Pas d'URL : on laisse le layer transparent, le parent
                // (composer / viewer) porte le fond. Évite un flash noir
                // pendant qu'une vidéo de fond async se résout (le
                // resolver peut retourner nil 1-2 frames le temps que le
                // postMediaId soit enregistré côté cache).
                backgroundColor = letterboxColor?.cgColor ?? UIColor.clear.cgColor
                break
            }

            // Fast-path : fichier local ou cache disque → AVPlayer direct, sans
            // placeholder noir ; la scène du composer y attend la première image
            // sous l'affiche du fond, comme une vidéo posée (#14180).
            if let local = remoteURL.isFileURL ? remoteURL
                : CacheCoordinator.videoLocalFileURL(for: remoteURL.absoluteString) {
                storyMediaLog.info("bg video path=\(remoteURL.isFileURL ? "local-file" : "disk-hit", privacy: .public)")
                backgroundColor = letterboxColor?.cgColor ?? UIColor.clear.cgColor
                attachBackgroundPlayer(url: local, looping: looping, mute: mute,
                                       fitOverride: self.transform3D.videoFitMode)
                videoWaitVeil.cover(avPlayerLayer, playing: local, thumbHash: thumbHash, look: activeMediaLook,
                                    adjustments: activeAdjustments, fitMode: transform3D.videoFitMode)
                break
            }
            storyMediaLog.info("bg video path=cache-miss → readable cache transfer")

            // Cache miss : placeholder ThumbHash dans un sublayer si dispo,
            // sinon on garde le layer transparent (le parent porte le fond
            // cinéma — ne JAMAIS forcer un `.black` ici, ça provoque le
            // flash NOIR transitoire pendant les rebuildLayers).
            if let hash = thumbHash,
               let placeholderImage = ThumbHashDecoder.decodeIfAvailable(hash) {
                let placeholder = CALayer()
                placeholder.frame = bounds
                placeholder.contents = CanvasImageOrientation.displayCGImage(placeholderImage)
                placeholder.contentsGravity = .resizeAspectFill
                placeholder.masksToBounds = true
                addSublayer(placeholder)
                contentLayer = placeholder
            }
            backgroundColor = letterboxColor?.cgColor ?? UIColor.clear.cgColor

            // UN transfert, lu pendant sa course (#9881) : l'asset lit le
            // fichier que le cache écrit — la 1ère frame arrive dès la tête,
            // quelle que soit la taille du clip, et une revisite joue le
            // fichier local. Bloquer sur un téléchargement INTÉGRAL rendrait
            // les grosses stories injouables sur réseau d'appareil ; streamer
            // l'URL ET la télécharger à part en coûtait deux.
            attachBackgroundPlayer(url: remoteURL, looping: looping, mute: mute,
                                   fitOverride: self.transform3D.videoFitMode)
        }

        // **Le remplissage de bande se pose ICI, une seule fois pour les cinq
        // branches** — jamais dans chacune. `insertSublayer(at: 0)` le range
        // sous tout ce que le `switch` vient d'ajouter, quel que soit l'ordre,
        // et une pose par branche aurait divergé au premier `case` ajouté.
        refreshLetterboxFill(hashes: letterboxFillHashes)

        // Transform appliqué au CONTENT — voir `applyContentTransform`.
        applyContentTransform(transform.caTransform())
    }

    /// Stamps the slide-level thumbHash as a sublayer ON TOP of the current
    /// solid color / gradient bg. Used by the `.solidColor` and `.gradient`
    /// cases of `configure(...)` so color-only stories that ship a published
    /// preview show that preview rather than just the flat tint.
    /// No-op when the hash is nil, empty, or fails to decode.
    private func stampSlidePreviewThumbHashLayerIfAvailable(_ thumbHash: String?) {
        guard let hash = thumbHash, !hash.isEmpty,
              let placeholderImage = ThumbHashDecoder.decodeIfAvailable(hash)?.cgImage else {
            return
        }
        let preview = CALayer()
        preview.frame = bounds
        preview.contents = placeholderImage
        preview.contentsGravity = .resizeAspectFill
        preview.masksToBounds = true
        addSublayer(preview)
        contentLayer = preview
    }
}
