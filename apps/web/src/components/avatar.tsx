import { AvatarRing, AvatarRingFrame, ringedAvatarSize } from './avatar-ring';
import { adornmentLayer, renderAvatar, type AvatarProps } from './avatar-face';

export { avatarPhotoEvents, MoodPeekTarget } from './avatar-face';

/**
 * L'AVATAR D'UNE PERSONNE, avec son contour quand elle en porte un (#10946). Sans contour, c'est `AvatarFace` à
 * l'octet (`avatar-face.tsx`, qui porte la géométrie, la photo, les initiales et les badges) ; avec, le cadre
 * d'`avatar-ring.tsx` l'enveloppe, dit jusqu'où il peint, et les badges se posent HORS de lui (#20532).
 */
export function Avatar(props: AvatarProps) {
  const { ring, ringRoom, ringDecor, ringOutset, ...bare } = props;
  if (ring !== undefined && ring !== null && ringOutset === true) {
    return (
      <AvatarRing ring={ring} size={props.size} room={ringRoom ?? 0} decor={ringDecor ?? true} overlay={(outerRadius) => adornmentLayer(bare, outerRadius)}>
        {renderAvatar(bare, false, true)}
      </AvatarRing>
    );
  }
  if (ring !== undefined && ring !== null) {
    return (
      <AvatarRingFrame ring={ring} size={props.size} room={ringRoom ?? 0} decor={ringDecor ?? true} overlay={(outerRadius) => adornmentLayer(bare, outerRadius)}>
        {renderAvatar({ ...bare, size: ringedAvatarSize(props.size, props.storyRing !== undefined) }, true, true)}
      </AvatarRingFrame>
    );
  }
  return renderAvatar(bare);
}
