"""Les huit fonds qui complètent Prisme et Constellation, du plus dense au plus épuré.

Même contrat de calques : base.svg fixe, pres.svg (et loin.svg) en tuiles transparentes qui défilent.
Encre indigo de la marque, ≤ 8 % d'opacité sous les bulles.
"""
import math, random, sys
from make import GLYPHS, ICONS, FILLERS, poisson, wrapped, svg, write, prisme_base, prisme_tile, const_base, const_far, const_near

OUT = sys.argv[1]
INK = {'clair': '#3730A3', 'sombre': '#C7D2FE'}
OP = {'clair': 0.08, 'sombre': 0.08}


def base(scheme, top, bottom, glows, w=430, h=932, extra=''):
    a, b = (top, bottom)[0][scheme], (top, bottom)[1][scheme]
    defs = [f'<linearGradient id="g" x1="0" y1="0" x2="0.3" y2="1"><stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient>']
    rects = [f'<rect width="{w}" height="{h}" fill="url(#g)"/>']
    for i, (cx, cy, r, color, op) in enumerate(glows):
        c, o = color[scheme], op[scheme]
        defs.append(f'<radialGradient id="r{i}" cx="{cx}" cy="{cy}" r="{r}"><stop offset="0" stop-color="{c}" stop-opacity="{o}"/><stop offset="1" stop-color="{c}" stop-opacity="0"/></radialGradient>')
        rects.append(f'<rect width="{w}" height="{h}" fill="url(#r{i})"/>')
    return svg(w, h, ''.join(rects) + extra, '<defs>' + ''.join(defs) + '</defs>')


def doodle(scheme, size, dmin, names, scale, rot, seed, fillers=0, glyph_k=0.9, width=1.25):
    rng = random.Random(seed)
    pts = poisson(size, size, dmin, rng)
    op = OP[scheme]
    parts = []
    for i, (x, y) in enumerate(pts):
        name = names[rng.randrange(len(names))]
        r = rng.uniform(-rot, rot)
        sc = rng.uniform(*scale)
        if name in BUBBLES:
            inner = BUBBLES[name]
            style = f'fill="none" stroke="currentColor" stroke-width="{width / sc:.3f}" stroke-linecap="round" stroke-linejoin="round" opacity="{op}"'
        else:
            inner = f'<path d="{GLYPHS[name]}"/>'
            style = f'fill="currentColor" opacity="{op * glyph_k:.3f}"'
        for wx, wy in wrapped(x, y, size, size, 30 * sc):
            parts.append(f'<g transform="translate({wx:.1f} {wy:.1f}) rotate({r:.0f}) scale({sc:.2f}) translate(-12 -12)" {style}>{inner}</g>')
    if fillers:
        fp = poisson(size, size, 18, rng, tries=8, seed_pts=pts)
        keep = [q for q in fp if min(math.dist(q, c) for c in pts) > dmin * 0.55][:fillers]
        for x, y in keep:
            f = rng.choice(list(FILLERS))
            for wx, wy in wrapped(x, y, size, size, 6):
                parts.append(f'<g transform="translate({wx:.1f} {wy:.1f}) translate(-12 -12)" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" opacity="{op * 0.85:.3f}">{FILLERS[f]}</g>')
    return svg(size, size, f'<g color="{INK[scheme]}">{"".join(parts)}</g>')


BUBBLES = dict(ICONS)
BUBBLES.update({
    'rond': '<path d="M12 3.5c5 0 9 3.4 9 7.6s-4 7.6-9 7.6c-1 0-2-.1-2.9-.4L4.5 20l1.2-3.6C4.1 15 3 13.2 3 11.1 3 6.9 7 3.5 12 3.5z"/>',
    'coeur-bulle': '<path d="M12 3.5c5 0 9 3.4 9 7.6s-4 7.6-9 7.6c-1 0-2-.1-2.9-.4L4.5 20l1.2-3.6C4.1 15 3 13.2 3 11.1 3 6.9 7 3.5 12 3.5z"/><path d="M12 14.2s-3-1.8-3-3.9a1.6 1.6 0 0 1 3-.9 1.6 1.6 0 0 1 3 .9c0 2.1-3 3.9-3 3.9z"/>',
})


def voix_tile(scheme, w=430, h=414):
    rng = random.Random(11)
    op = OP[scheme] * 1.5
    rows = []
    for row, y in enumerate(range(23, h, 46)):
        ks = [(rng.choice([1, 2, 3]), rng.uniform(0, math.tau), rng.uniform(2, 5)) for _ in range(2)]
        env_k, env_p = rng.choice([1, 2]), rng.uniform(0, math.tau)
        pts = []
        for i in range(0, 201):
            x = w * i / 200
            env = 0.35 + 0.65 * (0.5 + 0.5 * math.sin(env_k * math.tau * x / w + env_p))
            v = sum(a * math.sin(k * 7 * math.tau * x / w + p) for k, p, a in ks)
            pts.append(f'{x:.1f},{y + v * env:.1f}')
        rows.append(f'<polyline points="{" ".join(pts)}" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" opacity="{op * (1.0 if row % 2 else 0.7):.3f}"/>')
        if row % 3 == 1:
            x0 = rng.uniform(40, w - 120)
            bars = ''.join(f'<line x1="{x0 + j * 6:.1f}" y1="{y - hgt:.1f}" x2="{x0 + j * 6:.1f}" y2="{y + hgt:.1f}"/>' for j, hgt in enumerate([3, 6, 10, 7, 12, 5, 9, 4, 7, 3]))
            rows.append(f'<g stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity="{op * 1.1:.3f}">{bars}</g>')
    return svg(w, h, f'<g color="{INK[scheme]}">{"".join(rows)}</g>')


def diffusion_tile(scheme, size=460):
    """Diffusion — l'émetteur (( • )) de la diffusion : un point d'accent, trois ondes de chaque côté, et l'égaliseur de Voix entre eux."""
    rng = random.Random(71)
    op = OP[scheme]
    pts = poisson(size, size, 132, rng)
    parts = []

    def arc(cx, cy, r, mid, span):
        a0, a1 = math.radians(mid - span / 2), math.radians(mid + span / 2)
        x0, y0, x1, y1 = cx + r * math.cos(a0), cy + r * math.sin(a0), cx + r * math.cos(a1), cy + r * math.sin(a1)
        return f'M{x0:.1f} {y0:.1f}A{r} {r} 0 0 1 {x1:.1f} {y1:.1f}'

    for x, y in pts:
        tilt = rng.uniform(-22, 22)
        sc = rng.uniform(1.15, 1.6)
        for wx, wy in wrapped(x, y, size, size, 30 * sc):
            waves = ''.join(
                f'<path d="{arc(wx, wy, r * sc, side + tilt, 84)}" opacity="{op * k:.3f}"/>'
                for side in (0, 180) for r, k in ((9, 1.5), (15, 1.2), (21, 0.9)))
            parts.append(f'<g fill="none" stroke="currentColor" stroke-width="{1.4 * sc:.2f}">{waves}</g>')
            parts.append(f'<circle cx="{wx:.1f}" cy="{wy:.1f}" r="{2.6 * sc:.2f}" fill="#6366F1" opacity="{min(0.12, op * 1.5):.3f}"/>')
    fp = poisson(size, size, 40, rng, tries=8, seed_pts=pts)
    keep = [q for q in fp if min(math.dist(q, c) for c in pts) > 62][:14]
    for x, y in keep:
        hs = [rng.choice([2, 3, 4, 5, 6]) for _ in range(5)]
        for wx, wy in wrapped(x, y, size, size, 16):
            bars = ''.join(f'<line x1="{wx + (j - 2) * 5:.1f}" y1="{wy - h:.1f}" x2="{wx + (j - 2) * 5:.1f}" y2="{wy + h:.1f}"/>' for j, h in enumerate(hs))
            parts.append(f'<g stroke="currentColor" stroke-width="1.8" opacity="{op * 1.1:.3f}">{bars}</g>')
    return svg(size, size, f'<g color="{INK[scheme]}">{"".join(parts)}</g>')


def routes_tile(scheme, w=430, h=932):
    rng = random.Random(5)
    op = OP[scheme] * 1.9
    cities = poisson(w, h, 120, rng, tries=20)
    parts = []
    for x, y in cities:
        for wx, wy in wrapped(x, y, w, h, 6):
            parts.append(f'<circle cx="{wx:.1f}" cy="{wy:.1f}" r="2.2" fill="currentColor" opacity="{op * 1.6:.3f}"/><circle cx="{wx:.1f}" cy="{wy:.1f}" r="5.5" fill="none" stroke="currentColor" stroke-width=".8" opacity="{op:.3f}"/>')
    for i, a in enumerate(cities):
        near = sorted(cities, key=lambda b: math.dist(a, b))[1:3]
        for b in near[: 1 + (i % 2)]:
            if a > b:
                continue
            mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
            dx, dy = b[0] - a[0], b[1] - a[1]
            cx, cy = mx - dy * 0.25, my + dx * 0.25
            for ox in (-w, 0, w):
                for oy in (-h, 0, h):
                    parts.append(f'<path d="M{a[0] + ox:.1f} {a[1] + oy:.1f}Q{cx + ox:.1f} {cy + oy:.1f} {b[0] + ox:.1f} {b[1] + oy:.1f}" fill="none" stroke="currentColor" stroke-width=".9" stroke-dasharray="2 4" stroke-linecap="round" opacity="{op:.3f}"/>')
    return svg(w, h, f'<g color="{INK[scheme]}">{"".join(parts)}</g>')


def routes_globe(scheme):
    c = INK[scheme]
    o = 0.07 if scheme == 'clair' else 0.08
    cx, cy, r = 330, 860, 330
    lines = [f'<circle cx="{cx}" cy="{cy}" r="{r}"/>']
    lines += [f'<ellipse cx="{cx}" cy="{cy}" rx="{r * abs(math.cos(t)):.1f}" ry="{r}"/>' for t in [math.radians(a) for a in (15, 35, 55, 75)]]
    lines += [f'<ellipse cx="{cx}" cy="{cy - r * math.sin(math.radians(a)):.1f}" rx="{r * math.cos(math.radians(a)):.1f}" ry="{r * math.cos(math.radians(a)) * 0.22:.1f}"/>' for a in (0, 20, 40, 60)]
    return f'<g fill="none" stroke="{c}" stroke-width="1" opacity="{o}">{"".join(lines)}</g>'


def facettes_tile(scheme):
    rng = random.Random(3)
    s = 36.0
    cols, rows = 12, 14
    hgt = s * math.sqrt(3) / 2
    W, H = cols * s, rows * hgt
    jit = {(i, j): (rng.uniform(-5, 5), rng.uniform(-4, 4)) for i in range(cols) for j in range(rows)}

    def P(i, j):
        jx, jy = jit[(i % cols, j % rows)]
        return (i * s + (s / 2 if j % 2 else 0) + jx, j * hgt + jy)

    tints = {'clair': ['#6366F1', '#8B5CF6', '#0EA5E9', '#3730A3'], 'sombre': ['#818CF8', '#A78BFA', '#38BDF8', '#C7D2FE']}[scheme]
    op = OP[scheme]
    parts = []
    for j in range(-1, rows + 1):
        for i in range(-1, cols + 1):
            a, b = P(i, j), P(i + 1, j)
            c = P(i + (j % 2), j + 1)
            d = P(i + 1 + (j % 2) - (0 if j % 2 else 1), j + 1) if False else None
            tri1 = (a, b, c)
            c2 = P(i + 1 + (j % 2), j + 1)
            tri2 = (b, c, c2)
            for tri in (tri1, tri2):
                k = rng.random()
                fill = f'fill="{rng.choice(tints)}" fill-opacity="{rng.choice([0.018, 0.028, 0.04]) * (1 if scheme == "clair" else 0.9):.3f}"' if k < 0.16 else 'fill="none"'
                pts = ' '.join(f'{x:.1f},{y:.1f}' for x, y in tri)
                parts.append(f'<polygon points="{pts}" {fill} stroke="{INK[scheme]}" stroke-opacity="{op * 0.55:.3f}" stroke-width=".6" stroke-linejoin="round"/>')
    return svg(round(W), round(H), ''.join(parts)), (round(W), round(H))


def trame_tile(scheme, size=440):
    rng = random.Random(21)
    op = OP[scheme] * 1.2
    dots = ''.join(f'<circle cx="{x + 11}" cy="{y + 11}" r=".9"/>' for x in range(0, size, 22) for y in range(0, size, 22))
    glyphs = []
    names = list(GLYPHS)
    cells = [(x, y) for x in range(0, size, 88) for y in range(0, size, 88)]
    rng.shuffle(cells)
    for n, (x, y) in enumerate(cells[:9]):
        g = names[n % len(names)]
        gx, gy = x + 44 + rng.choice([-22, 0, 22]), y + 44 + rng.choice([-22, 0, 22])
        for wx, wy in wrapped(gx, gy, size, size, 20):
            glyphs.append(f'<g transform="translate({wx} {wy}) scale(1.05) translate(-12 -12)" fill="currentColor" opacity="{op * 0.95:.3f}"><path d="{GLYPHS[g]}"/></g>')
    return svg(size, size, f'<g color="{INK[scheme]}"><g fill="currentColor" opacity="{op * 0.9:.3f}">{dots}</g>{"".join(glyphs)}</g>')


def aurore_base(scheme, w=430, h=932):
    bg = {'clair': ('#F8F7FC', '#F1F0F8'), 'sombre': ('#0B0A17', '#050509')}[scheme]
    rays = {'clair': [('#A5B4FC', .42), ('#C4B5FD', .34), ('#A5F3FC', .26)], 'sombre': [('#4F46E5', .38), ('#7C3AED', .28), ('#0891B2', .2)]}[scheme]
    defs = [f'<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{bg[0]}"/><stop offset="1" stop-color="{bg[1]}"/></linearGradient>']
    rects = [f'<rect width="{w}" height="{h}" fill="url(#g)"/>']
    for i, ((c, o), (cx, rot)) in enumerate(zip(rays, [(0.2, -28), (0.55, -24), (0.9, -20)])):
        defs.append(f'<radialGradient id="ray{i}" cx="{cx}" cy="0.05" r="0.5" gradientTransform="translate({cx} 0.05) rotate({rot}) scale(0.3 1.5) translate({-cx} -0.05)"><stop offset="0" stop-color="{c}" stop-opacity="{o}"/><stop offset=".55" stop-color="{c}" stop-opacity="{o * 0.35:.2f}"/><stop offset="1" stop-color="{c}" stop-opacity="0"/></radialGradient>')
        rects.append(f'<rect width="{w}" height="{h}" fill="url(#ray{i})"/>')
    return svg(w, h, ''.join(rects), '<defs>' + ''.join(defs) + '</defs>')


LIGHT = {'clair': '#C7D2FE', 'sombre': '#312E81'}
VIOLET = {'clair': '#DDD6FE', 'sombre': '#4C1D95'}
A = lambda c, s: {'clair': c, 'sombre': s}

for scheme in ('clair', 'sombre'):
    d = f'{OUT}/{{}}/{scheme}/{{}}.svg'
    # 1 Prisme (dense) & 10 Constellation : déjà validés
    write(d.format('prisme', 'base'), prisme_base(scheme)); write(d.format('prisme', 'pres'), prisme_tile(scheme))
    write(d.format('constellation', 'base'), const_base(scheme)); write(d.format('constellation', 'loin'), const_far(scheme)); write(d.format('constellation', 'pres'), const_near(scheme))
    # 2 Alphabets — très dense, typographique
    write(d.format('alphabets', 'base'), base(scheme, A('#FBFAF7', '#121118'), A('#F2F0EA', '#08080C'), [(0.5, 0.0, 0.8, LIGHT, A(.35, .35))]))
    write(d.format('alphabets', 'pres'), doodle(scheme, 480, 30, list(GLYPHS), (0.72, 1.02), 8, 31, glyph_k=0.85))
    # 3 Facettes — dense, mosaïque de prisme
    write(d.format('facettes', 'base'), base(scheme, A('#F6F5FB', '#100F20'), A('#ECEBF6', '#07070E'), [(0.85, 0.1, 0.7, LIGHT, A(.5, .4)), (0.1, 0.9, 0.6, VIOLET, A(.35, .25))]))
    t, _ = facettes_tile(scheme); write(d.format('facettes', 'pres'), t)
    # 4 Bulles — moyen
    write(d.format('bulles', 'base'), base(scheme, A('#F8F7FF', '#110F22'), A('#EFEEFA', '#08070F'), [(0.15, 0.05, 0.7, VIOLET, A(.45, .3))]))
    write(d.format('bulles', 'pres'), doodle(scheme, 500, 44, ['bulle', 'frappe', 'dialogue', 'rond', 'coeur-bulle', 'guillemets'], (0.85, 1.75), 18, 41, fillers=40))
    # 5 Voix — moyen
    write(d.format('voix', 'base'), base(scheme, A('#F4F6FB', '#0B0E1B'), A('#EEEFF8', '#060710'), [(0.9, 0.0, 0.75, A('#BAE6FD', '#1E3A8A'), A(.45, .35))]))
    write(d.format('voix', 'pres'), voix_tile(scheme))
    # 5 bis Diffusion — moyen : le fond des diffusions (broadcast)
    write(d.format('diffusion', 'base'), base(scheme, A('#F5F5FC', '#0C0B1A'), A('#EDECF8', '#060610'), [(0.5, 0.0, 0.8, VIOLET, A(.4, .3)), (0.9, 0.85, 0.6, LIGHT, A(.3, .25))]))
    write(d.format('diffusion', 'pres'), diffusion_tile(scheme))
    # 6 Trame — moyen
    write(d.format('trame', 'base'), base(scheme, A('#FBF9F4', '#121014'), A('#F3F1EA', '#09080B'), [(0.8, 0.95, 0.7, LIGHT, A(.3, .3))]))
    write(d.format('trame', 'pres'), trame_tile(scheme))
    # 7 Plume — léger : le doodle de Prisme, aéré
    write(d.format('plume', 'base'), base(scheme, A('#FAF8F3', '#0E0D1B'), A('#F1EFF8', '#07070D'), [(0.82, 0.06, 0.75, LIGHT, A(.5, .42))]))
    write(d.format('plume', 'pres'), doodle(scheme, 560, 92, list(ICONS)[:13] + list(GLYPHS)[:6], (1.35, 1.7), 20, 51, fillers=14))
    # 8 Routes — léger : globe fixe + routes qui défilent
    write(d.format('routes', 'base'), base(scheme, A('#F7F6F2', '#0C0C17'), A('#EEEDF5', '#06060B'), [(0.2, 0.1, 0.7, LIGHT, A(.4, .35))], extra=routes_globe(scheme)))
    write(d.format('routes', 'pres'), routes_tile(scheme))
    # 9 Aurore — le plus épuré : rayons de prisme + rares éclats
    write(d.format('aurore', 'base'), aurore_base(scheme))
    write(d.format('aurore', 'pres'), doodle(scheme, 600, 150, ['eclat'], (0.8, 1.3), 0, 61))
print('ok')
