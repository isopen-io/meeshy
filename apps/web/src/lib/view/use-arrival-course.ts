import { useLayoutEffect, type RefObject } from 'react';

import { arrivalCourse } from './arrival-motion';

/**
 * LA RANGÉE QUI ARRIVE PART DU BAS DE LA PAGE (#25180) — sa course
 * (`arrivalCourse`) se mesure une fois, au rendu qui la monte, APRÈS le
 * recalage du fil (`useRowSettle`, déclaré avant), et se remet à la feuille
 * par `--arrival-course` (`thread-scene.css`). Jamais remesurée en plein vol :
 * la rangée sauterait. Le `<li>` donne la mesure, pas la rangée — elle porte
 * déjà sa translation de départ.
 */
export const ARRIVAL_COURSE_VAR = '--arrival-course';

export function useArrivalCourse(params: { readonly list: RefObject<HTMLElement | null>; readonly scroller: () => HTMLElement | null; readonly arrivingKey: string | null }): void {
  const { list, scroller, arrivingKey } = params;
  useLayoutEffect(() => {
    if (arrivingKey === null || typeof window === 'undefined') return;
    const row = list.current?.querySelector<HTMLElement>(':scope > li > [data-arriving]') ?? null;
    const li = row?.parentElement ?? null;
    if (row === null || li === null || row.style.getPropertyValue(ARRIVAL_COURSE_VAR) !== '') return;
    const viewport = window.innerHeight;
    const floor = scroller()?.getBoundingClientRect().bottom ?? viewport;
    const course = arrivalCourse({ rowBottom: li.getBoundingClientRect().bottom, floor, viewport });
    row.style.setProperty(ARRIVAL_COURSE_VAR, `${Math.round(course)}px`);
  });
}
