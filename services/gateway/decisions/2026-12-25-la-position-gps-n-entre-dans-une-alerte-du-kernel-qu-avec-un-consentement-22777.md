## La position GPS n'entre dans une alerte du Kernel qu'avec un consentement (#22777)

**Contexte.** Les courriels d'alerte portent le lieu déduit de l'adresse IP. La conception (L6) réserve la position précise à qui l'a autorisée pour cet usage.

**Décision.**
- `KernelVault.alertPositionSince` porte la **date du consentement** ; absent (défaut), aucune position. L'effacement le remet à zéro.
- `PUT /me/kernel/alert-position { enabled }` exige le coffre ouvert. L'état le dit par `alertPosition`, pour que l'appareil sache s'il doit joindre la position **avant** un essai.
- L'appareil la joint à `unlock/finish` et `unlock/abort` (`position: { latitude, longitude, accuracy }`). La passerelle **relit le consentement à l'envoi**.
- Elle ne va que dans le courriel : ni base, ni journal de sécurité.

**La position est une déclaration.** Qui tient une session du compte peut joindre les coordonnées qu'il veut à un essai raté, sans code : le courriel dit « Position déclarée par l'appareil (non vérifiée) » et garde le lieu déduit de l'IP à côté.

**Conservation.** Rien chez Meeshy. Le courriel, lui, reste chez le fournisseur d'envoi et dans la boîte du destinataire, à un mètre près : le réglage doit le dire au moment du consentement.

**Limites.** Répéter l'accord ne redate pas le premier ; ni l'accord ni son retrait n'ont de ligne au journal. Le retrait ne prévient pas les autres appareils (`kernel:state` les verrouillerait) : ils joignent encore la position jusqu'à leur prochaine lecture de l'état, et la passerelle la jette. Le courriel de destruction ne la porte pas : il peut partir plus tard, par une reprise, et la porter obligerait à la stocker. Un appareil volé peut mentir sur sa position ou la taire.

**Compatibilité.** Champs absents ⇒ comportement d'avant.
