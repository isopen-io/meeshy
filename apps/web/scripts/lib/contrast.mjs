/**
 * LE CONTRASTE WCAG d'un texte sur ce qui est RÉELLEMENT peint derrière lui.
 *
 * Extrait de `check-reading-mode.mjs` (#5566) pour servir aussi
 * `check-list-actions.mjs` (#5559 revue-correction, défaut 1) — SOURCE
 * UNIQUE : deux gates qui recopieraient cette formule divergeraient à la
 * première correction de l'un des deux, silencieusement.
 *
 * Les fonds des surfaces sont parfois semi-transparents
 * (`rgba(255,255,255,0.15)`), donc lire `background-color` seul ne dit rien.
 * On compose les fonds des ancêtres jusqu'au premier opaque, puis on compose
 * la couleur du texte par-dessus (son alpha propre × l'opacité CSS de
 * l'élément — une rangée en sourdine qui ne fond QUE son chrome pose
 * `opacity: 1` sur le texte, donc ce second facteur reste neutre pour lui).
 * Sans cette composition, du blanc à 100 % sur du blanc à 15 % sur du blanc
 * passe pour un contraste de 21:1.
 *
 * Rend `null` quand l'élément est absent — l'appelant décide si c'est un
 * échec ou un cas hors périmètre, jamais cette fonction.
 */
export const contrastOf = (page, selector) =>
  page.evaluate((sel) => {
    /**
     * DEUX SÉRIALISATIONS, PAS UNE (#5774, revue). `rgb()/rgba()` rend des
     * canaux 0..255 ; `color(srgb …)` — la forme que Chromium rend pour tout
     * `color-mix(in srgb, …)`, donc pour la teinte d'accent du bouton
     * « revenir en bas » — rend des canaux 0..1. Les lire de la même façon
     * faisait passer un fond clair pour du noir absolu, et un contraste
     * catastrophique pour un contraste parfait : le gate aurait été VERT sur
     * le défaut qu'il est censé attraper.
     */
    const parse = (value) => {
      const n = (value.match(/[\d.]+/g) ?? []).map(Number);
      if (n.length < 3) return null;
      const scale = value.trimStart().startsWith('color(') ? 255 : 1;
      return { r: n[0] * scale, g: n[1] * scale, b: n[2] * scale, a: n.length > 3 ? n[3] : 1 };
    };
    const over = (top, bottom) => ({
      r: top.r * top.a + bottom.r * (1 - top.a),
      g: top.g * top.a + bottom.g * (1 - top.a),
      b: top.b * top.a + bottom.b * (1 - top.a),
      a: 1,
    });
    const luminance = (c) => {
      const f = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const backdropOf = (el) => {
      const layers = [];
      const pill = el.closest('.kit-seg[data-placed] .kit-seg__face[data-shown]')?.closest('.kit-seg')?.querySelector(':scope > .kit-seg__pill');
      const pillBg = pill ? parse(getComputedStyle(pill).backgroundColor) : null;
      if (pillBg && pillBg.a > 0) layers.push(pillBg);
      for (let node = pillBg && pillBg.a === 1 ? null : el; node; node = node.parentElement) {
        const bg = parse(getComputedStyle(node).backgroundColor);
        if (bg && bg.a > 0) layers.push(bg);
        if (bg && bg.a === 1) break;
      }
      return layers.reduceRight((under, layer) => over(layer, under), { r: 255, g: 255, b: 255, a: 1 });
    };
    const el = document.querySelector(sel);
    if (!el) return null;
    const backdrop = backdropOf(el);
    const raw = parse(getComputedStyle(el).color);
    if (!raw) return null;
    const opacity = Number(getComputedStyle(el).opacity);
    const text = over({ ...raw, a: raw.a * (Number.isNaN(opacity) ? 1 : opacity) }, backdrop);
    const [a, b] = [luminance(text), luminance(backdrop)].sort((x, y) => y - x);
    return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
  }, selector);

/**
 * LA LUMINANCE RELATIVE WCAG d'un fond PEINT — pas d'un texte dessus.
 * MÊME composition que `contrastOf` (fonds des ancêtres jusqu'au premier
 * opaque), pour un témoin qui juge un FOND seul : « ce fond est-il plus
 * clair en schéma clair qu'en schéma sombre ? » se pose sur une luminance,
 * pas sur un rapport de contraste avec un texte qui n'existe pas toujours
 * (revue-correction #5936, défaut majeur 7 — le fond de secours d'une
 * carte de story citée sans aperçu textuel).
 *
 * Rend `null` quand l'élément est absent, comme `contrastOf`.
 */
export const luminanceOf = (page, selector) =>
  page.evaluate((sel) => {
    const parse = (value) => {
      const n = (value.match(/[\d.]+/g) ?? []).map(Number);
      if (n.length < 3) return null;
      const scale = value.trimStart().startsWith('color(') ? 255 : 1;
      return { r: n[0] * scale, g: n[1] * scale, b: n[2] * scale, a: n.length > 3 ? n[3] : 1 };
    };
    const over = (top, bottom) => ({
      r: top.r * top.a + bottom.r * (1 - top.a),
      g: top.g * top.a + bottom.g * (1 - top.a),
      b: top.b * top.a + bottom.b * (1 - top.a),
      a: 1,
    });
    const luminance = (c) => {
      const f = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const backdropOf = (el) => {
      const layers = [];
      for (let node = el; node; node = node.parentElement) {
        const bg = parse(getComputedStyle(node).backgroundColor);
        if (bg && bg.a > 0) layers.push(bg);
        if (bg && bg.a === 1) break;
      }
      return layers.reduceRight((under, layer) => over(layer, under), { r: 255, g: 255, b: 255, a: 1 });
    };
    const el = document.querySelector(sel);
    if (!el) return null;
    return Math.round(luminance(backdropOf(el)) * 1000) / 1000;
  }, selector);

/**
 * LE CONTRASTE DU LIBELLÉ D'UNE PASTILLE DU KIT (`.kit-chip`) — son fond n'est PAS un ancêtre du
 * texte : c'est `.kit-chip__fill`, un frère posé dessous en absolu, avec sa propre opacité (repos,
 * sélection). `contrastOf` le manquerait et mesurerait l'encre de la pastille choisie contre le fond
 * de la page — 1:1 pour un blanc sur un fond de marque parfaitement lisible. On compose donc le fond
 * de la page, puis la pastille de fond à son opacité, puis le texte.
 *
 * Rend `null` quand la pastille est absente, comme `contrastOf`.
 */
export const chipContrastOf = (page, selector) =>
  page.evaluate((sel) => {
    const parse = (value) => {
      const n = (value.match(/[\d.]+/g) ?? []).map(Number);
      if (n.length < 3) return null;
      const scale = value.trimStart().startsWith('color(') ? 255 : 1;
      return { r: n[0] * scale, g: n[1] * scale, b: n[2] * scale, a: n.length > 3 ? n[3] : 1 };
    };
    const over = (top, bottom) => ({
      r: top.r * top.a + bottom.r * (1 - top.a),
      g: top.g * top.a + bottom.g * (1 - top.a),
      b: top.b * top.a + bottom.b * (1 - top.a),
      a: 1,
    });
    const luminance = (c) => {
      const f = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const backdropOf = (el) => {
      const layers = [];
      for (let node = el; node; node = node.parentElement) {
        const bg = parse(getComputedStyle(node).backgroundColor);
        if (bg && bg.a > 0) layers.push(bg);
        if (bg && bg.a === 1) break;
      }
      return layers.reduceRight((under, layer) => over(layer, under), { r: 255, g: 255, b: 255, a: 1 });
    };
    const chip = document.querySelector(sel);
    if (!chip) return null;
    const pill = chip.matches('.kit-seg__face[data-shown]') ? chip.closest('.kit-seg[data-placed]')?.querySelector(':scope > .kit-seg__pill') ?? null : null;
    const fillNode = pill ?? chip.querySelector('.kit-chip__fill');
    const fillStyle = fillNode === null ? null : getComputedStyle(fillNode);
    const fill = fillStyle === null ? null : parse(fillStyle.backgroundColor);
    const fillOpacity = fillStyle === null ? 0 : Number(fillStyle.opacity);
    const base = backdropOf(chip);
    const under = fill === null ? base : over({ ...fill, a: fill.a * (Number.isNaN(fillOpacity) ? 1 : fillOpacity) }, base);
    const raw = parse(getComputedStyle(chip).color);
    if (!raw) return null;
    const opacity = Number(getComputedStyle(chip).opacity);
    const text = over({ ...raw, a: raw.a * (Number.isNaN(opacity) ? 1 : opacity) }, under);
    const [a, b] = [luminance(text), luminance(under)].sort((x, y) => y - x);
    return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
  }, selector);
