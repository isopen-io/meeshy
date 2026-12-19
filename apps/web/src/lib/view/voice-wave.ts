/**
 * Une onde de vocal DÉTERMINISTE, dérivée de l'identifiant de la pièce.
 *
 * Le domaine ne porte pas de forme d'onde — la passerelle ne la calcule pas, et
 * la fabriquer au hasard ferait bouger la barre à chaque rendu. Dérivée de
 * l'id, elle est stable pour une pièce donnée, différente d'une pièce à
 * l'autre, et ne prétend RIEN sur le contenu audio : c'est une décoration
 * honnête, à remplacer le jour où le serveur sert la vraie. Module léger : la
 * bannière de notification le lit sans tirer `message.ts`.
 */
export const waveformOf = (attachment: { readonly id: string }, bars = 22): readonly number[] => {
  const seed = [...attachment.id].reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) % 9973, 7);
  return Array.from({ length: bars }, (_, i) => 6 + ((seed * (i + 3)) % 17));
};
