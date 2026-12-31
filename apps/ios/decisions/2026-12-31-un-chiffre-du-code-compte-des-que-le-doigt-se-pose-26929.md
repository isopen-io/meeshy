## 2026-12-31 : un chiffre du code du Kernel compte dès que le doigt se pose (#26929)

**Demande du porteur, 2026-12-31** : taper son code entier en moins d'une seconde, avec les touches de verre du kit, leur animation d'origine, sans onde, et une vibration faible à chaque touche.

- **Compter au toucher, pas au relâché.** Chaque touche suit son propre doigt (`KernelKeyStroke`) : deux frappes qui se chevauchent comptent toutes les deux, et le relâché qui suit se tait.
- **La touche reste un vrai bouton.** VoiceOver, le contrôle de sélection et un toucher trop bref ne déclenchent que l'action : elle compte alors.
- **Le défilement s'éteint quand le pavé tient.** Une vue qui défile retient chaque toucher. Quand le pavé déborde, il défile, et le chiffre attend que le doigt se lève.
- **Rien par-dessus le verre** : ni anneau, ni lueur, ni rebond maison. La touche d'effacement prend le même verre, sans quoi elle ne répondrait plus.
- **Une cinquième voix haptique**, `keyTap`, plus faible que la réponse au code. C'est la seule touche qui vibre dans l'app.
- **Le dernier point se voit 80 ms**, contre 220. Il reste plein pendant la vérification.

Web et Android suivent les mêmes règles. **Non mesuré** : la vitesse sur un vrai téléphone.
