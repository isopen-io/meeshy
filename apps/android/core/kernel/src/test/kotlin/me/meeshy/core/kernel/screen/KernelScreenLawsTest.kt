package me.meeshy.core.kernel.screen

import com.google.common.truth.Truth.assertThat
import java.time.LocalDate
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelProblem
import org.junit.Test

class KernelScreenLawsTest {

    private val today = LocalDate.of(2026, 12, 13)

    @Test
    fun `le sixième chiffre soumet le code, le remet à zéro et garde ses points tant que le pavé le tient`() {
        var entry = KernelPinEntry()
        listOf("1", "9", "4", "7", "2").forEach { entry = entry.tap(it).entry }
        assertThat(entry.filledCount(holding = false)).isEqualTo(5)

        val last = entry.tap("8")

        assertThat(last.submitted).isEqualTo("194728")
        assertThat(last.entry.code).isEmpty()
        assertThat(last.entry.filledCount(holding = true)).isEqualTo(6)
        assertThat(last.entry.filledCount(holding = false)).isEqualTo(0)
        assertThat(last.entry.tap("3").entry.filledCount(holding = true)).isEqualTo(1)
    }

    @Test
    fun `effacer retire le dernier chiffre et ne soumet rien`() {
        val entry = KernelPinEntry().tap("1").entry.tap("2").entry.tap(KernelPinEntry.DELETE)
        assertThat(entry.submitted).isNull()
        assertThat(entry.entry.code).isEqualTo("1")
        assertThat(KernelPinEntry().tap(KernelPinEntry.DELETE).entry.code).isEmpty()
    }

    @Test
    fun `un code se confirme une fois, deux codes différents se refusent et recommencent`() {
        val first = KernelNewCodeFlow().receive("194728", today)
        assertThat(first.step).isEqualTo(KernelNewCodeFlow.Step.Confirm)

        assertThat(first.flow.receive("194728", today).step).isEqualTo(KernelNewCodeFlow.Step.Save("194728"))

        val mismatch = first.flow.receive("194729", today)
        assertThat(mismatch.step).isEqualTo(KernelNewCodeFlow.Step.Rejected(KernelCodeRejection.MISMATCH))
        assertThat(mismatch.flow.receive("194729", today).step).isEqualTo(KernelNewCodeFlow.Step.Confirm)
    }

    @Test
    fun `un code trivial se refuse avant toute confirmation`() {
        assertThat(KernelCodeRule.rejection("12345", today)).isEqualTo(KernelCodeRejection.TOO_SHORT)
        assertThat(KernelCodeRule.rejection("777777", today)).isEqualTo(KernelCodeRejection.REPEATED)
        assertThat(KernelCodeRule.rejection("345678", today)).isEqualTo(KernelCodeRejection.SEQUENCE)
        assertThat(KernelCodeRule.rejection("876543", today)).isEqualTo(KernelCodeRejection.SEQUENCE)
        assertThat(KernelCodeRule.rejection("140792", today)).isEqualTo(KernelCodeRejection.DATE)
        assertThat(KernelCodeRule.rejection("19920714", today)).isEqualTo(KernelCodeRejection.DATE)
        assertThat(KernelCodeRule.rejection("194728", today)).isNull()
        assertThat(KernelCodeRule.rejection("310299", today)).isNull()
        assertThat(KernelNewCodeFlow().receive("777777", today).step)
            .isEqualTo(KernelNewCodeFlow.Step.Rejected(KernelCodeRejection.REPEATED))
    }

    @Test
    fun `une touche frappée s'allume et lance un anneau qui s'efface, sans anneau quand les animations sont supprimées`() {
        assertThat(KernelPinPadLook.keyGlow(pressed = true)).isGreaterThan(0.2f)
        assertThat(KernelPinPadLook.keyGlow(pressed = false)).isEqualTo(0f)
        assertThat(KernelPinPadLook.haloAlpha(0f)).isGreaterThan(0.5f)
        assertThat(KernelPinPadLook.haloAlpha(1f)).isEqualTo(0f)
        assertThat(KernelPinPadLook.haloScale(1f)).isGreaterThan(KernelPinPadLook.haloScale(0f))
        assertThat(KernelPinPadLook.showsHalo(taps = 0, reduceMotion = false)).isFalse()
        assertThat(KernelPinPadLook.showsHalo(taps = 1, reduceMotion = false)).isTrue()
        assertThat(KernelPinPadLook.showsHalo(taps = 1, reduceMotion = true)).isFalse()
    }

    @Test
    fun `les points pleins grossissent, et ondulent l'un après l'autre seulement pendant la vérification`() {
        assertThat(KernelPinPadLook.dotScale(filled = true)).isEqualTo(1.35f)
        assertThat(KernelPinPadLook.dotScale(filled = false)).isEqualTo(1f)
        assertThat(KernelPinPadLook.waves(isWorking = true, reduceMotion = false)).isTrue()
        assertThat(KernelPinPadLook.waves(isWorking = true, reduceMotion = true)).isFalse()
        val quarter = KernelPinPadLook.WAVE_PERIOD_S / 4
        assertThat(KernelPinPadLook.waveScale(0, quarter)).isWithin(1e-4f).of(1.28f)
        assertThat(KernelPinPadLook.waveScale(1, quarter)).isLessThan(1.28f)
        assertThat((0..5).all { KernelPinPadLook.waveScale(it, 0.37) in 1f..1.28f }).isTrue()
    }

    @Test
    fun `une touche prend la place que sa surface lui donne, entre la cible tactile et le plafond`() {
        val phone = KernelPinPadLook.keySide(width = 312f, height = 600f, fontScale = 1f)
        assertThat(phone).isGreaterThan(KernelPinPadLook.SMALLEST_KEY)
        assertThat(phone).isLessThan(KernelPinPadLook.LARGEST_KEY)
        assertThat(4 * phone + 3 * KernelPinPadLook.rowGap(phone)).isAtMost(600f - 270f + 0.5f)

        assertThat(KernelPinPadLook.keySide(width = 900f, height = 1_200f, fontScale = 1f)).isEqualTo(KernelPinPadLook.LARGEST_KEY)
        assertThat(KernelPinPadLook.keySide(width = 312f, height = 300f, fontScale = 1f)).isEqualTo(KernelPinPadLook.SMALLEST_KEY)
        assertThat(KernelPinPadLook.keySide(width = 200f, height = 1_200f, fontScale = 1f)).isLessThan(60f)
        assertThat(KernelPinPadLook.keySide(width = 312f, height = 600f, fontScale = 1.3f)).isLessThan(phone)
    }

    @Test
    fun `le chiffre suit sa touche et la taille du texte, sans s'y rogner`() {
        assertThat(KernelPinPadLook.digitSize(side = 88f, fontScale = 1f)).isGreaterThan(KernelPinPadLook.digitSize(side = 60f, fontScale = 1f))
        assertThat(KernelPinPadLook.digitSize(side = 72f, fontScale = 1.3f)).isGreaterThan(KernelPinPadLook.digitSize(side = 72f, fontScale = 1f))
        assertThat(KernelPinPadLook.digitSize(side = 48f, fontScale = 2f)).isLessThan(48f)
    }

    @Test
    fun `les puces filtrent un seul contenu, Réglages ouvre une feuille et reste épinglée`() {
        assertThat(KernelHomeChip.scrolling).containsExactly(
            KernelHomeChip.RECENTS, KernelHomeChip.CONVERSATIONS, KernelHomeChip.PUBLICATIONS, KernelHomeChip.COMMUNITIES,
            KernelHomeChip.IMAGES, KernelHomeChip.VIDEOS, KernelHomeChip.DOCUMENTS, KernelHomeChip.MUSIC,
        ).inOrder()
        assertThat(KernelHomeChip.HOME).isEqualTo(KernelHomeChip.RECENTS)
        assertThat(KernelHomeChip.SETTINGS.filters).isFalse()
        assertThat(KernelHomeChip.pinned).containsExactly(KernelHomeChip.SETTINGS)
        assertThat(KernelHomeChip.pinned.none { it.filters }).isTrue()
        assertThat(KernelHomeChip.RECENTS.folder).isNull()
        assertThat(KernelHomeChip.MUSIC.folder).isEqualTo(KernelCategory.AUDIO)
        assertThat(KernelHomeChip.IMAGES.showsGrid).isTrue()
        assertThat(KernelHomeChip.DOCUMENTS.showsGrid).isFalse()
    }

    /** #26059 : une passerelle qui ne garde pas de lien n'a pas de puce vide. */
    @Test
    fun `les puces des liens n'existent que si la passerelle en garde`() {
        assertThat(KernelHomeChip.scrolling(servesKept = true)).isEqualTo(KernelHomeChip.scrolling)
        assertThat(KernelHomeChip.scrolling(servesKept = false).none { it.showsKept }).isTrue()
        assertThat(KernelHomeChip.entries.filter { it.showsKept })
            .containsExactly(KernelHomeChip.CONVERSATIONS, KernelHomeChip.PUBLICATIONS, KernelHomeChip.COMMUNITIES)
        assertThat(KernelHomeChip.PUBLICATIONS.folder).isNull()
    }

    /** #26785 : les chats rangés suivent « Récents » ; une pièce à envoyer ne s'y choisit pas. */
    @Test
    fun `la puce Chats n'existe que pour gérer le Kernel, jamais pour y choisir`() {
        assertThat(KernelHomeChip.scrolling(servesKept = true, showsChats = true).take(3))
            .containsExactly(KernelHomeChip.RECENTS, KernelHomeChip.CHATS, KernelHomeChip.CONVERSATIONS).inOrder()
        assertThat(KernelHomeChip.scrolling(servesKept = true)).doesNotContain(KernelHomeChip.CHATS)
        assertThat(KernelHomeChip.CHATS.filters).isTrue()
        assertThat(KernelHomeChip.CHATS.folder).isNull()
        assertThat(KernelHomeChip.CHATS.showsKept).isFalse()
        assertThat(KernelBack.resolve(shown = KernelHomeChip.CHATS)).isEqualTo(KernelBack.LEAVE_FOLDER)
    }

    @Test
    fun `toucher ouvre, choisir montre avant d'envoyer, en sélection un toucher coche`() {
        assertThat(KernelEntryTouch.resolve(picking = false, selecting = false)).isEqualTo(KernelEntryTouch.VIEW)
        assertThat(KernelEntryTouch.resolve(picking = true, selecting = false)).isEqualTo(KernelEntryTouch.PREVIEW_TO_SEND)
        assertThat(KernelEntryTouch.resolve(picking = true, selecting = true)).isEqualTo(KernelEntryTouch.TOGGLE)
    }

    @Test
    fun `la durée d'une vidéo se lit en minutes et secondes, en heures au-delà`() {
        assertThat(KernelDuration.label(12_400)).isEqualTo("0:12")
        assertThat(KernelDuration.label(62_000)).isEqualTo("1:02")
        assertThat(KernelDuration.label(3_723_000)).isEqualTo("1:02:03")
        assertThat(KernelDuration.label(-5)).isEqualTo("0:00")
    }

    @Test
    fun `l'assistant de création se montre sans coffre ou pendant une création`() {
        assertThat(KernelRootLaw.showsSetup(KernelPhase.Intro, settingUp = false)).isTrue()
        assertThat(KernelRootLaw.showsSetup(KernelPhase.Open, settingUp = true)).isTrue()
        val locked = KernelPhase.Locked(KernelLockInfo(0, 3, false, 60_000, false))
        assertThat(KernelRootLaw.showsSetup(locked, settingUp = false)).isFalse()
        assertThat(KernelRootLaw.showsSetup(KernelPhase.Failed(KernelProblem.GENERIC), settingUp = false)).isFalse()
    }

    @Test
    fun `le retour défait la destruction, la sélection, le dossier puis l'assistant, et ne ferme qu'au premier niveau`() {
        val images = KernelHomeChip.IMAGES
        assertThat(KernelBack.resolve(confirmingDestroy = true, selecting = true, shown = images, recreating = true)).isEqualTo(KernelBack.CANCEL_DESTROY)
        assertThat(KernelBack.resolve(selecting = true, shown = images, recreating = true)).isEqualTo(KernelBack.END_SELECTION)
        assertThat(KernelBack.resolve(shown = images, recreating = true)).isEqualTo(KernelBack.LEAVE_FOLDER)
        assertThat(KernelBack.resolve(shown = KernelHomeChip.PUBLICATIONS)).isEqualTo(KernelBack.LEAVE_FOLDER)
        assertThat(KernelBack.resolve(recreating = true)).isEqualTo(KernelBack.LEAVE_ASSISTANT)
        assertThat(KernelBack.resolve()).isEqualTo(KernelBack.CLOSE)
    }
}
