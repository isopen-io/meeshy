package me.meeshy.app.profile

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import java.util.concurrent.ExecutorService
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.job

/**
 * La fin d'un témoin qui travaille sur un VRAI fil : attendre que [viewModel] ait fini d'y travailler avant de rendre
 * `Dispatchers.Main`. Arrêté sans attendre, le fil reprenait après `resetMain`, et l'échec tombait sur le témoin suivant.
 */
internal suspend fun ExecutorService.finishWith(viewModel: ViewModel) {
    viewModel.viewModelScope.coroutineContext.job.cancelAndJoin()
    shutdown()
}
