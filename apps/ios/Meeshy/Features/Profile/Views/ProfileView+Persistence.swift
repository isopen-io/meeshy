import SwiftUI
import PhotosUI
import MeeshySDK
import MeeshyUI

// MARK: - Persistance : chargement des champs, enregistrement optimiste, envoi des images

extension ProfileView {
    func loadUserData() {
        firstName = user?.firstName ?? ""
        lastName = user?.lastName ?? ""
        displayName = user?.displayName ?? user?.username ?? ""
        bio = user?.bio ?? ""
        city = user?.declaredCity ?? ""
        cityCircle = user?.declaredCityCircle
        accentChoice = ProfileAccentChoice(wire: user?.profileAccentColor)
        systemLanguage = user?.systemLanguage ?? "fr"
        regionalLanguage = user?.regionalLanguage ?? ""
        customDestinationLanguage = user?.customDestinationLanguage ?? ""
        editSettings = ProfileEditSettings.make(user: user)
    }

    /// L'image choisie se lit puis se décode hors du fil principal, l'anneau posé sur elle dès le choix (#26812). Une
    /// image illisible le dit ; choisir une autre image entre-temps remplace la lecture en cours.
    func loadImageForEditor(from item: PhotosPickerItem, as slot: ProfileImageSlot, present: @escaping (UIImage) -> Void) {
        readingImages[slot] = item
        Task {
            let image = await EntityImageIntake.image(from: item)
            guard readingImages[slot] == item else { return }
            readingImages[slot] = nil
            guard let image else {
                clearPickedItem(slot)
                HapticFeedback.error()
                showError(ProfileEditImageCopy.retouchFailed)
                return
            }
            present(image)
        }
    }

    private func clearPickedItem(_ slot: ProfileImageSlot) {
        switch slot {
        case .avatar: avatarItem = nil
        case .banner: bannerItem = nil
        }
    }

    /// Entrer en édition et en sortir font paraître et partir le nom, les sélecteurs d'image et les chevrons : la
    /// bascule passe par une transaction animée, immédiate sous « réduire les animations ».
    func setEditing(_ editing: Bool) {
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { isEditing = editing }
    }

    /// La note d'un enregistrement refusé paraît et part dans une transaction animée, immédiate sous « réduire les
    /// animations ».
    func showError(_ message: String?) {
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { errorMessage = message }
    }

    // MARK: - Actions

    /// Hors ligne : la requête entre dans la file durable UNIQUE
    /// (`OfflineQueue`, genre `.updateProfile`, #24933) et se rejoue au retour
    /// du réseau ; l'apply optimiste reste en place.
    ///
    /// Elle y gagne ce que la file des réglages n'avait pas : la pastille de
    /// synchro la montre, un budget de rejeu la borne, et un second
    /// enregistrement fait avant le retour du réseau se FUSIONNE au premier
    /// champ par champ au lieu de partir deux fois. L'adresse n'est plus
    /// persistée du tout — son dispatcher la porte une fois, donc il n'y a plus
    /// de chaîne qui puisse 404 pour toujours au rejeu.
    ///
    /// L'optimiste ne se défait QUE si la file refuse : c'est alors, et
    /// seulement alors, que l'écran mentirait.
    private func queueOfflineSave(_ request: UpdateProfileRequest, rollingBackTo original: MeeshyUser) {
        Task {
            guard await ProfileSaveTransport().queue(request) else {
                authManager.currentUser = original
                setEditing(true)
                HapticFeedback.error()
                showError(String(localized: "profile.save.error", defaultValue: "Erreur lors de l'enregistrement", bundle: .main))
                return
            }
            FeedbackToastManager.shared.showSuccess(String(
                localized: "profile.save.queued",
                defaultValue: "Enregistré, envoi au retour du réseau",
                bundle: .main
            ))
        }
    }

    func saveProfile() {
        guard let original = authManager.currentUser else { return }
        showError(nil)

        let identityEdits = (
            firstName: Self.identityValueToSend(firstName, original: original.firstName),
            lastName: Self.identityValueToSend(lastName, original: original.lastName),
            displayName: Self.identityValueToSend(displayName, original: original.displayName)
        )
        if let refusal = Self.identityRefusalMessage(
            firstName: identityEdits.firstName,
            lastName: identityEdits.lastName,
            displayName: identityEdits.displayName
        ) {
            HapticFeedback.error()
            showError(refusal)
            return
        }

        // Optimistic update — apply the edits to the local user immediately
        // so the UI reflects them without waiting for the round-trip. Server
        // response replaces this with the canonical form on success; on
        // failure we roll back to the snapshot and re-open the editor.
        let voicePublicEdit = editSettings.voicePublicToSend(original: original)
        let optimistic = original.applyingProfileEdits(
            firstName: identityEdits.firstName,
            lastName: identityEdits.lastName,
            displayName: identityEdits.displayName,
            bio: Self.changedOrNil(bio, original: original.bio),
            systemLanguage: systemLanguage.isEmpty ? nil : systemLanguage,
            regionalLanguage: Self.changedOrNil(regionalLanguage, original: original.regionalLanguage),
            customDestinationLanguage: Self.changedOrNil(customDestinationLanguage, original: original.customDestinationLanguage),
            voicePublic: voicePublicEdit
        )
        let cityEdit = Self.cityEditToSend(typed: city, circle: cityCircle, original: original)
        let changesCity = cityEdit.city != nil || cityEdit.circle != nil
        let accentEdit = Self.accentEditToSend(accentChoice, original: original)
        let withCity = changesCity
            ? optimistic.withDeclaredCity(ProfileCity.normalized(city), circle: cityCircle)
            : optimistic
        authManager.currentUser = accentEdit.map { withCity.withProfileAccent($0.wire) } ?? withCity
        setEditing(false)
        HapticFeedback.success()

        let request = UpdateProfileRequest(
            firstName: identityEdits.firstName,
            lastName: identityEdits.lastName,
            displayName: identityEdits.displayName,
            bio: Self.changedOrNil(bio, original: original.bio),
            systemLanguage: systemLanguage.isEmpty ? nil : systemLanguage,
            regionalLanguage: Self.changedOrNil(regionalLanguage, original: original.regionalLanguage),
            customDestinationLanguage: Self.changedOrNil(customDestinationLanguage, original: original.customDestinationLanguage),
            voicePublic: voicePublicEdit,
            city: cityEdit.city,
            cityCircle: cityEdit.circle,
            profileAccentColor: accentEdit
        )
        send(request, rollingBackTo: original)
    }

    /// Offline path — the request goes into the single durable queue so it replays automatically once
    /// connectivity returns. The optimistic UI is already in place; the user gets a confirmation toast.
    private func send(_ request: UpdateProfileRequest, rollingBackTo original: MeeshyUser) {
        if NetworkMonitor.shared.isOffline {
            queueOfflineSave(request, rollingBackTo: original)
            return
        }

        isSaving = true
        Task {
            do {
                let updatedUser = try await UserService.shared.updateProfile(request)
                authManager.currentUser = Self.mergingServerUser(updatedUser, onto: authManager.currentUser)
            } catch {
                // Rollback to the pre-edit snapshot so the user can fix the issue.
                authManager.currentUser = original
                setEditing(true)
                HapticFeedback.error()
                showError(error.localizedDescription)
            }
            isSaving = false
        }
    }

    func uploadAvatar(_ image: UIImage) {
        upload(image, as: .avatar)
    }

    func uploadBanner(_ image: UIImage) {
        upload(image, as: .banner)
    }

    /// La photo ou la bannière part, puis le compte servi se fond sur l'utilisateur courant. Un échec se dit UNE fois,
    /// sur l'image concernée, qui garde de quoi recommencer (#25583) : ni toast en double, ni bandeau qui s'efface seul.
    private func upload(_ image: UIImage, as slot: ProfileImageSlot) {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { failedUpload = nil }
        setUploading(true, slot)
        Task {
            do {
                let updatedUser = try await ProfileImageUploader().upload(image, as: slot)
                authManager.currentUser = Self.mergingServerUser(updatedUser, onto: authManager.currentUser)
                FeedbackToastManager.shared.showSuccess(slot == .avatar
                    ? String(localized: "profile.avatar.updated", bundle: .main)
                    : String(localized: "profile.banner.updated", bundle: .main))
            } catch {
                HapticFeedback.error()
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    failedUpload = ProfileFailedUpload(slot: slot, image: image)
                }
            }
            setUploading(false, slot)
        }
    }

    /// « Réessayer », posé sur l'image en échec : la même image repart.
    func retryFailedUpload() {
        guard let failedUpload else { return }
        upload(failedUpload.image, as: failedUpload.slot)
    }

    private func setUploading(_ uploading: Bool, _ slot: ProfileImageSlot) {
        switch slot {
        case .avatar: isUploadingAvatar = uploading
        case .banner: isUploadingBanner = uploading
        }
        // Une image choisie pendant l'envoi se lit encore : elle garde sa place.
        if !uploading, readingImages[slot] == nil { clearPickedItem(slot) }
    }
}
