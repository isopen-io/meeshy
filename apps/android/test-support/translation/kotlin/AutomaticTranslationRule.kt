package me.meeshy.sdk.translation

import java.util.Locale
import kotlin.coroutines.EmptyCoroutineContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.rules.ExternalResource

/**
 * Le lecteur de ce témoin a CHOISI la traduction automatique : sans ce choix, tout écran sert l'original (#26314).
 * [deviceLocale] épingle le quatrième rang du Prisme quand le témoin en dépend : la langue du poste n'y décide de rien.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AutomaticTranslationRule(private val deviceLocale: Locale? = null) : ExternalResource() {
    private val posted: Locale = Locale.getDefault()

    override fun before() {
        deviceLocale?.let(Locale::setDefault)
        withoutWaking { TranslationDisplaySettings.adoptAccount("translated") }
    }

    override fun after() {
        withoutWaking(TranslationDisplaySettings::reset)
        Locale.setDefault(posted)
    }

    /**
     * Le réglage est celui du processus : le changer réveille les écrans qu'un témoin précédent a laissés, sur un fil
     * principal déjà rendu. Ils se réveillent ici dans une file que personne n'écoule.
     */
    private fun withoutWaking(change: () -> Unit) {
        val hasMain = runCatching { Dispatchers.Main.isDispatchNeeded(EmptyCoroutineContext) }.isSuccess
        if (!hasMain) Dispatchers.setMain(StandardTestDispatcher())
        change()
        if (!hasMain) Dispatchers.resetMain()
    }
}
