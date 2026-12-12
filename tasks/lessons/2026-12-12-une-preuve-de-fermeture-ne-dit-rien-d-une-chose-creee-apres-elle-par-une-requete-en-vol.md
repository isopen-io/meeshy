## Une preuve de fermeture ne dit rien d'une chose créée APRÈS elle par une requête déjà en vol (2026-12-12, #23443)

Le lot de #23443 posait une règle juste — *une jointure d'appel en vol doit son
départ, sauf si la passerelle a PROUVÉ qu'il n'y a plus rien à quitter* — et
lui donnait deux exceptions qui paraissaient évidentes :

```ts
case SERVER_EVENTS.CALL_ENDED:      joinFlights.forget();  // « elle a déjà fermé la participation »
case SERVER_EVENTS.CALL_FORCE_LEAVE: joinFlights.forget();  // « elle nous a sortis de l'appel »
```

Les deux commentaires sont vrais de la participation qui EXISTE au moment de
l'événement. Ils sont faux de celle que la requête en vol **crée ensuite** :
on ne ferme pas une ligne qui n'existe pas encore.

Mesuré sur `reason: 'removed'`, le pire des deux cas :

| temps | ce qui se passe |
|---|---|
| t₀ | jointure de groupe en vol, fenêtre jusqu'à 10 s |
| t₁ | un modérateur exclut le lecteur : la passerelle ferme la ligne qui existe — **aucune** — et émet `call:force-leave` |
| t₂ | le client oublie la dette, « puisque la passerelle a fermé » |
| t₃ | la jointure aboutit : la passerelle **CRÉE** la ligne, rejoint la room, diffuse `participant-joined` à tous les pairs |

L'exclu revenait dans l'appel, visible de tout le monde, recevant signaux,
réactions et transcriptions — et **rien ne l'en sortait pour le reste de
l'appel** : les quatre niveaux du ramasse-miettes d'appels terminent une
SESSION, aucun ne balaie par PARTICIPANT.

> **Une preuve est horodatée, et une requête en vol est un FUTUR que la preuve
> ne couvre pas.** Devant une exemption du type « inutile, l'autre côté l'a
> déjà fait », demander : *l'a-t-il fait sur la chose que mon geste en cours
> est en train de créer ?* Si cette chose n'existait pas quand la preuve a été
> produite, la preuve ne la concerne pas.

**Et la bonne preuve était déjà là, une ligne plus bas.** L'unique juge de « y
a-t-il quelque chose à quitter ? » est l'**accusé de cette requête** : il dit
`ok` (la chose existe) ou `CALL_ENDED` (il n'y a rien). L'exemption était donc
non seulement fausse, mais **redondante** — sur un appel réellement terminal,
l'accusé est `CALL_ENDED`, que la règle refusait déjà.

> Corollaire de méthode : quand on écrit une exception à sa propre règle,
> vérifier si le cas qu'elle couvre n'est pas DÉJÀ couvert par la règle. Une
> exception redondante ne se paie pas en code mort : elle se paie le jour où
> elle couvre un cas de plus que celui qu'on avait en tête.

Trouvé par un audit adversarial lancé pendant que la CI tournait, pas par la
suite de témoins — **trois témoins portaient la prémisse fausse**, dont un
pré-existant de deux cycles plus tôt. Un témoin écrit sous une prémisse fausse
la GÈLE : il ne mesure plus la règle, il mesure la croyance de son auteur.
