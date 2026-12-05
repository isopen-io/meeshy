## 2026-12-05 : Un fichier audio qui rétrécit pendant qu'on le sert rend un corps tronqué, et la garantie vient des producteurs (#21677)

**Statut** : Accepté

**Contexte** : `GET /v1/audio/{filename}` annonce `Content-Length` = `st_size` lu par `fstat` à l'admission (#21535), puis lit le descripteur admis par blocs de 64 Kio (`utils/served_audio_response.py::_chunks`). Si le fichier rétrécit après l'admission (réécriture en place, troncature), les en-têtes sont déjà partis : plus rien ne peut corriger la longueur annoncée.

**Décision** :
1. **Le corps s'arrête à la première lecture courte.** Une lecture qui rend moins que demandé est le seul signal que le fichier a rétréci : `_chunks` sert ce qu'elle a lu puis se termine, sans jamais lire l'offset suivant. Le corps est donc toujours un PRÉFIXE contigu du contenu admis : ni trou, ni octet écrit après la troncature (un fichier tronqué puis regrandi n'envoie pas ses nouveaux octets à la place des anciens).
2. **Le corps est alors plus court que `Content-Length`, et c'est assumé.** La génération se termine (prouvé au niveau ASGI par les témoins). Ce que fait alors le serveur HTTP réel est une hypothèse non mesurée : on attend qu'il ferme la connexion avant la longueur annoncée, donc que le client voie une réponse incomplète, ce qui est le comportement honnête. Rien ne bourre la différence : des zéros ou des octets inventés seraient un fichier audio faux présenté comme complet.
3. **La garantie d'un corps complet vient des PRODUCTEURS**, pas de la réponse : un fichier servi ne doit jamais être réécrit en place. Écrire dans un fichier temporaire du même dossier puis `os.replace` laisse le descripteur admis sur l'ancien inode, intact jusqu'à sa fermeture.

**Constat au 2026-12-05** : les producteurs de `OUTPUT_DIR/translated` écrivent EN PLACE (`services/tts/synthesizer.py` : le backend écrit `synth_path` directement, ligne 470 ; `_adjust_speed` réécrit le WAV par `sf.write` sur lui-même, ligne 616 ; `_convert_format` exporte le format final directement sous son nom servi, ligne 546). Le nom servi étant `{message_id}_{langue}.{format}`, une resynthèse du même message tronque le fichier qu'une requête en vol est en train de servir. Le passage à l'écriture atomique est un lot à part : #22128.

**Alternatives rejetées** :
- Bourrer jusqu'à `Content-Length` : un corps de la bonne longueur mais faux, que le client prendrait pour complet.
- Continuer à lire après une lecture courte : sert les octets d'un fichier regrandi entre deux blocs, donc un trou suivi de contenu étranger (mutation R3, tuée par `tests/test_served_audio_response_short_read.py`).
- Relire la taille avant chaque bloc pour annuler : ne change rien à ce que le client reçoit une fois les en-têtes partis.

**Conséquences** : le contrat HTTP ne change pas (mêmes en-têtes, même 404, même fermeture unique du descripteur). Les témoins `tests/test_served_audio_response_short_read.py` caractérisent le préfixe, l'absence de bourrage et la fin de la génération.
