package me.meeshy.app.kernel

import androidx.compose.runtime.Composable
import me.meeshy.ui.component.capture.SecureWindow

/**
 * Le pendant Android du `KernelPrivacyShield` d'iOS (#23850) : tant que le Kernel est à l'écran, sa fenêtre sort NOIRE
 * de toute capture et de l'aperçu du sélecteur d'apps. Le Kernel se présente en feuille, donc dans SA fenêtre : le
 * drapeau se pose sur la fenêtre la plus proche, jamais sur celle de l'activité dessous. Dans le panneau d'ajout, cette
 * fenêtre est celle du fil : en se fermant, le Kernel n'en retire pas la protection qu'un autre demande ([SecureWindow]).
 */
@Composable
internal fun KernelSecureWindow() = SecureWindow()
