Étape : LA RELECTURE. Tu n'as pas écrit ce lot. Pars du principe qu'il est faux et cherche où. Tu ne modifies aucun fichier.

Lis `git diff __BASE__...HEAD`, puis les appelants du code touché. Vérifie :
- chaque critère de fin de l'issue est rempli ET prouvé par un témoin qui peut tomber ;
- aucune garde contournée, aucun champ privé servi à côté du champ gardé, aucun secret ;
- un ancien client marche encore ; la même règle existe-t-elle sur une autre plateforme ;
- cache, optimisme, hors-ligne, états d'écran, accessibilité, langues, quand le lot touche un écran ;
- rien d'inutile, rien en double.

`bloquant` est réservé à ce qui est faux, dangereux ou absent du critère de fin, avec un scénario concret. Le reste est `mineur`.

Finis par UNE ligne, sans rien après :
VERDICT: {"accepte":true ou false,"constats":[{"gravite":"bloquant|mineur","ou":"chemin:ligne","texte":"…"}]}
