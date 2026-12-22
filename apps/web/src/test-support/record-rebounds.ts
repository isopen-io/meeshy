import { stubPrototype } from './prototype-patch';

export const recordRebounds = () => {
  const targets: Element[] = [];
  const frames: Keyframe[][] = [];
  const restore = stubPrototype(Element.prototype, 'animate', function animate(this: Element, keyframes: Keyframe[]) {
    targets.push(this);
    frames.push(keyframes);
    return {};
  });
  return { targets, frames, restore };
};
