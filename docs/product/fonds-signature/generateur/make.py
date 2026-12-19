"""Deux fonds signature Meeshy, en calques pour la profondeur.

PRISME       : motif « doodle » à la WhatsApp, au trait fin — bulles, alphabets, prisme, voix.
CONSTELLATION: un ciel de glyphes reliés en constellations, sur trois plans de profondeur.

Chaque fond existe en clair et en sombre, et se livre en calques :
  base.svg   — le dégradé fixe (ne défile pas)
  loin.svg   — tuile transparente qui défile lentement (CONSTELLATION seulement)
  pres.svg   — tuile transparente qui défile un peu moins lentement
  apercu.png — composite 1290 × 2796 (iPhone @3x)
"""
import json, math, random, sys, os

OUT = sys.argv[1]
GLYPHS = json.load(open(os.path.join(os.path.dirname(__file__), 'glyphs.json')))

ICONS = {
    'bulle': '<path d="M6 4.5h12a3.5 3.5 0 0 1 3.5 3.5v6.5a3.5 3.5 0 0 1-3.5 3.5h-6.5l-4.5 3.5V18H6a3.5 3.5 0 0 1-3.5-3.5V8A3.5 3.5 0 0 1 6 4.5z"/>',
    'frappe': '<path d="M6 4.5h12a3.5 3.5 0 0 1 3.5 3.5v6.5a3.5 3.5 0 0 1-3.5 3.5h-6.5l-4.5 3.5V18H6a3.5 3.5 0 0 1-3.5-3.5V8A3.5 3.5 0 0 1 6 4.5z"/><path d="M8 11.25h.01M12 11.25h.01M16 11.25h.01" stroke-width="2.2"/>',
    'dialogue': '<path d="M3.5 3.5h9a2.5 2.5 0 0 1 2.5 2.5v4.5a2.5 2.5 0 0 1-2.5 2.5H8l-3 2.5V13h-1.5A2.5 2.5 0 0 1 1 10.5V6a2.5 2.5 0 0 1 2.5-2.5z"/><path d="M17.5 8.5h3A2.5 2.5 0 0 1 23 11v4.5a2.5 2.5 0 0 1-2.5 2.5H19v2.5L16 18h-4.5A2.5 2.5 0 0 1 9 15.5v-.5"/>',
    'globe': '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="3.8" ry="9"/><path d="M3 12h18M4.8 7h14.4M4.8 17h14.4"/>',
    'prisme': '<path d="M11 4.5 18.5 19h-15z"/><path d="M.5 13.5l7.5-1.6M14.2 11.5 23 8.5M14.8 12.8 23 13M15.4 14.2 23 17.5"/>',
    'voix': '<path d="M3 10.5v3M6.5 7.5v9M10 4.5v15M13.5 8v8M17 6v12M20.5 10v4"/>',
    'cadenas': '<rect x="5" y="10.5" width="14" height="10" rx="2.6"/><path d="M8.2 10.5V7.6a3.8 3.8 0 0 1 7.6 0v2.9M12 14.6v2.2"/>',
    'avion': '<path d="M2.5 11.2 21.5 3l-6.8 18.4-3.6-7.6z"/><path d="M11.1 13.8 21.5 3"/>',
    'eclat': '<path d="M12 2.5c.9 5 2.6 6.7 7.5 7.5-4.9.9-6.6 2.6-7.5 7.5-.9-4.9-2.6-6.6-7.5-7.5 4.9-.8 6.6-2.5 7.5-7.5z"/><path d="M19 17.5c.3 1.6.9 2.2 2.5 2.5-1.6.3-2.2.9-2.5 2.5-.3-1.6-.9-2.2-2.5-2.5 1.6-.3 2.2-.9 2.5-2.5z"/>',
    'micro': '<rect x="8.8" y="2.5" width="6.4" height="11.5" rx="3.2"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21.5M8.5 21.5h7"/>',
    'echange': '<path d="M3.5 8h16M16 4.5 19.5 8 16 11.5M20.5 16h-16M8 12.5 4.5 16 8 19.5"/>',
    'guillemets': '<path d="M10.5 6.5 5.5 12l5 5.5M18.5 6.5l-5 5.5 5 5.5"/>',
    'coeur': '<path d="M12 20.5s-8-4.7-8-10.6A4.4 4.4 0 0 1 12 7.2a4.4 4.4 0 0 1 8 2.7c0 5.9-8 10.6-8 10.6z"/>',
}
FILLERS = {
    'point': '<circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none"/>',
    'anneau': '<circle cx="12" cy="12" r="2.6"/>',
    'croix': '<path d="M12 9.5v5M9.5 12h5"/>',
}


def poisson(w, h, dmin, rng, tries=40, seed_pts=()):
    pts = list(seed_pts)
    def ok(p):
        for q in pts:
            dx = abs(p[0] - q[0]); dx = min(dx, w - dx)
            dy = abs(p[1] - q[1]); dy = min(dy, h - dy)
            if dx * dx + dy * dy < dmin * dmin:
                return False
        return True
    attempts = 0
    while attempts < tries * 200:
        p = (rng.uniform(0, w), rng.uniform(0, h))
        if ok(p):
            pts.append(p); attempts = 0
        else:
            attempts += 1
    return pts[len(seed_pts):]


def wrapped(x, y, w, h, margin):
    for ox in (-w, 0, w):
        for oy in (-h, 0, h):
            if -margin <= x + ox <= w + margin and -margin <= y + oy <= h + margin:
                yield x + ox, y + oy


def svg(w, h, body, defs=''):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">'
            f'{defs}{body}</svg>')


# ── PRISME ────────────────────────────────────────────────────────────────

PRISME = {
    'clair': {'base': ('#F8F6F1', '#EFEDF7'), 'glow': '#C7D2FE', 'ink': '#3730A3', 'op': 0.10, 'glyph_op': 0.085},
    'sombre': {'base': ('#0E0D1B', '#07070D'), 'glow': '#312E81', 'ink': '#C7D2FE', 'op': 0.075, 'glyph_op': 0.065},
}


def prisme_tile(scheme, size=520):
    p = PRISME[scheme]
    rng = random.Random(20261217)
    icon_pts = poisson(size, size, 46, rng)
    icons, glyphs = list(ICONS), list(GLYPHS)
    rng.shuffle(icons); rng.shuffle(glyphs)
    names = [icons[i % len(icons)] if i % 5 in (0, 2, 4) else glyphs[i % len(glyphs)] for i in range(len(icon_pts))]
    parts = []
    for i, (x, y) in enumerate(icon_pts):
        name = names[i % len(names)]
        rot = rng.uniform(-24, 24)
        sc = rng.uniform(1.12, 1.36)
        if name in ICONS:
            inner = ICONS[name]
            style = f'fill="none" stroke="currentColor" stroke-width="{1.25 / sc:.3f}" stroke-linecap="round" stroke-linejoin="round" opacity="{p["op"]}"'
        else:
            inner = f'<path d="{GLYPHS[name]}"/>'
            style = f'fill="currentColor" stroke="none" opacity="{p["glyph_op"]}"'
            sc *= 0.92
        for wx, wy in wrapped(x, y, size, size, 20):
            parts.append(f'<g transform="translate({wx:.1f} {wy:.1f}) rotate({rot:.0f}) scale({sc:.2f}) translate(-12 -12)" {style}>{inner}</g>')
    fill_pts = poisson(size, size, 18, rng, tries=8, seed_pts=icon_pts)
    keep = [q for q in fill_pts if min(math.dist(q, c) for c in icon_pts) > 26][:70]
    fnames = list(FILLERS)
    for x, y in keep:
        name = rng.choice(fnames)
        sc = rng.uniform(0.8, 1.1)
        for wx, wy in wrapped(x, y, size, size, 6):
            parts.append(f'<g transform="translate({wx:.1f} {wy:.1f}) scale({sc:.2f}) translate(-12 -12)" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" opacity="{p["op"] * 0.9:.3f}">{FILLERS[name]}</g>')
    return svg(size, size, f'<g color="{p["ink"]}">{"".join(parts)}</g>')


def prisme_base(scheme, w=430, h=932):
    p = PRISME[scheme]
    a, b = p['base']
    defs = (f'<defs><linearGradient id="g" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient>'
            f'<radialGradient id="r" cx="0.82" cy="0.06" r="0.75"><stop offset="0" stop-color="{p["glow"]}" stop-opacity="{0.55 if scheme == "clair" else 0.45}"/><stop offset="1" stop-color="{p["glow"]}" stop-opacity="0"/></radialGradient>'
            f'<radialGradient id="r2" cx="0.08" cy="0.98" r="0.6"><stop offset="0" stop-color="{p["glow"]}" stop-opacity="{0.25 if scheme == "clair" else 0.22}"/><stop offset="1" stop-color="{p["glow"]}" stop-opacity="0"/></radialGradient></defs>')
    return svg(w, h, f'<rect width="{w}" height="{h}" fill="url(#g)"/><rect width="{w}" height="{h}" fill="url(#r)"/><rect width="{w}" height="{h}" fill="url(#r2)"/>', defs)


# ── CONSTELLATION ─────────────────────────────────────────────────────────

CONST = {
    'sombre': {'base': ('#141235', '#090817', '#040409'), 'glow': '#6366F1', 'glow2': '#8B5CF6', 'star': '#E0E7FF', 'line': '#A5B4FC', 'node': '#C7D2FE', 'glyph': '#E0E7FF',
               'star_op': (0.22, 0.8), 'line_op': 0.26, 'node_op': 0.7, 'glyph_op': 0.42, 'orbit_op': 0.12},
    'clair': {'base': ('#F2F1FB', '#F7F6FA', '#FBFAF8'), 'glow': '#A5B4FC', 'glow2': '#DDD6FE', 'star': '#312E81', 'line': '#4338CA', 'node': '#4338CA', 'glyph': '#312E81',
              'star_op': (0.16, 0.42), 'line_op': 0.20, 'node_op': 0.42, 'glyph_op': 0.22, 'orbit_op': 0.14},
}
W, H = 430, 932


def const_base(scheme):
    p = CONST[scheme]
    a, b, c = p['base']
    defs = (f'<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{a}"/><stop offset=".55" stop-color="{b}"/><stop offset="1" stop-color="{c}"/></linearGradient>'
            f'<radialGradient id="r" cx="0.5" cy="-0.05" r="0.85"><stop offset="0" stop-color="{p["glow"]}" stop-opacity="{0.42 if scheme == "sombre" else 0.45}"/><stop offset="1" stop-color="{p["glow"]}" stop-opacity="0"/></radialGradient>'
            f'<radialGradient id="r2" cx="1.05" cy="0.62" r="0.55"><stop offset="0" stop-color="{p["glow2"]}" stop-opacity="{0.18 if scheme == "sombre" else 0.35}"/><stop offset="1" stop-color="{p["glow2"]}" stop-opacity="0"/></radialGradient></defs>')
    orbits = ''.join(
        f'<ellipse cx="{W / 2}" cy="-60" rx="{rx}" ry="{rx * 0.62:.0f}" fill="none" stroke="{p["line"]}" stroke-width="0.6" opacity="{p["orbit_op"] * k:.3f}"/>'
        for rx, k in ((260, 1.0), (390, 0.75), (540, 0.5)))
    return svg(W, H, f'<rect width="{W}" height="{H}" fill="url(#g)"/><rect width="{W}" height="{H}" fill="url(#r)"/><rect width="{W}" height="{H}" fill="url(#r2)"/>{orbits}', defs)


def const_far(scheme):
    p = CONST[scheme]
    rng = random.Random(7)
    lo, hi = p['star_op']
    parts = []
    for x, y in poisson(W, H, 12, rng, tries=6):
        r = rng.choice([0.35, 0.45, 0.55, 0.7, 0.9])
        op = rng.uniform(lo, hi) * (r / 0.9) ** 0.5
        for wx, wy in wrapped(x, y, W, H, 2):
            parts.append(f'<circle cx="{wx:.1f}" cy="{wy:.1f}" r="{r}" fill="{p["star"]}" opacity="{op:.2f}"/>')
    return svg(W, H, ''.join(parts))


def const_near(scheme):
    p = CONST[scheme]
    rng = random.Random(42)
    centers = poisson(W, H, 175, rng, tries=30)
    glyphs = list(GLYPHS)
    rng.shuffle(glyphs)
    parts = []
    for gi, (cx, cy) in enumerate(centers):
        def crosses(a, b, c, d):
            def o(p, q, r):
                return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
            return o(a, b, c) * o(a, b, d) < 0 and o(c, d, a) * o(c, d, b) < 0
        target = rng.randint(5, 6)
        nodes, edges = [(cx, cy)], []
        ang = rng.uniform(0, math.tau)
        tries = 0
        while len(nodes) < target and tries < 400:
            tries += 1
            branch = len(nodes) >= 3 and rng.random() < 0.25
            src = rng.randrange(1, len(nodes) - 1) if branch else len(nodes) - 1
            a = ang + rng.uniform(-0.8, 0.8) + (rng.choice([-1.4, 1.4]) if branch else 0)
            step = rng.uniform(34, 60)
            q = (nodes[src][0] + math.cos(a) * step, nodes[src][1] + math.sin(a) * step)
            if math.dist(q, (cx, cy)) > 105 or min(math.dist(q, m) for m in nodes) < 28:
                continue
            if any(crosses(nodes[src], q, nodes[i], nodes[j]) for i, j in edges if src not in (i, j)):
                continue
            edges.append((src, len(nodes))); nodes.append(q)
            if not branch:
                ang = a
        n = len(nodes)
        bright = rng.randrange(n)
        glyph = glyphs[gi % len(glyphs)]
        for i, j in edges:
            (x1, y1), (x2, y2) = nodes[i], nodes[j]
            d = math.dist(nodes[i], nodes[j])
            gap1 = 13 if i == bright else 3.5
            gap2 = 13 if j == bright else 3.5
            ux, uy = (x2 - x1) / d, (y2 - y1) / d
            for ox in (-W, 0, W):
                for oy in (-H, 0, H):
                    parts.append(f'<line x1="{x1 + ux * gap1 + ox:.1f}" y1="{y1 + uy * gap1 + oy:.1f}" x2="{x2 - ux * gap2 + ox:.1f}" y2="{y2 - uy * gap2 + oy:.1f}" stroke="{p["line"]}" stroke-width="0.7" stroke-linecap="round" opacity="{p["line_op"]}"/>')
        for k, (nx, ny) in enumerate(nodes):
            for ox in (-W, 0, W):
                for oy in (-H, 0, H):
                    X, Y = nx + ox, ny + oy
                    if not (-30 <= X <= W + 30 and -30 <= Y <= H + 30):
                        continue
                    if k == bright:
                        parts.append(f'<circle cx="{X:.1f}" cy="{Y:.1f}" r="18" fill="url(#halo)"/>')
                        parts.append(f'<g transform="translate({X:.1f} {Y:.1f}) scale(0.82) translate(-12 -12)" fill="{p["glyph"]}" opacity="{p["glyph_op"]}"><path d="{GLYPHS[glyph]}"/></g>')
                    else:
                        r = rng.choice([1.1, 1.4, 1.8])
                        parts.append(f'<circle cx="{X:.1f}" cy="{Y:.1f}" r="{r}" fill="{p["node"]}" opacity="{p["node_op"]}"/>')
    halo_op = 0.32 if scheme == 'sombre' else 0.22
    defs = f'<defs><radialGradient id="halo"><stop offset="0" stop-color="{p["glow"]}" stop-opacity="{halo_op}"/><stop offset="1" stop-color="{p["glow"]}" stop-opacity="0"/></radialGradient></defs>'
    return svg(W, H, ''.join(parts), defs)


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'w').write(text)


if __name__ == '__main__':
  for scheme in ('clair', 'sombre'):
    write(f'{OUT}/prisme/{scheme}/base.svg', prisme_base(scheme))
    write(f'{OUT}/prisme/{scheme}/pres.svg', prisme_tile(scheme))
    write(f'{OUT}/constellation/{scheme}/base.svg', const_base(scheme))
    write(f'{OUT}/constellation/{scheme}/loin.svg', const_far(scheme))
    write(f'{OUT}/constellation/{scheme}/pres.svg', const_near(scheme))
print('ok')
