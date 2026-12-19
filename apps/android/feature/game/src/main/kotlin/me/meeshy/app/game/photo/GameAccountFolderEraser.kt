package me.meeshy.app.game.photo

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.io.File
import javax.inject.Inject
import me.meeshy.sdk.model.auth.AccountDeletedSignal
import me.meeshy.sdk.session.AccountDeviceDataEraser

/**
 * Un compte supprimé quitte l'appareil avec son jeu (iOS `DeletedAccountRetirement`, #10482) : son dossier
 * `files/MeeshyGame/<compte>` — la Chronique, des photos sans autre exemplaire, et ce que le jeu retient de lui — est
 * effacé. Ce qui ne nomme aucun compte n'efface rien, et le dossier d'un autre compte n'est jamais touché.
 */
class GameAccountFolderEraser(private val filesDir: () -> File) : AccountDeviceDataEraser {

    @Inject
    constructor(@ApplicationContext context: Context) : this({ context.filesDir })

    override fun erase(accountId: String): Boolean {
        if (!AccountDeletedSignal.isAccountId(accountId)) return true
        val folder = GamePhotoNotebook.accountFolder(filesDir(), accountId)
        return !folder.exists() || folder.deleteRecursively()
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface GameAccountFolderEraserModule {
    @Binds
    @IntoSet
    fun eraser(eraser: GameAccountFolderEraser): AccountDeviceDataEraser
}
