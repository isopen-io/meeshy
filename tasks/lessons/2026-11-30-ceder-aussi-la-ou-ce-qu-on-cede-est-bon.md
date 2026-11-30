## Céder aussi là où ce qu'on cède est BON — et instruire ce qui reste, plutôt que le contourner (2026-11-30, #21061)

Deux sessions ont développé la même issue (#20991) la même nuit, **sans se voir**.
L'autre a atteint `dev` d'abord (#21051). La doctrine de la « branche poussée tôt »
ne tranchait pas : elle dit que *celui qui n'a rien écrit cède*, et les deux
avaient écrit. Ce qui a tranché est la règle d'aval du 2026-11-15 — *là où les
deux côtés ont touché le même endroit, la correction déjà sur `dev` se garde*.

Elle a bien fonctionné, **à une condition qui ne s'écrit nulle part** :

> **Céder n'est pas « abandonner ce qu'on n'a pas eu le temps de défendre ».
> C'est aller CHERCHER si l'autre version est meilleure, et le dire quand elle
> l'est.**

Mesuré sur le point le plus tentant à défendre. Les deux lots avaient mesuré la
même limite d'un balayage, avec deux discriminants :

| | discriminant | résultat |
|---|---|---|
| le mien | « un appel AWAITÉ dans un `try` qui ABSORBE l'enfilage » | 11 sites / 6 fichiers |
| **le sien (retenu)** | **la lecture précède-t-elle l'ÉCRITURE DURABLE, ou la suit-elle ?** | 44 / 17 / **12** |

Le mien butait sur une limite que j'avais moi-même écrite dans le fichier : il ne
distingue pas une lecture qui LÈVE d'une qui s'attrape elle-même. Le sien ne
porte pas sur la FORME de la lecture mais sur sa POSITION, et cette position
décide du SENS de la panne — avant l'écriture, la perdre REFUSE l'opération, ce
qui est juste ; après, elle fait perdre une diffusion et une entrée de file pour
une écriture commise, ce qui EST le défaut.

> **Deux mesures du même angle mort peuvent différer par le chiffre et, plus
> profondément, par ce que le chiffre VEUT DIRE.** Un chiffre sans discriminant
> de sens n'est qu'un inventaire à relire. Garder le mien aurait conservé un
> chiffre pour la fierté d'un chiffre.

Même règle appliquée au reste : son fichier de témoins est devenu le site
unique, **mon propre fichier a été SUPPRIMÉ** et ses deux témoins non redondants
y ont été repliés. « Il ne se double pas » vaut aussi quand c'est son propre
travail qu'on double.

### Et la moitié qui SUBSISTE ne se contourne pas : elle s'instruit

Après la cession, il restait un défaut vivant — une panne de lecture faisait
toujours perdre l'entrée de file hors ligne, le seul canal d'un pair absent. Ce
n'était **pas un oubli** du lot fusionné : c'était une **décision écrite, et
gelée par un témoin** qui disait son office (« il tombera le jour où quelqu'un
fabriquera une charge pour "ne rien perdre" »).

Devant cela, deux mauvaises réponses et une bonne. Les mauvaises : passer outre
en silence (le témoin l'aurait attrapé, et c'est tout son mérite), ou renoncer
parce qu'une décision est écrite. La bonne : **relire la décision par sa
PRÉMISSE.**

Son verdict — « ne pas fabriquer de total, le client POSE le compte qu'on lui
sert » — est JUSTE, et le lot qui la renverse l'applique : il ne fabrique rien.
Sa prémisse — « il faudrait donc fabriquer, ou tout perdre » — supposait DEUX
termes là où il y en a TROIS. Le troisième était d'OMETTRE le champ, et les deux
clients natifs le déclaraient déjà optionnel avec un chemin de delta testé : **le
décodeur le plus strict de cet événement était celui qui vit côté serveur.**

> **Une décision gelée se relit par sa prémisse, pas par son verdict.** Et le
> témoin de gel a rendu exactement le service qu'il annonçait : il est TOMBÉ sous
> le lot avant d'être corrigé, ce qui est la seule preuve acceptable qu'un
> renversement n'est pas passé en silence. On le CORRIGE en place, jamais on ne
> le supprime — la trace de la décision renversée vit là.

### Le coût, pour la prochaine fois

Une nuit de travail dont la moitié a été jetée, et trois cycles de CI perdus à
rapprocher une branche d'un `dev` qui avançait plus vite que la file d'attente.
Ce qui l'aurait évité n'est pas une meilleure doctrine de réservation — git
montrait les deux branches — mais **un relevé des branches vivantes AVANT de
choisir son issue**, et non seulement un relevé des PR ouvertes : la branche
concurrente existait sans PR pendant tout son développement.
