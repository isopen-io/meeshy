import { describe, expect, test } from 'bun:test';

import { studioAddPlan, type StudioAddScene } from './studio-add';

const media = (name: string, type = 'image/jpeg') => ({ name, type });
const names = (files: readonly { readonly name: string }[]) => files.map((file) => file.name);

const blank: StudioAddScene = { background: false, overlay: false, takesSound: true };
const withBackground: StudioAddScene = { background: true, overlay: false, takesSound: true };
const full: StudioAddScene = { background: true, overlay: true, takesSound: true };

describe('studioAddPlan — ce que le panneau « Ajouter » remet se POSE sur la scène, rien ne s’écrase (#23033)', () => {
  test('sur une scène vide, les médias vont à l’import : le premier devient le fond, chaque suivant ouvre sa scène', () => {
    const plan = studioAddPlan(blank, [media('a.jpg'), media('b.mp4', 'video/mp4')]);
    expect(plan.overlay).toBeNull();
    expect(names(plan.scenes)).toEqual(['a.jpg', 'b.mp4']);
    expect(plan.sound).toBeNull();
    expect(plan.refused).toBe(0);
  });

  test('une scène qui a déjà un fond reçoit le premier média PAR-DESSUS, en calque ; les suivants ouvrent leurs scènes', () => {
    const plan = studioAddPlan(withBackground, [media('a.jpg'), media('b.jpg')]);
    expect(plan.overlay?.name).toBe('a.jpg');
    expect(names(plan.scenes)).toEqual(['b.jpg']);
  });

  test('une scène qui porte un fond ET un calque n’en perd aucun : chaque média ouvre sa scène', () => {
    const plan = studioAddPlan(full, [media('a.jpg')]);
    expect(plan.overlay).toBeNull();
    expect(names(plan.scenes)).toEqual(['a.jpg']);
  });

  test('un son choisi par « Fichier » se pose comme son de la scène, sans ouvrir de scène', () => {
    const plan = studioAddPlan(blank, [media('voix.m4a', 'audio/mp4')]);
    expect(plan.sound?.name).toBe('voix.m4a');
    expect(plan.scenes).toEqual([]);
    expect(plan.refused).toBe(0);
  });

  test('une vidéo est un MÉDIA, jamais un son, même au conteneur que la porte du son accepte', () => {
    const plan = studioAddPlan(blank, [media('clip.mp4', 'video/mp4')]);
    expect(plan.sound).toBeNull();
    expect(names(plan.scenes)).toEqual(['clip.mp4']);
  });

  test('un seul son par scène : les sons en trop sont refusés et comptés, jamais perdus en silence', () => {
    const plan = studioAddPlan(blank, [media('a.mp3', 'audio/mpeg'), media('b.mp3', 'audio/mpeg')]);
    expect(plan.sound?.name).toBe('a.mp3');
    expect(plan.refused).toBe(1);
  });

  test('une scène qui ne prend pas de son (une retouche) refuse le son au lieu de le poser', () => {
    const plan = studioAddPlan({ ...blank, takesSound: false }, [media('a.mp3', 'audio/mpeg')]);
    expect(plan.sound).toBeNull();
    expect(plan.refused).toBe(1);
  });

  test('un fichier qu’aucune porte ne prend (un PDF) est refusé et compté', () => {
    const plan = studioAddPlan(blank, [media('a.pdf', 'application/pdf'), media('b.jpg')]);
    expect(names(plan.scenes)).toEqual(['b.jpg']);
    expect(plan.refused).toBe(1);
  });

  test('un fichier sans type déclaré va au média, dont la porte le jugera', () => {
    const plan = studioAddPlan(blank, [media('inconnu', '')]);
    expect(names(plan.scenes)).toEqual(['inconnu']);
    expect(plan.refused).toBe(0);
  });

  test('rien de choisi, rien de posé', () => {
    expect(studioAddPlan(withBackground, [])).toEqual({ overlay: null, scenes: [], sound: null, refused: 0 });
  });
});
