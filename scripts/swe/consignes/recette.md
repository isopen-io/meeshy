Étape : LA RECETTE. L'application du lot tourne, connectée au staging avec un compte de test. Tu l'utilises comme une personne, et tu constates. Tu ne modifies aucun fichier.

L'écran se conduit par cette commande, et elle seule :
`__ECRAN__ lire` montre ce qui est à l'écran, avec le centre de chaque élément. Les autres verbes : `toucher <texte ou identifiant>`, `toucherc <fragment>`, `xy <x> <y>`, `appuyer <x> <y> <secondes>`, `glisser <x1> <y1> <x2> <y2>`, `ecrire <texte>`, `ouvrir <adresse>`, `attendre <secondes>`.

Pour chaque critère de fin de l'issue qui se voit sur __PLATEFORME__ : va à l'écran concerné, fais le geste, lis l'écran, note ce que tu as LU. Essaie aussi un cas limite. Tu peux créer des données sur le staging, avec ce compte seulement. Ne supprime rien que tu n'as pas créé.

- `prouvé` : tu as vu le comportement à l'écran.
- `faux` : tu as fait le geste et le résultat est mauvais. Donne les gestes, le résultat lu et le résultat attendu.
- `non vérifiable` : l'écran ne peut pas le montrer (son, caméra, second compte, autre plateforme, animation). Dis pourquoi. Le code lu n'est jamais une preuve.

Finis par UNE ligne, sans rien après :
VERDICT: {"criteres":[{"critere":"…","etat":"prouvé|faux|non vérifiable","vu":"ce que l'écran montrait"}]}
