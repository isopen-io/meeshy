# Le jeton se renouvelle avant la mise en file, jamais dans le fil d'un appel (2026-12-28, #26657)

**Décision.** OkHttp ne tient que cinq appels à la fois par hôte. Cinq lectures parties sous un jeton échu attendaient leur renouvellement dans leur propre fil, donc dans les cinq créneaux, et le renouvellement faisait la queue derrière elles : plus rien ne passait.
- **Un appel de Retrofit attend son jeton AVANT d'entrer dans la file** (`RenewingCallFactory`), sous l'échelle de rejeu, donc à chaque essai. Cette attente ne tient ni fil ni créneau. Un envoi demandé sous un compte quitté pendant l'attente ne part pas sous le suivant.
- **`POST /auth/refresh` a son propre répartiteur** (`MeeshyApi.renewalApi`), sur le même client : même épinglage, mêmes en-têtes. Un 401 se renouvelle encore dans le fil de son appel, l'`Authenticator` d'OkHttp l'exige ; il ne peut plus retenir ce qu'il attend.
- **Il n'est jamais rejoué.** Une passerelle qui se vide répond une fois, l'appel part sous le jeton détenu, et le renouvellement suivant attend trente secondes, comme sur le web. Le premier 401 prouve qu'elle répond de nouveau et redemande aussitôt.
- **Un seul vol, partagé par la même session, réussi ou non** (`SessionRefresher`). Avant, chaque demande en attente relançait le sien après un échec.
- **Quitter l'écran interrompt l'attente, jamais le vol.** La passerelle change la génération du jeton dès qu'elle répond : un renouvellement coupé en route perdrait le jeton neuf.
- `ProactiveRefreshInterceptor` reste, sur la même règle (`SessionRefresher.jwtToRenewBefore`), pour ce qui ne passe pas par Retrofit : la poignée de main de la socket, un appel bloquant, l'envoi qui repart après une preuve d'adresse.

Même règle que `apps/web/src/lib/api/session-renewal.ts`. Rien ne change sur le fil : la passerelle de production répond comme celle de `dev`.

**Preuve.** `SessionRenewalSlotsTest`, `RenewingCallFactoryTest`, `SessionRefresherSharedFlightTest` (`:core:network`).
