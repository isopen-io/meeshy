# La position GPS n'entre dans une alerte du Kernel qu'avec un consentement (#22777)

**Contexte.** Les courriels d'alerte portent le lieu déduit de l'adresse IP. La conception (L6) réserve la position précise à qui l'a autorisée pour cet usage.

**Décision.**
- `KernelVault.alertPositionSince` porte la **date du consentement** ; absent (défaut), aucune position. L'effacement le remet à zéro.
- `PUT /me/kernel/alert-position { enabled }` exige le coffre ouvert. L'état le dit par `alertPosition`, pour que l'appareil sache s'il doit joindre la position **avant** un essai.
- L'appareil la joint à `unlock/finish` et `unlock/abort` (`position: { latitude, longitude, accuracy }`). La passerelle **relit le consentement à l'envoi**.
- Elle ne va que dans le courriel : ni base, ni journal de sécurité.

**Limites.** Le courriel de destruction ne la porte pas : il peut partir plus tard, par une reprise, et la porter obligerait à la stocker. Un appareil volé peut mentir sur sa position ou la taire.

**Compatibilité.** Champs absents ⇒ comportement d'avant.
