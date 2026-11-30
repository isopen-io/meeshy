/**
 * LE MODE DE DÉPLACEMENT (#18742, TEL-06 ; ACT-02 #18754) — la source des clés `motion.*` : « À pied depuis 10 min »,
 * « En voiture depuis 1 h 20 min », « Immobile depuis 14:05 » de l'en-tête d'un direct, de la fiche et du profil ; la coupure globale « Partager mon
 * mode de déplacement » de « Moi » et ce qu'elle dit (quoi, à qui, comment l'arrêter) ; l'accord par personne ; et
 * l'avertissement « peut-être au volant » avant un appel — jamais « conduit » : rien ne distingue le passager.
 * Chargée à la demande (`lib/i18n-motion-catalog.ts`).
 */
const fr = {
  'motion.detail.title': 'Déplacement',
  'motion.walking.minutes': 'À pied depuis {count} min',
  'motion.walking.time': 'À pied depuis {time}',
  'motion.walking.hours': 'À pied depuis {hours} h {minutes} min',
  'motion.cycling.minutes': 'À vélo depuis {count} min',
  'motion.cycling.time': 'À vélo depuis {time}',
  'motion.cycling.hours': 'À vélo depuis {hours} h {minutes} min',
  'motion.automotive.minutes': 'En voiture depuis {count} min',
  'motion.automotive.time': 'En voiture depuis {time}',
  'motion.automotive.hours': 'En voiture depuis {hours} h {minutes} min',
  'motion.transit.minutes': 'En transport depuis {count} min',
  'motion.transit.time': 'En transport depuis {time}',
  'motion.transit.hours': 'En transport depuis {hours} h {minutes} min',
  'motion.stationary.minutes': 'Immobile depuis {count} min',
  'motion.stationary.time': 'Immobile depuis {time}',
  'motion.share.title': 'Partager mon mode de déplacement',
  'motion.share.explain': '{name} voit si vous êtes à pied, à vélo, en voiture, en transport ou immobile, et depuis quand. Jamais où.',
  'motion.share.globalOff': 'Coupé pour tous dans votre profil.',
  'motion.global.title': 'Partager mon mode de déplacement',
  'motion.global.what': 'Ce qui est partagé : à pied, à vélo, en voiture, en transport ou immobile, et depuis quand, lu par votre téléphone. Jamais où.',
  'motion.global.who': 'À qui : seulement les Sangs à qui vous l’ouvrez, un par un.',
  'motion.global.withdraw': 'Pour l’arrêter, coupez ici : c’est immédiat.',
  'motion.global.question': 'D’où vient ce que je partage ?',
  'motion.global.webNote': 'Votre téléphone le lit seul. Ce navigateur ne lit pas vos déplacements.',
  'motion.drive.title': '{name} est peut-être au volant',
  'motion.drive.titleSomeone': 'Cette personne est peut-être au volant',
  'motion.drive.body': 'Son téléphone indique un trajet en voiture, sans savoir qui tient le volant.',
  'motion.drive.call': 'Appeler quand même',
  'motion.drive.cancel': 'Annuler',
  'motion.settings.failed': 'Le réglage n’a pas pu être enregistré.',
  'motion.settings.offline': 'Hors ligne : le réglage n’a pas été enregistré.',
  'motion.settings.busy': 'Réessayez dans un instant.',
} as const;

export default fr;
