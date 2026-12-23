"""Les poses du couple de « Nous deux » (#26002) : chacune rend ses deux personnages (plans `Layers`), le plus lointain d'abord.

`cx` est le centre du couple, `gy` le sol (le bas des pieds), `m` la hauteur de tête de LUI ; ELLE mesure 0,94 de lui.
"""
from nous_deux_corps import Figure
from nous_deux_peinture import Layers

SHE = 0.94


def him(pelvis, facing, arms, legs, m, **extra):
    return Figure({'sex': 'm', 'h': m, 'pelvis': pelvis, 'facing': facing, 'arms': arms, 'legs': legs, **extra})


def her(pelvis, facing, arms, legs, m, **extra):
    return Figure({'sex': 'f', 'h': m * SHE, 'pelvis': pelvis, 'facing': facing, 'arms': arms, 'legs': legs, **extra})


def stand(gy, h, bent=0.0):
    return gy - (4.12 - bent) * h


def embrace(cx, gy, m, light, his='linen', hers='gown', hair='bun', wind=0.5, train=0.8):
    """Front contre front, de profil : ses mains à lui sur sa taille, les siennes à elle sur sa nuque."""
    w = m * SHE
    a = him((cx - 0.5 * m, stand(gy, m, 0.05)), 1, {'near': ((cx + 0.55 * m, gy - 5.0 * m), 'down'), 'far': ((cx + 0.45 * m, gy - 5.9 * m), 'down')},
            {'near': ((cx - 0.85 * m, gy - 0.2 * m), 'fwd'), 'far': ((cx - 0.25 * m, gy - 0.2 * m), 'fwd')}, m, torso=5, head=16, sx=0.3, head_sx=0.08, light=light)
    b = her((cx + 0.42 * m, stand(gy, w, 0.02)), -1, {'near': ((cx - 0.55 * m, gy - 6.75 * m), 'down'), 'far': ((cx - 0.2 * m, gy - 6.3 * m), 'down')},
            {'near': ((cx + 0.7 * m, gy - 0.2 * w), 'fwd'), 'far': ((cx + 0.25 * m, gy - 0.3 * w), 'fwd')}, m, torso=-4, head=12, sx=0.3, head_sx=0.08, light=light)
    return [Layers(b, hers, hair, wind, train), Layers(a, his, 'short')]


POSES = {'embrace': embrace}


def gazing(cx, gy, m, light, his='linen', hers='gown', hair='afro', wind=0.4, gap=1.45):
    """De dos, côte à côte, main dans la main ; sa tête à elle penchée vers son épaule à lui."""
    w = m * SHE
    hand = (cx + 0.02 * m, gy - 3.55 * m)
    a = him((cx - gap / 2 * m, stand(gy, m)), 1, {'near': ((-0.15, 2.75, 'rel'), 'back'), 'far': (hand, 'down')},
            {'near': ((cx - (gap / 2 + 0.3) * m, gy - 0.12 * m), 1), 'far': ((cx - (gap / 2 - 0.3) * m, gy - 0.12 * m), -1)}, m, torso=2, sx=0.96, back=True, light=light)
    b = her((cx + gap / 2 * m, stand(gy, w)), -1, {'near': ((0.2, 2.5, 'rel'), 'back'), 'far': (hand, 'down')},
            {'near': ((cx + (gap / 2 + 0.25) * m, gy - 0.12 * w), -1), 'far': ((cx + (gap / 2 - 0.22) * m, gy - 0.12 * w), 1)}, m, torso=-5, head=-16, sx=0.96, back=True, light=light)
    return [Layers(a, his, 'short'), Layers(b, hers, hair, wind)]


def follow(cx, gy, m, light, his='linen', hers='dress', hair='braids', wind=0.7, facing=1):
    """Elle devant, qui l'entraîne par la main ; lui derrière, le bras tendu. De profil, en marche."""
    f, w = facing, m * SHE
    hand = (cx, gy - 4.15 * m)
    ax, bx = cx - f * 1.25 * m, cx + f * 1.2 * m
    a = him((ax, stand(gy, m, 0.12)), f, {'near': (hand, 'down'), 'far': ((ax - f * 0.6 * m, gy - 3.6 * m), 'down')},
            {'near': ((ax + f * 0.75 * m, gy - 0.2 * m), 'fwd'), 'far': ((ax - f * 0.85 * m, gy - 0.35 * m), 'fwd', (f * 0.5, 1))}, m,
            torso=f * 4, head=f * 4, sx=0.22, head_sx=0.08, light=light)
    b = her((bx, stand(gy, w, 0.15)), f, {'near': (hand, 'down'), 'far': ((bx + f * 0.7 * m, gy - 4.4 * m), 'down')},
            {'near': ((bx + f * 0.8 * m, gy - 0.18 * w), 'fwd'), 'far': ((bx - f * 0.8 * m, gy - 0.4 * w), 'fwd', (f * 0.5, 1))}, m,
            torso=-f * 3, head=-f * 6, sx=0.22, head_sx=0.08, light=light)
    return [Layers(a, his, 'short'), Layers(b, hers, hair, wind)]


def seated(cx, sy, m, light, his='linen', hers='dress', hair='bun'):
    """De dos, assis côte à côte (`sy` l'assise) : son bras à lui sur ses épaules, sa tête à elle contre lui."""
    w = m * SHE
    ax, bx = cx - 0.92 * m, cx + 0.86 * m
    a = him((ax, sy - 0.25 * m), 1, {'near': ((ax - 0.75 * m, sy - 0.15 * m), 'back'), 'far': ((bx + 0.45 * m, sy - 2.35 * m), 'down')},
            {'near': ((ax - 0.45 * m, sy + 1.6 * m), 1), 'far': ((ax + 0.3 * m, sy + 1.6 * m), -1)}, m, torso=3, head=4, sx=0.96, back=True, front='far', light=light)
    b = her((bx, sy - 0.25 * w), -1, {'near': ((bx + 0.7 * m, sy - 0.1 * m), 'back'), 'far': ((bx - 0.35 * m, sy - 0.05 * m), 'down')},
            {'near': ((bx + 0.4 * m, sy + 1.6 * w), -1), 'far': ((bx - 0.25 * m, sy + 1.6 * w), 1)}, m, torso=-12, head=-16, sx=0.96, back=True, light=light)
    clip = sy + 0.15 * m
    return [Layers(b, hers, hair).clip(clip), Layers(a, his, 'short').clip(clip)]


def leap(cx, gy, m, light, his='shorts', hers='bikini', hair='afro', lift=1.6):
    """En plein saut, main dans la main, les bras libres levés, les genoux repliés."""
    w = m * SHE
    up = lift * m
    hand = (cx, gy - 4.6 * m - up)
    ax, bx = cx - 1.15 * m, cx + 1.1 * m
    a = him((ax, stand(gy, m) - up), 1, {'near': ((ax - 1.2 * m, gy - 8.3 * m - up), 'back'), 'far': (hand, 'down')},
            {'near': ((ax - 0.35 * m, gy - 1.6 * m - up), 'back', (-0.4, 1)), 'far': ((ax + 0.3 * m, gy - 0.5 * m - up), 'back', (0.3, 1))}, m,
            torso=-6, head=-8, sx=0.55, head_sx=0.45, light=light)
    b = her((bx, stand(gy, w) - up * 1.05), -1, {'near': ((bx + 1.15 * m, gy - 8.0 * m - up), 'back'), 'far': (hand, 'down')},
            {'near': ((bx + 0.4 * m, gy - 1.9 * m - up), 'back', (0.4, 1)), 'far': ((bx - 0.25 * m, gy - 0.6 * m - up), 'back', (-0.3, 1))}, m,
            torso=6, head=10, sx=0.55, head_sx=0.45, light=light)
    return [Layers(a, his, 'short'), Layers(b, hers, hair)]


POSES.update({'gazing': gazing, 'follow': follow, 'seated': seated, 'leap': leap})


def twirl(cx, gy, m, light, his='suit', hers='gown', hair='braids', wind=1.0):
    """Il la fait tourner : leurs mains jointes au-dessus de sa tête à elle, la robe qui s'évase."""
    w = m * SHE
    ax, bx = cx - 1.3 * m, cx + 0.75 * m
    hand = (bx - 0.1 * m, gy - 9.1 * w)
    a = him((ax, stand(gy, m, 0.1)), 1, {'near': ((ax + 0.9 * m, gy - 4.6 * m), 'down'), 'far': (hand, 'down')},
            {'near': ((ax - 0.55 * m, gy - 0.2 * m), 'fwd'), 'far': ((ax + 0.55 * m, gy - 0.2 * m), 'fwd')}, m,
            torso=6, head=10, sx=0.35, head_sx=0.12, light=light)
    b = her((bx, stand(gy, w, 0.05)), -1, {'near': (hand, 'back'), 'far': ((bx + 1.3 * m, gy - 5.6 * w), 'down')},
            {'near': ((bx - 0.15 * m, gy - 0.25 * w), 'fwd', (-0.4, 1)), 'far': ((bx + 0.35 * m, gy - 0.12 * w), 'fwd')}, m,
            torso=-8, head=-12, sx=0.45, head_sx=0.2, light=light)
    return [Layers(a, his, 'short'), Layers(b, hers, hair, wind)]


def summit(cx, gy, m, light, his='trek', hers='explorer', hair='braids'):
    """Au sommet : il montre l'horizon du bras, elle contre lui, son bras autour de sa taille. De dos."""
    w = m * SHE
    ax, bx = cx - 0.75 * m, cx + 0.7 * m
    a = him((ax, stand(gy, m)), 1, {'near': ((ax - 2.3 * m, gy - 7.9 * m), 'down'), 'far': ((bx + 0.35 * m, gy - 6.1 * m), 'down')},
            {'near': ((ax - 0.55 * m, gy - 0.12 * m), 1), 'far': ((ax + 0.3 * m, gy - 0.12 * m), -1)}, m, torso=-3, head=-6, sx=0.96, back=True, front='far', light=light)
    b = her((bx, stand(gy, w)), -1, {'near': ((bx + 0.45 * m, gy - 3.4 * m), 'back'), 'far': ((ax + 0.1 * m, gy - 4.5 * m), 'down')},
            {'near': ((bx + 0.45 * m, gy - 0.12 * w), -1), 'far': ((bx - 0.1 * m, gy - 0.12 * w), 1)}, m, torso=-6, head=-12, sx=0.96, back=True, light=light)
    return [Layers(b, hers, hair), Layers(a, his, 'short')]


POSES.update({'twirl': twirl, 'summit': summit})
