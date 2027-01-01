"""The living room: furniture, lights, baked light and collision-ready GLB.

blender -b --python-exit-code 1 -P art/blender/room.py -- preview [samples] [views...]
blender -b --python-exit-code 1 -P art/blender/room.py -- bake [samples] [both|shell|things|export] [evening|night|morning]
Blender axes: X right, Y away from the window, Z up. The window wall is Y = -3.
"""
import bpy, sys, os, math, random, json
import numpy as np
from mathutils import Vector, Matrix
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import Kit

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'art', 'build', 'room')
PH = os.path.join(ROOT, 'art', 'vendor', 'polyhaven')
os.makedirs(OUT, exist_ok=True)
args = sys.argv[sys.argv.index('--') + 1:]
MODE = args[0]
SAMPLES = int(args[1]) if len(args) > 1 else 256
# Time of day for the baked light.
LIGHT = args[3] if MODE == 'bake' and len(args) > 3 else 'evening'
SUFFIX = '' if LIGHT == 'evening' else '_' + LIGHT
random.seed(11)
W, D, H = 7.2, 6.0, 2.6
WIN = dict(x=-1.75, z=1.45, w=1.35, h=1.25)
# Who sits where: x, y, turn in degrees. Shared with the game through layout.json.
PLACES = dict(teen=(-.27, .47, 3), dad=(.52, .62, 0), mom=(1.30, .62, -8), grandpa=(-1.95, .30, 38),
    dog=(-.98, -1.28, 200), cat=(-3.02, -1.32, 62))
SEAT = .385

# name: (texture, metres per tile, roughness, colour multiplier)
MATS = dict(
    plaster=('white_plaster_02', 1.6, .92, 1), floor=('wood_floor', 1.5, .45, .8),
        wood=('wood_floor', .9, .5, 1), boucle=('wool_boucle', .28, .95, 1),
    leather=('brown_leather', .5, .42, 1), cord=('ribbed_corduroy', .22, .9, 1),
        knit=('knitted_fleece', .25, .95, 1), hessian=('hessian_230', .2, .95, 1),
    teddy=('curly_teddy_natural', .3, .98, 1), carpet=('dirty_carpet', .55, 1, 1), matte=(None, 1, .75, 1),
        crumb=(None, 1, .75, 1), gloss=(None, 1, .22, 1), metal=(None, 1, .3, 1), leaf=(None, 1, .5, 1),
    shade=(None, 1, .9, 1), glow=(None, 1, 1, 1), art=(None, 1, .6, 1), screen=(None, 1, .15, 1),
        glass=(None, 1, .05, 1), night=(None, 1, 1, 1))

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


# Shell
def shell():
    k = Kit('shell')
    teal, cream, white = (.13, .27, .27), (.80, .68, .52), (.86, .82, .75)
    grid = lambda f, nu, nv, m, c: k.sheet(f, nu, nv, m, c)
    grid(lambda u, v: ((u - .5) * W, (v - .5) * D, 0), 12, 10, 'floor', (1, .86, .72))
    grid(lambda u, v: ((.5 - u) * W, (v - .5) * D, H), 6, 6, 'plaster', white)
    grid(lambda u, v: (-W / 2, (u - .5) * D, v * H), 8, 4, 'plaster', cream)
    grid(lambda u, v: (W / 2, (.5 - u) * D, v * H), 8, 4, 'plaster', cream)
    grid(lambda u, v: ((.5 - u) * -W, D / 2, v * H) if False else ((u - .5) * W, D / 2, v * H), 8, 4,
        'plaster', cream)
    # Window wall in four pieces round the opening.
    x0, x1, z0, z1 = WIN['x'] - WIN['w'] / 2, WIN['x'] + WIN['w'] / 2, WIN['z'] - WIN['h'] / 2, WIN['z'] + WIN['h'] / 2
    for a, b, c, d in ((-W / 2, x0, 0, H), (x1, W / 2, 0, H), (x0, x1, 0, z0), (x0, x1, z1, H)):
        grid(lambda u, v: (b + (a - b) * u, -D / 2, c + (d - c) * v), 5, 5, 'plaster', teal)
    # Window reveal, frame and sill.
    for p, q in (((x0, z0), (x0, z1)), ((x0, z1), (x1, z1)), ((x1, z1), (x1, z0)), ((x1, z0), (x0, z0))):
        grid(lambda u, v: (p[0] + (q[0] - p[0]) * u, -D / 2 - .16 * v, p[1] + (q[1] - p[1]) * u), 2, 2,
            'matte', white)
    w, h, f = WIN['w'], WIN['h'], .055
    with k.at(WIN['x'], -D / 2 - .06, WIN['z']):
        for s in (-1, 1):
            k.box((f, .05, h), 'matte', white, c=(s * (w - f) / 2, 0, 0))
            k.box((w - 2 * f, .05, f), 'matte', white, c=(0, 0, s * (h - f) / 2))
    with k.at(WIN['x'], -D / 2 + .012, WIN['z']):
        for s in (-1, 1):
            k.box((.09, .03, h + .18), 'matte', white, bevel=.008, c=(s * (w / 2 + .045), 0, 0))
        k.box((w + .18, .03, .09), 'matte', white, bevel=.008, c=(0, 0, h / 2 + .045))
        k.box((w + .26, .15, .035), 'matte', white, bevel=.01, c=(0, .055, -h / 2 - .0175))
    # Skirting and a picture rail.
    for sx in (-1, 1):
        k.box((.02, D, .11), 'matte', white, bevel=.006, c=(sx * (W / 2 - .01), 0, .055))
    for sy in (-1, 1):
        k.box((W, .02, .11), 'matte', white, bevel=.006, c=(0, sy * (D / 2 - .01), .055))
    # Door on the far wall.
    with k.at(-2.75, D / 2 - .02, 0):
        k.box((.94, .05, 2.08), 'matte', white, bevel=.01, c=(0, 0, 1.04))
        k.box((.80, .06, 2.0), 'wood', (.62, .42, .28), bevel=.006, c=(0, -.012, 1.0))
        for z in (.55, 1.45):
            k.box((.56, .02, .62), 'wood', (.52, .34, .22), bevel=.012, c=(0, -.045, z))
        k.cyl(.012, .05, 'metal', (.75, .6, .35), c=(.32, -.05, 1.0))
        k.box((.12, .018, .02), 'metal', (.75, .6, .35), bevel=.006, c=(.28, -.08, 1.02))
    return k.finish()


# Furniture
def seat_block(k, w, d, h, mat, col, arms, back_h, cushions, lean=.16, arm_w=.2, arm_h=.60, dents=(),
    feet=(.16, .10, .06), seed=0):
    """A sofa or armchair, front towards -Y, origin under the sitter's hips."""
    front, back = -.40, .50
    with k.at(0, 0, 0):
        k.cushion((w, back - front, .20), mat, col, r=.04, puff=.004, cuts=8, c=(0, (front + back) / 2, .175),
            seed=seed)
        with k.at(0, back - .06, SEAT + .05, rx=-8):
            k.cushion((w, .20, back_h), mat, col, r=.08, puff=.02, cuts=9, c=(0, .03, back_h / 2 - .22),
                seed=seed + 1)
        if arms:
            for s in (-1, 1):
                k.cushion((arm_w, back - front + .02, arm_h - .10), mat, col, r=.075, puff=.018, cuts=8,
                    c=(s * (w / 2 + arm_w / 2 - .02), (front + back) / 2 - .01, .10 + (arm_h - .10) / 2),
                        seed=seed + 3 + s)
        cw = w / cushions
        for i in range(cushions):
            x = -w / 2 + cw * (i + .5)
            near = [(a - x, b, r, dd) for a, b, r, dd in dents if abs(a - x) < cw * .75]
            k.cushion((cw - .008, .74, .17), mat, col, r=.05, puff=.028, cuts=14, dents=near,
                c=(x, front + .36, SEAT - .075), seed=seed + 10 + i)
            with k.at(x, back - .16, SEAT + .02, rx=-12):
                k.cushion((cw - .012, .19, .50), mat, col, r=.075, puff=.045, cuts=11, c=(0, .0, .24),
                    seed=seed + 20 + i, wrinkle=.007)
        for sx in (-1, 1):
            for y in (front + .06, back - .06):
                with k.at(sx * (w / 2 + (arm_w if arms else 0) - .09), y, 0):
                    k.cyl(.022, .09, 'wood', feet, r2=.028, n=14)


def tree_leaf(k, base, direction, length, width, col, droop=.5, fold=.25, mat='leaf', n=7):
    d = Vector(direction).normalized()
    side = d.cross(Vector((0, 0, 1)))
    side = side.normalized() if side.length > .01 else Vector((1, 0, 0))
    up = side.cross(d)
    def f(u, v):
        t = v
        w = width * math.sin(math.pi * min(1, t * .93 + .05)) ** .75 * (1 - t * .25)
        s = (u - .5) * 2
        return tuple(Vector(base) + d * length * t + side * w * s * .5 + up * (abs(s) * w * fold) - Vector((0,
            0, 1)) * droop * length * t * t)
    k.sheet(f, 4, n, mat, col, uvs=lambda p, nn: (p.x, p.y))


def furniture():
    k = Kit('things')
    # Rug. The pile is added in the game.
    with k.at(.15, -.75, 0):
        k.box((3.5, 2.5, .016), 'carpet', (.62, .30, .20), bevel=.006, c=(0, 0, .008))
    # Sofa for three.
    dents = [(PLACES[n][0] - .52, .02, .19, .05) for n in ('teen', 'dad', 'mom')]
    with k.at(.52, .62, 0):
        seat_block(k, 2.36, .9, .8, 'cord', (.20, .34, .36), True, .62, 3, dents=dents, seed=1)
    with k.at(-.66, .84, SEAT + .20, rz=22, rx=-24, ry=8):
        k.cushion((.42, .13, .42), 'cord', (.86, .52, .16), r=.055, puff=.05, cuts=10, seed=41, wrinkle=.008)
    with k.at(1.70, .88, SEAT + .20, rz=-16, rx=-20, ry=-10):
        k.cushion((.42, .13, .42), 'knit', (.72, .34, .26), r=.055, puff=.05, cuts=10, seed=42, wrinkle=.008)
    # Throw over the right arm.
    def throw(u, v):
        s = v * 1.05
        x = 1.67 + .02
        if s < .38:
            p = (x - .01, 0, .24 + s)
        elif s < .62:
            p = (x + (s - .38), 0, .625)
        else:
            p = (x + .255, 0, .625 - (s - .62))
        y = .28 + u * .42 + .012 * math.sin(v * 9 + u * 4)
        z = p[2] + .006 * math.sin(u * 22) + .004 * math.sin(v * 17)
        return (p[0] + .006 * math.sin(u * 19 + 1), y, z)
    k.sheet(throw, 22, 26, 'boucle', (.80, .66, .52), thick=.012)
    # Grandpa's leather armchair.
    x, y, r = PLACES['grandpa']
    with k.at(x, y, 0, rz=r):
        seat_block(k, .62, .9, .8, 'leather', (.62, .42, .32), True, .74, 1, arm_w=.17, arm_h=.665,
            dents=[(0, .02, .2, .045)], seed=60)
        with k.at(0, .39, 1.05, rx=-12):
            k.cushion((.40, .13, .2), 'leather', (.58, .38, .28), r=.055, puff=.025, cuts=8, seed=66)
    # Coffee table.
    with k.at(.62, -.72, 0):
        k.box((1.25, .62, .035), 'wood', (.60, .42, .28), bevel=.012, seg=3, c=(0, 0, .40))
        k.box((1.05, .46, .018), 'wood', (.52, .36, .24), bevel=.006, c=(0, 0, .15))
        for sx in (-1, 1):
            for sy in (-1, 1):
                with k.at(sx * .54, sy * .24, 0):
                    k.cyl(.019, .385, 'wood', (.5, .34, .22), r2=.027, n=16)
        with k.at(-.02, .02, .4175):
            pizza(k)
        with k.at(-.42, .06, .4175):
            popcorn(k)
        for x, y, c in ((.42, .17, (.72, .10, .08)), (.50, -.06, (.72, .10, .08)), (.34, -.20, (.10, .30, .42))):
            with k.at(x, y, .4175):
                k.lathe([(0, .004), (.026, 0), (.028, .003), (.037, .098), (.0385, .1), (.036, .099),
                    (.0335, .085), (0, .085)], 'gloss', c, 28)
                k.lathe([(0, .0852), (.0335, .0852)], 'gloss', (.12, .05, .02), 24)
        with k.at(-.22, -.22, .4175, rz=24):
            k.box((.045, .17, .018), 'matte', (.05, .05, .055), bevel=.006, c=(0, 0, .009))
            [k.box((.008, .008, .004), 'matte', (.35, .35, .36) if (i, j) != (1, 6) else (.7, .1, .08),
                bevel=.0015, c=((i - 1) * .012, -.065 + j * .018, .0195)) for i in range(3) for j in range(7)]
        for i, (c, w) in enumerate((((.18, .30, .36), .17), ((.70, .60, .42), .165), ((.55, .18, .14), .15))):
            with k.at(-.1, 0, .159 + i * .022, rz=8 * i):
                book(k, (w, .23, .022), c)
    lamps(k)
    media(k)
    shelf(k)
    dining(k)
    kitchen(k)
    window_dressing(k)
    zapper(k)
    plants(k)
    pouf(k)
    # Small table by Mom, with a lamp and a mug.
    with k.at(2.25, .60, 0):
        k.cyl(.23, .025, 'wood', (.56, .38, .25), n=40, bevel=.008, c=(0, 0, .52))
        k.cyl(.02, .52, 'metal', (.18, .15, .12), n=16)
        k.cyl(.15, .015, 'metal', (.18, .15, .12), n=32, bevel=.005)
        with k.at(-.09, -.12, .545):
            mug(k, (.82, .78, .70))
        with k.at(.12, -.08, .545, rz=30):
            book(k, (.13, .19, .02), (.16, .34, .30))
    # Pictures.
    with k.at(.55, D / 2 - .025, 1.62):
        frame(k, 1.25, .78, 0)
    with k.at(-1.35, D / 2 - .025, 1.72):
        frame(k, .42, .54, 1)
    with k.at(-1.35, D / 2 - .025, 1.12):
        frame(k, .42, .42, 2)
    # Slippers and a game box.
    for dx, rz in ((0, 12), (.13, -4)):
        with k.at(-1.52 + dx, -.62, 0, rz=30 + rz):
            slipper(k)
    return k.finish()


def book(k, size, col, title=True):
    w, d, h = size
    k.box((w, d, .0025), 'matte', col, bevel=.0008, c=(0, 0, .0012))
    k.box((w, d, .0025), 'matte', col, bevel=.0008, c=(0, 0, h - .0012))
    k.box((.003, d, h), 'matte', col, bevel=.001, c=(-w / 2 + .0015, 0, h / 2))
    k.box((w - .010, d - .008, h - .005), 'matte', (.86, .80, .68), bevel=0, c=(-.001, 0, h / 2))


def mug(k, col):
    k.lathe([(0, 0), (.036, 0), (.04, .004), (.041, .09), (.039, .092), (.037, .09), (.036, .012), (0, .010)],
        'gloss', col, 32)
    k.lathe([(0, .078), (.0365, .078)], 'gloss', (.10, .045, .02), 24)
    k.tube([(.040 + .028 * math.sin(math.pi * t), 0, .018 + .056 * t) for t in [i / 12 for i in range(13)]],
        .0055, 'gloss', col, 10)


def pizza(k):
    k.box((.40, .40, .008), 'matte', (.62, .47, .32), bevel=.002, c=(0, 0, .004))
    rnd = random.Random(3)
    R = .165
    def top(u, v):
        a = (.91 - u * .82) * 2 * math.pi
        r = v * R
        h = .012 + .005 * math.sin(r * 60 + a * 3) * v * (1 - v) + (.014 * math.exp(-((v - .94) / .055) ** 2))
        return (r * math.cos(a), r * math.sin(a), .008 + h)
    def tint(p):
        r = math.hypot(p.x, p.y) / R
        return .55 + .45 * (1 - max(0, r - .86) * 3.5) + .12 * math.sin(p.x * 190) * math.sin(p.y * 170)
    k.sheet(top, 84, 18, 'gloss', (.86, .55, .20), shade=tint)
    for u in (.09, .91):
        a = u * 2 * math.pi
        k.sheet(lambda s, t: (s * R * math.cos(a), s * R * math.sin(a), .008 + t * (.012 + .012 * (s > .88))),
            14, 2, 'matte', (.85, .68, .42))
    slices = []
    for _ in range(600):
        a = rnd.uniform(.13, .87) * 2 * math.pi
        r = R * .8 * math.sqrt(rnd.random())
        x, y = r * math.cos(a), r * math.sin(a)
        if len(slices) == 17 or any((x - u) ** 2 + (y - v) ** 2 < .037 ** 2 for u, v in slices):
            continue   # overlapping slices bake black
        slices.append((x, y))
        with k.at(r * math.cos(a), r * math.sin(a), .0195, rx=rnd.uniform(-7, 7), ry=rnd.uniform(-7, 7)):
            k.cyl(.017, .0035, 'gloss', (.62, .11, .05), n=20, bevel=.0014)
    for _ in range(26):
        a = rnd.uniform(.11, .89) * 2 * math.pi
        r = R * .85 * math.sqrt(rnd.random())
        with k.at(r * math.cos(a), r * math.sin(a), .021, rz=rnd.uniform(0, 360)):
            k.box((.009, .004, .002), 'crumb', (.14, .28, .06), bevel=.0008)


def popcorn(k):
    k.lathe([(0, 0), (.055, 0), (.062, .004), (.10, .075), (.112, .10), (.1095, .1015), (.097, .078),
        (.055, .012), (0, .010)], 'gloss', (.16, .36, .42), 40)
    # A mound with a single layer on top. Overlapping pieces would bake black.
    k.lathe([(.096, .080), (.072, .090), (.040, .099), (.0, .102)], 'matte', (.86, .74, .48), 32)
    rnd = random.Random(8)
    placed = []
    for i in range(3000):
        r = .086 * math.sqrt(rnd.random())
        a = rnd.uniform(0, 6.283)
        x, y = r * math.cos(a), r * math.sin(a)
        if any((x - u) ** 2 + (y - v) ** 2 < .0170 ** 2 for u, v in placed):
            continue
        placed.append((x, y))
        with k.at(x, y, .111 - .022 * (r / .096) ** 2, rz=rnd.uniform(0, 360), rx=rnd.uniform(0, 360)):
            blob(k, .0078 + rnd.random() * .0014, (.96, .87, .62) if rnd.random() < .85 else (.86, .60, .25), rnd)
    for x, y in ((.15, -.05), (.13, .10), (-.10, -.16), (.02, -.17)):
        with k.at(x, y, .008, rz=rnd.uniform(0, 360)):
            blob(k, .009, (.96, .87, .62), rnd)


def blob(k, r, col, rnd):
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=r)
    for v in bm.verts:
        v.co *= rnd.uniform(.80, 1.18)
    k._take(bm, 'crumb', col)


def slipper(k):
    k.cushion((.095, .26, .018), 'cord', (.30, .24, .22), r=.009, puff=.004, cuts=8, c=(0, 0, .011), wrinkle=0)
    k.sheet(lambda u, v: ((u - .5) * .098 * (1 - .25 * (1 - v) ** 3), -.13 + v * .14,
        .014 + .058 * math.sin(math.pi * u) ** .6 * (v * .85 + .15) ** .6), 14, 10, 'cord', (.34, .22, .20),
            thick=.005)


LIGHTS = []
def lamps(k):
    # Reading lamp behind Grandpa.
    with k.at(-2.72, .92, 0):
        k.cyl(.15, .022, 'metal', (.55, .42, .24), n=40, bevel=.008)
        k.cyl(.011, 1.50, 'metal', (.55, .42, .24), n=16, c=(0, 0, .02))
        k.lathe([(.235, 1.36), (.165, 1.66)], 'shade', (1, .84, .62), 48)
        k.lathe([(.163, 1.658), (.233, 1.362)], 'shade', (1, .84, .62), 48)
        k.lathe([(0, 1.49), (.022, 1.50), (.032, 1.53), (.022, 1.56), (0, 1.57)], 'glow', (1, .75, .45), 20)
    LIGHTS.append(('lamp', (-2.72, .92, 1.53), (1, .74, .48), 58, .035))
    # Table lamp by Mom.
    with k.at(2.30, .70, .545):
        k.lathe([(0, 0), (.055, 0), (.062, .006), (.075, .06), (.062, .12), (.022, .155), (.012, .20),
            (0, .20)], 'gloss', (.16, .33, .33), 36)
        k.lathe([(.135, .185), (.095, .36)], 'shade', (1, .84, .62), 44)
        k.lathe([(.093, .358), (.133, .187)], 'shade', (1, .84, .62), 44)
        k.lathe([(0, .22), (.018, .24), (.018, .26), (0, .28)], 'glow', (1, .75, .45), 16)
    LIGHTS.append(('side', (2.30, .70, .80), (1, .76, .52), 24, .03))
    # Pendant over the dining table.
    with k.at(1.75, 2.05, 0):
        k.tube([(0, 0, 1.78), (0, 0, H)], .004, 'matte', (.05, .05, .05), 8)
        k.lathe([(.21, 1.50), (.205, 1.56), (.15, 1.68), (.05, 1.76), (.02, 1.80), (0, 1.80)], 'gloss',
            (.10, .30, .16), 48)
        k.lathe([(0, 1.77), (.045, 1.75), (.145, 1.67), (.20, 1.555), (.206, 1.50)], 'matte', (.92, .86, .74), 48)
        k.lathe([(0, 1.57), (.03, 1.60), (.03, 1.63), (0, 1.67)], 'glow', (1, .8, .5), 18)
    LIGHTS.append(('pendant', (1.75, 2.05, 1.58), (1, .80, .58), 40, .03))


def media(k):
    y = -D / 2
    with k.at(.95, y + .24, 0):
        k.box((1.9, .40, .36), 'wood', (.46, .31, .21), bevel=.008, c=(0, 0, .30))
        for i in range(3):
            k.box((.60, .012, .32), 'wood', (.54, .37, .25), bevel=.004, c=(-.63 + .63 * i, .204, .30))
            k.cyl(.008, .02, 'metal', (.75, .6, .35), c=(-.63 + .63 * i, .215, .42), n=12)
        for sx in (-1, 1):
            for sy in (-1, 1):
                with k.at(sx * .85, sy * .14, 0):
                    k.cyl(.014, .125, 'wood', (.36, .24, .16), r2=.02, n=12)
        with k.at(0, -.05, .48):
            k.box((.34, .16, .012), 'gloss', (.03, .03, .035), c=(0, 0, .006))
            k.box((.05, .03, .08), 'gloss', (.03, .03, .035), c=(0, 0, .04))
            k.box((1.32, .035, .77), 'gloss', (.02, .02, .024), bevel=.008, c=(0, 0, .455))
            k.sheet(lambda u, v: ((.5 - u) * 1.285, .0182, .455 + (v - .5) * .735), 1, 1, 'screen', (1, 1, 1),
                uvs=lambda p, n: (.5 - p.x / 1.285, .5 + (p.z - .455) / .735))
        with k.at(.72, .06, .48):
            k.box((.24, .20, .05), 'gloss', (.05, .05, .06), bevel=.012, c=(0, 0, .025))
            k.box((.02, .002, .004), 'glow', (.2, .6, 1), bevel=0, c=(-.08, .101, .026))
        with k.at(-.76, .02, .48):
            k.lathe([(0, 0), (.045, 0), (.06, .05), (.05, .12), (.028, .17), (.034, .20), (.030, .20),
                (.024, .17), (0, .03)], 'gloss', (.72, .36, .20), 36)
        for i in range(7):
            a = i * 2.4
            tip = (-.76 + .10 * math.cos(a), .02 + .08 * math.sin(a), .48 + .40 + .05 * math.sin(i * 7))
            k.tube([(-.76, .02, .52), (-.76 + .03 * math.cos(a), .02 + .03 * math.sin(a), .72), tip], .0018,
                'leaf', (.36, .30, .14), 6)
            with k.at(*tip):
                k.lathe([(0, 0), (.007, .01), (.009, .035), (0, .07)], 'matte', (.80, .62, .36), 8)
    LIGHTS.append(('tv', (.95, y + .30, .94), (.50, .68, 1), 20, (1.25, .7)))


def shelf(k):
    rnd = random.Random(21)
    x = -W / 2 + .16
    y0 = 1.75
    w = 1.3
    with k.at(x, y0, 0, rz=90):   # local X runs along the wall, -Y faces the room
        for s in (-1, 1):
            k.box((.028, .28, 2.05), 'wood', (.50, .34, .23), bevel=.004, c=(s * w / 2, 0, 1.025))
        k.box((w, .012, 2.05), 'wood', (.42, .28, .19), bevel=0, c=(0, .134, 1.025))
        tops = [.06, .44, .82, 1.20, 1.58, 2.03]
        for z in tops:
            k.box((w, .28, .026), 'wood', (.54, .37, .25), bevel=.004, c=(0, 0, z))
        pal = [(.62, .16, .12), (.14, .28, .38), (.80, .62, .28), (.18, .34, .24), (.78, .70, .56),
            (.36, .17, .26), (.70, .36, .16), (.12, .13, .16), (.46, .55, .54)]
        for zi, z in enumerate(tops[:-1]):
            cx = -w / 2 + .03
            while cx < w / 2 - .07:
                if rnd.random() < .10 and cx < w / 2 - .30:
                    cx += .16
                    continue
                t = rnd.uniform(.016, .042)
                h = rnd.uniform(.19, .29)
                d = rnd.uniform(.14, .19)
                c = rnd.choice(pal)
                tilt = rnd.uniform(5, 11) if rnd.random() < .08 else 0
                with k.at(cx + t / 2, -.11 + d / 2, z + .013, ry=tilt):
                    k.box((t, d, h), 'matte', c, bevel=.003, c=(0, 0, h / 2))
                    if rnd.random() < .7:
                        k.box((t * .7, .001, .012), 'metal', (.8, .66, .36), bevel=0,
                            c=(0, -d / 2 - .0006, h * rnd.uniform(.65, .85)))
                cx += t + .0015 + (.04 if tilt else 0)
        # A trailing plant on top.
        with k.at(-.35, -.02, 2.045):
            k.lathe([(0, 0), (.055, 0), (.075, .11), (.079, .115), (.070, .113), (.066, .09), (0, .09)],
                'gloss', (.80, .76, .68), 32)
            for i in range(9):
                a = rnd.uniform(0, 6.28)
                L = rnd.uniform(.35, 1.15)
                out = rnd.uniform(.10, .17)
                sx = math.cos(a) * .5
                pts = []
                for j in range(12):
                    t = j / 11
                    pts.append((sx * out * 1.6 * min(1, t * 3) + .02 * math.sin(j * 1.3 + i),
                        -out * min(1, t * 4) - .06 * min(1, t * 5),
                            .11 + .05 * math.sin(min(1, t * 4) * math.pi) - L * max(0, t - .16)))
                k.tube(pts, .0018, 'leaf', (.24, .34, .12), 5)
                for j in range(1, 12):
                    s = 1 if j % 2 else -1
                    tree_leaf(k, pts[j], (s * rnd.uniform(.5, 1), -rnd.uniform(.2, .8), rnd.uniform(-.2, .3)),
                        rnd.uniform(.045, .07), rnd.uniform(.038, .055),
                            (.16 + rnd.random() * .1, .36 + rnd.random() * .12, .10), droop=.5, n=5)


def chair(k, col):
    for sx in (-1, 1):
        k.tube([(sx * .18, -.19, .44), (sx * .20, -.21, 0)], .014, 'wood', col, 10, taper=lambda t: 1 - .3 * t)
        k.tube([(sx * .20, .22, 0), (sx * .18, .19, .44), (sx * .185, .25, .88)], .014, 'wood', col, 10)
    k.cushion((.43, .42, .045), 'cord', (.20, .30, .30), r=.02, puff=.012, cuts=8, c=(0, 0, .46))
    for z in (.62, .74, .86):
        k.sheet(lambda u, v: ((u - .5) * .36, .215 + (z - .44) * .13 + .03 * math.sin(math.pi * u),
            z + (v - .5) * .06), 10, 2, 'wood', col, thick=.012)


def dining(k):
    with k.at(1.75, 2.05, 0):
        k.box((1.45, .80, .035), 'wood', (.64, .45, .30), bevel=.012, seg=3, c=(0, 0, .74))
        k.box((1.25, .62, .07), 'wood', (.54, .37, .25), bevel=.006, c=(0, 0, .69))
        for sx in (-1, 1):
            for sy in (-1, 1):
                k.tube([(sx * .62, sy * .30, .70), (sx * .66, sy * .34, 0)], .03, 'wood', (.54, .37, .25), 14,
                    taper=lambda t: 1 - .4 * t)
        for x, y, r in ((-.38, -.52, 178), (.38, -.50, 186), (-.36, .52, 4), (.40, .56, -10)):
            with k.at(x, y, 0, rz=r):
                chair(k, (.44, .30, .20))
        with k.at(-.05, .02, .7575):
            k.lathe([(0, 0), (.07, 0), (.075, .006), (.15, .055), (.165, .075), (.162, .077), (.145, .058),
                (.06, .010), (0, .008)], 'gloss', (.84, .80, .72), 44)
            rnd = random.Random(5)
            for x, y, z, c in ((.05, .03, .055, (.78, .16, .08)), (-.05, .04, .055, (.86, .52, .10)),
                (0, -.055, .055, (.70, .62, .12)), (.0, .015, .105, (.80, .22, .10))):
                with k.at(x, y, z):
                    k.lathe([(0, -.028), (.02, -.033), (.036, -.01), (.037, .012), (.022, .032), (.006, .030),
                        (0, .026)], 'gloss', c, 24)
                    k.tube([(0, 0, .026), (.003, 0, .042)], .0015, 'wood', (.3, .2, .1), 6)
        for x in (-.45, .42):
            with k.at(x, -.18, .7575):
                k.lathe([(0, 0), (.075, 0), (.115, .012), (.117, .015), (.075, .006), (0, .005)], 'gloss',
                    (.80, .82, .80), 40)
        with k.at(.52, .20, .7575):
            k.lathe([(0, 0), (.032, 0), (.034, .003), (.005, .008), (.004, .075), (.028, .10), (.038, .14),
                (.034, .19), (.033, .19), (.036, .14), (0, .10)], 'glass', (.9, .95, .95), 28)


def kitchen(k):
    x = W / 2
    counter, front = (.72, .68, .60), (.24, .36, .34)
    with k.at(x - .30, 1.9, 0):
        k.box((.60, 2.15, .10), 'matte', (.08, .08, .08), bevel=0, c=(.02, 0, .05))
        k.box((.58, 2.15, .78), 'matte', front, bevel=.004, c=(.01, 0, .49))
        k.box((.64, 2.18, .035), 'gloss', counter, bevel=.008, c=(-.02, 0, .8975))
        for i in range(4):
            y = -.805 + i * .537
            k.box((.018, .52, .52), 'matte', front, bevel=.006, c=(-.29, y, .40))
            k.box((.018, .52, .17), 'matte', front, bevel=.006, c=(-.29, y, .77))
            for z in (.62, .77):
                k.tube([(-.30, y - .06, z), (-.325, y - .06, z), (-.325, y + .06, z), (-.30, y + .06, z)],
                    .005, 'metal', (.75, .6, .35), 8)
        k.box((.34, 2.15, .66), 'matte', front, bevel=.004, c=(.13, 0, 1.78))
        for i in range(4):
            k.box((.016, .52, .64), 'matte', front, bevel=.006, c=(-.05, -.805 + i * .537, 1.78))
            k.tube([(-.058, -.62 + i * .537, 1.52), (-.08, -.62 + i * .537, 1.52),
                (-.08, -.62 + i * .537, 1.62), (-.058, -.62 + i * .537, 1.62)], .005, 'metal', (.75, .6, .35), 8)
        k.sheet(lambda u, v: (.298, (.5 - u) * 2.15, .915 + v * .535), 1, 1, 'gloss', (.80, .76, .66))
        k.box((.02, 1.9, .012), 'glow', (1, .82, .58), bevel=0, c=(.10, 0, 1.443))
        with k.at(-.02, -.62, .915):
            k.cyl(.075, .16, 'metal', (.62, .62, .62), n=32, bevel=.02, r2=.06)
            k.tube([(.06, 0, .12), (.12, 0, .13), (.125, 0, .05), (.075, 0, .03)], .007, 'matte',
                (.05, .05, .05), 8)
            k.tube([(-.06, 0, .06), (-.11, 0, .13)], .011, 'metal', (.62, .62, .62), 10,
                taper=lambda t: 1 - .5 * t)
        for i, (r, h, c) in enumerate(((.05, .19, (.70, .34, .20)), (.045, .15, (.82, .74, .58)),
            (.04, .12, (.18, .34, .34)))):
            with k.at(.08, .15 + i * .13, .915):
                k.cyl(r, h, 'gloss', c, n=28, bevel=.008)
                k.cyl(r * 1.03, .02, 'wood', (.6, .42, .28), n=28, bevel=.004, c=(0, 0, h))
    LIGHTS.append(('kitchen', (x - .22, 1.9, 1.43), (1, .86, .68), 14, (.06, 1.9)))


def window_dressing(k):
    y = -D / 2
    w, h = WIN['w'], WIN['h']
    # Curtains.
    for s in (-1, 1):
        def drape(u, v):
            x = WIN['x'] + s * (w / 2 + .10 + (u * .36) * (1 + .15 * v))
            f = math.sin(u * 32) * .026 * (.55 + .45 * v) + .010 * math.sin(u * 71 + 2) * v
            return (x, y + .085 + f, 2.28 - v * 2.2)
        k.sheet(drape, 64, 14, 'hessian', (.86, .58, .34), thick=.003)
    k.tube([(WIN['x'] - 1.25, y + .085, 2.30), (WIN['x'] + 1.25, y + .085, 2.30)], .013, 'metal',
        (.55, .42, .24), 14)
    for s in (-1, 1):
        with k.at(WIN['x'] + s * 1.25, y + .085, 2.30):
            k.lathe([(0, -.025), (.022, -.012), (.025, .006), (.014, .024), (0, .028)], 'metal',
                (.55, .42, .24), 20)
    with k.at(WIN['x'] + .42, y + .07, WIN['z'] - h / 2):
        k.lathe([(0, 0), (.04, 0), (.056, .085), (.06, .088), (.052, .086), (.048, .07), (0, .07)], 'matte',
            (.70, .33, .20), 28)
        rnd = random.Random(2)
        for i in range(13):
            a = i * 2.39
            tree_leaf(k, (.012 * math.cos(a), .012 * math.sin(a), .07),
                (math.cos(a) * .5, abs(math.sin(a)) * .5, 1.2), rnd.uniform(.08, .15), .016, (.22, .40, .20),
                    droop=.1, fold=.35)


def zapper(k):
    with k.at(*ZAP[:2], 0):
        k.cyl(.13, .02, 'matte', (.05, .05, .055), n=36, bevel=.006)
        k.cyl(.011, 1.02, 'metal', (.16, .16, .17), n=14)
        with k.at(0, 0, 1.02):
            k.cyl(.085, .035, 'matte', (.04, .04, .045), n=36, bevel=.01)
            k.cyl(.095, .045, 'matte', (.04, .04, .045), n=36, bevel=.018, c=(0, 0, .285))
            k.tube([(-.03, 0, .33), (-.03, 0, .37), (.03, 0, .37), (.03, 0, .33)], .004, 'metal', (.4, .4, .4), 8)
            for i in range(20):
                a = i / 20 * 2 * math.pi
                k.tube([(.078 * math.cos(a), .078 * math.sin(a), .03),
                    (.078 * math.cos(a), .078 * math.sin(a), .29)], .0016, 'metal', (.55, .55, .58), 6)
            for z in (.09, .16, .23):
                k.tube([(.079 * math.cos(a), .079 * math.sin(a),
                    z) for a in [i / 36 * 2 * math.pi for i in range(37)]], .0013, 'metal', (.55, .55, .58), 5)
            for s in (-1, 1):
                k.cyl(.014, .24, 'glow', (.50, .22, 1), n=16, c=(s * .026, 0, .038))
    LIGHTS.append(('zapper', (ZAP[0], ZAP[1], 1.18), (.42, .14, 1), 9, .06))
ZAP = (-.28, -2.45, 1.18)


def plants(k):
    rnd = random.Random(14)
    with k.at(3.05, -2.42, 0):
        k.lathe([(0, 0), (.13, 0), (.17, .30), (.178, .31), (.160, .305), (.150, .26), (0, .26)], 'matte',
            (.80, .74, .62), 44)
        for i in range(11):
            a = i * 2.39996 + 1
            L = rnd.uniform(.75, 1.35)
            o = rnd.uniform(.22, .45)
            pts = [(o * t ** 1.5 * math.cos(a), o * t ** 1.5 * math.sin(a),
                .25 + L * t) for t in [j / 9 for j in range(10)]]
            pts = [(min(p[0], .45), max(p[1], -.48), p[2]) for p in pts]
            k.tube(pts, .006, 'leaf', (.26, .36, .14), 7, taper=lambda t: 1 - .5 * t)
            tree_leaf(k, pts[-1], (math.cos(a) * .9 if math.cos(a) < 0 else .15,
                math.sin(a) * .9 if math.sin(a) > 0 else .1, .35), rnd.uniform(.30, .46),
                    rnd.uniform(.22, .32), (.10 + rnd.random() * .06, .28 + rnd.random() * .1, .10),
                        droop=.55, fold=.12, n=12)
    with k.at(-3.2, 2.62, 0):
        k.cyl(.12, .42, 'cord', (.70, .56, .38), n=32, bevel=.02)
        for i in range(16):
            a = i * 2.4
            tree_leaf(k, (.03 * math.cos(a), .03 * math.sin(a), .38),
                (math.cos(a) * .35, min(.2, math.sin(a) * .35), 1.2), rnd.uniform(.45, .85), .06,
                    (.20, .36 + rnd.random() * .08, .14), droop=.12, fold=.3, n=9)


def pouf(k):
    x, y, r = PLACES['cat']
    with k.at(x, y, 0):
        k.cushion((.62, .62, .40), 'teddy', (.86, .72, .54), r=.15, puff=.03, cuts=14, c=(0, 0, .20),
            dents=[(0, 0, .2, .02)], seed=90)


def frame(k, w, h, which):
    for s in (-1, 1):
        k.box((.035, .035, h), 'wood', (.36, .24, .16), bevel=.005, c=(s * (w / 2 - .0175), 0, 0))
        k.box((w - .07, .035, .035), 'wood', (.36, .24, .16), bevel=.005, c=(0, 0, s * (h / 2 - .0175)))
    a, b = w / 2 - .035, h / 2 - .035
    u0, u1 = ((0, .6), (.6, 1), (.6, 1))[which]
    v0, v1 = ((0, 1), (.5, 1), (0, .5))[which]
    k.sheet(lambda u, v: ((u - .5) * 2 * a, -.008, (v - .5) * 2 * b), 1, 1, 'art', uvs=lambda p,
        n: (u0 + (u1 - u0) * (p.x / (2 * a) + .5), v0 + (v1 - v0) * (p.z / (2 * b) + .5)))


def painting():
    """Texture atlas of the three wall pictures."""
    N, M = 1000, 600
    y, x = np.mgrid[0:M, 0:N].astype(np.float32)
    u = x / 600
    v = y / M
    im = np.zeros((M, N, 3), np.float32)
    rs = np.random.default_rng(3)
    sky = np.stack([.86 - .45 * v, .52 - .20 * v, .30 + .18 * v], -1)
    im[:] = sky
    sun = np.exp(-(((u - .68) ** 2 + (v - .56) ** 2) / .0032) ** 2)
    im += (np.array([1, .86, .55]) - im) * sun[..., None]
    for i, (base, col) in enumerate(((.52, (.52, .32, .36)), (.42, (.34, .27, .34)), (.30, (.20, .25, .26)),
        (.17, (.12, .19, .15)), (.07, (.30, .22, .10)))):
        ridge = base + .05 * np.sin(u * (5 + i * 2.3) + i * 2) + .025 * np.sin(u * (13 + i * 5) + i) + .004 * np.sin(u * 90 + i * 3)
        im = np.where((v < ridge)[..., None], np.array(col) * (.85 + .25 * (v / ridge))[..., None], im)
    stroke = np.repeat(rs.normal(0, 1, (M, N // 10 + 1)), 10, 1)[:, :N]
    im += .028 * (stroke + np.roll(stroke, 1, 0))[..., None]
    p = (x >= 600) & (y >= 300)
    cx, cy = 800, 450
    X = np.abs(x - cx) / 100
    Y = (y - cy) / 100
    im = np.where(p[..., None], np.array([.84, .78, .66]), im)
    wing = p & (((X - .55) / .62) ** 2 + ((Y - .22 - X * .25) / .34) ** 2 < 1) | p & (((X - .38) / .42) ** 2 + ((Y + .32) / .36) ** 2 < 1)
    im = np.where(wing[..., None], np.stack([.46 + .18 * np.sin(X * 22), .27 + .10 * np.sin(X * 22),
        .16 + 0 * X], -1), im)
    eye = p & (((X - .62) / .11) ** 2 + ((Y - .36) / .11) ** 2 < 1)
    im = np.where(eye[..., None], np.array([.90, .66, .28]), im)
    body = p & ((X / .09) ** 2 + (Y / .62) ** 2 < 1)
    im = np.where(body[..., None], np.array([.20, .13, .09]), im)
    q = (x >= 600) & (y < 300)
    arc = np.hypot(x - 800, y - 60)
    band = (arc // 38).astype(int)
    pal = np.array([(.80, .32, .18), (.86, .62, .30), (.16, .32, .34), (.86, .78, .64), (.52, .20, .20),
        (.24, .40, .34)])
    im = np.where(q[..., None], np.where((arc < 228)[..., None], pal[band % 6], np.array([.88, .82, .70])), im)
    px = np.ones((M, N, 4), np.float32)
    px[..., :3] = np.clip(im * 1.25, 0, 1)
    img = bpy.data.images.new('art', N, M)
    img.pixels.foreach_set(px.ravel())
    img.filepath_raw = os.path.join(OUT, 'art.png')
    img.file_format = 'PNG'
    img.save()
    return img


# Materials and light
def materials():
    art = painting()
    for m in bpy.data.materials:
        if m.name not in MATS:
            continue
        tex, tile, rough, gain = MATS[m.name]
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        N, L = nt.nodes.new, nt.links.new
        out = N('ShaderNodeOutputMaterial')
        b = N('ShaderNodeBsdfPrincipled')
        L(b.outputs[0], out.inputs[0])
        b.inputs['Roughness'].default_value = rough
        vc = N('ShaderNodeVertexColor')
        vc.layer_name = 'Color'
        if m.name == 'metal':
            b.inputs['Metallic'].default_value = 1
        if tex:
            uv = N('ShaderNodeUVMap')
            uv.uv_map = 'UVMap'
            mp = N('ShaderNodeMapping')
            mp.inputs['Scale'].default_value = (1 / tile,) * 3
            L(uv.outputs[0], mp.inputs[0])
            t = N('ShaderNodeTexImage')
            t.image = bpy.data.images.load(os.path.join(PH, tex + '_diff.jpg'), check_existing=True)
            L(mp.outputs[0], t.inputs[0])
            mix = N('ShaderNodeMix')
            mix.data_type = 'RGBA'
            mix.blend_type = 'MULTIPLY'
            mix.inputs[0].default_value = 1
            grey = TEX_GAIN[tex]
            v = N('ShaderNodeVectorMath')
            v.operation = 'SCALE'
            v.inputs['Scale'].default_value = grey
            L(t.outputs[0], v.inputs[0])
            L(v.outputs[0], mix.inputs[6])
            L(vc.outputs[0], mix.inputs[7])
            L(mix.outputs[2], b.inputs['Base Color'])
        elif m.name == 'art':
            t = N('ShaderNodeTexImage')
            t.image = art
            L(t.outputs[0], b.inputs['Base Color'])
        elif m.name == 'shade':
            tr = N('ShaderNodeBsdfTranslucent')
            tr.inputs[0].default_value = (.80, .64, .44, 1)
            L(tr.outputs[0], out.inputs[0])
        elif m.name in ('glow', 'screen', 'night'):
            e = N('ShaderNodeEmission')
            L(vc.outputs[0], e.inputs[0])
            e.inputs[1].default_value = {'glow': 3 if LIGHT == 'evening' else 0, 'screen': .5, 'night': .1}[m.name]
            L(e.outputs[0], out.inputs[0])
        else:
            L(vc.outputs[0], b.inputs['Base Color'])

TEX_GAIN = {}
def measure():
    """Normalises each texture to the same average, so vertex colours stay accurate."""
    for tex in {v[0] for v in MATS.values() if v[0]}:
        im = bpy.data.images.load(os.path.join(PH, tex + '_diff.jpg'), check_existing=True)
        a = np.empty(len(im.pixels), np.float32)
        im.pixels.foreach_get(a)
        a = a.reshape(-1, 4)[:, :3]
        lin = np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)
        TEX_GAIN[tex] = float(1 / max(.05, lin.mean()))


# Direction of the morning sun. Matches src/world/moods.ts.
SUN = (.40, 3.3, -.62)
# Which lamps are on at each time of day, and how brightly, and the light from the window: watts and colour.
LAMPS = dict(evening=None, night=dict(tv=1.5, zapper=1.4), morning=dict(tv=.6, zapper=.5))
WINDOW_LIGHT = dict(evening=(16, (.34, .48, 1)), night=(75, (.34, .50, 1)), morning=(190, (.66, .82, 1)))


def add_lights():
    made = {}
    on = LAMPS[LIGHT]
    for name, pos, col, watts, size in LIGHTS:
        power = 1 if on is None else on.get(name, 0)
        if not power:
            continue
        if isinstance(size, tuple):
            l = bpy.data.lights.new(name, 'AREA')
            l.shape = 'RECTANGLE'
            l.size, l.size_y = size
            o = bpy.data.objects.new(name, l)
            d = Vector((0, 1, 0)) if name == 'tv' else Vector((-.25, 0, -1))
            o.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        else:
            l = bpy.data.lights.new(name, 'POINT')
            l.shadow_soft_size = size
            o = bpy.data.objects.new(name, l)
        l.energy = watts * power
        l.color = col
        o.location = pos
        sc.collection.objects.link(o)
        made[name] = o
    moon = bpy.data.lights.new('moon', 'AREA')
    moon.shape = 'RECTANGLE'
    moon.size, moon.size_y = WIN['w'], WIN['h']
    moon.energy, moon.color = WINDOW_LIGHT[LIGHT]
    o = bpy.data.objects.new('moon', moon)
    o.location = (WIN['x'], -D / 2 - .5, WIN['z'] + .2)
    o.rotation_euler = Vector((.15, 1, -.25)).to_track_quat('-Z', 'Y').to_euler()
    sc.collection.objects.link(o)
    if LIGHT == 'morning':
        sun = bpy.data.lights.new('sun', 'SUN')
        sun.energy = 13
        sun.color = (1, .78, .52)
        sun.angle = math.radians(1.2)
        o = bpy.data.objects.new('sun', sun)
        o.rotation_euler = Vector(SUN).to_track_quat('-Z', 'Y').to_euler()
        sc.collection.objects.link(o)
    w = bpy.data.worlds.new('w')
    sc.world = w
    w.use_nodes = True
    b = next(n for n in w.node_tree.nodes if n.type == 'BACKGROUND')
    b.inputs[0].default_value = (.5, .4, .35, 1)
    b.inputs[1].default_value = .012 if LIGHT == 'evening' else .006 if LIGHT == 'night' else .03


def bring_people():
    for who, (x, y, r) in PLACES.items():
        path = os.path.join(ROOT, 'art', 'build', 'pets' if who in ('dog', 'cat') else 'people', who + '.glb')
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        e = bpy.data.objects.new('at_' + who, None)
        sc.collection.objects.link(e)
        e.location = (x, y, .40 if who == 'cat' else (.016 if who == 'dog' else 0))
        e.rotation_euler.z = math.radians(r)
        for o in set(bpy.data.objects) - before:
            if o.parent is None and o is not e:
                o.parent = e


def cycles(samples):
    sc.render.engine = 'CYCLES'
    p = bpy.context.preferences.addons['cycles'].preferences
    p.compute_device_type = 'METAL'
    p.get_devices()
    for d in p.devices:
        d.use = True
    sc.cycles.device = 'GPU'
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = False
    sc.cycles.sample_clamp_indirect = 3
    sc.cycles.max_bounces = 7
    sc.cycles.diffuse_bounces = 5
    sc.cycles.caustics_reflective = sc.cycles.caustics_refractive = False


def flat_faces(o):
    """Weights normals by face area, so flat tops shade flat up to their bevels."""
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    m = o.modifiers.new('normals', 'WEIGHTED_NORMAL')
    m.mode = 'FACE_AREA'
    m.weight = 100
    m.keep_sharp = True
    bpy.ops.object.modifier_apply(modifier=m.name)
    o.select_set(False)


def light_crumbs(o):
    """Crumbs are smaller than a light-map texel. Uses the light of the surface below and tints by normal."""
    from mathutils.bvhtree import BVHTree
    from mathutils.interpolate import poly_3d_calc
    me = o.data
    crumb = me.materials.find('crumb')
    light = me.uv_layers['light'].data
    col = me.color_attributes['Color']
    co = [v.co for v in me.vertices]
    under = [p for p in me.polygons if p.material_index != crumb and p.normal.z > .5]
    tree = BVHTree.FromPolygons(co, [p.vertices[:] for p in under])
    done = set()
    for f in me.polygons:
        if f.material_index != crumb:
            continue
        at, _, i, _ = tree.ray_cast(f.center + Vector((0, 0, .004)), Vector((0, 0, -1)), .1)
        if at is None:
            at, _, i, _ = tree.find_nearest(f.center)
        g = under[i]
        w = poly_3d_calc([co[v] for v in g.vertices], at)
        uv = Vector((sum(k * light[l].uv[0] for k, l in zip(w, g.loop_indices)),
            sum(k * light[l].uv[1] for k, l in zip(w, g.loop_indices))))
        for l in f.loop_indices:
            light[l].uv = uv
            v = me.loops[l].vertex_index
            key = l if col.domain == 'CORNER' else v
            if key in done:
                continue
            done.add(key)
            c = col.data[key].color
            s = .50 + .55 * (me.vertices[v].normal.z * .5 + .5)
            col.data[key].color = (c[0] * s, c[1] * s, c[2] * s, 1)


room = shell()
things = furniture()
flat_faces(room)
flat_faces(things)
measure()
materials()
add_lights()
bring_people()
for o in (room, things):
    print('ROOM', o.name, 'triangles', sum(len(p.vertices) - 2 for p in o.data.polygons), 'materials',
        len(o.data.materials))

if MODE == 'preview':
    cycles(SAMPLES)
    sc.cycles.use_denoising = True
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Punchy'
    sc.view_settings.exposure = .3
    sc.render.resolution_x, sc.render.resolution_y = 1100, 620
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.clip_start = .01
    cam.data.lens = 17
    views = [((-1.9, -2.8, 1.5), (.3, 1.2, .8)), ((.8, -2.3, 1.1), (.3, 1, .75)),
        ((2.9, 1.2, 1.9), (-1.6, -1.6, .7)), ((-1.2, -1.6, .75), (-2.0, .4, .9))]
    for i in [int(a) for a in args[2:]] or range(len(views)):
        p, t = views[i]
        cam.location = p
        cam.rotation_euler = (Vector(t) - Vector(p)).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(OUT, f'view_{i}.png')
        bpy.ops.render.render(write_still=True)

if MODE == 'bake':
    cycles(SAMPLES)
    sc.render.bake.margin = 6
    sc.render.bake.use_pass_direct = sc.render.bake.use_pass_indirect = True
    sc.render.bake.use_pass_color = False
    which = args[2] if len(args) > 2 else 'both'
    for o, size in ((room, 1024), (things, 2048)):
        me = o.data
        # Export UVs in tiles, so the game needs no per-material scale.
        uv = me.uv_layers['UVMap'].data
        scale = [1 / MATS[m.name][1] for m in me.materials]
        for f in me.polygons:
            for i in f.loop_indices:
                uv[i].uv = uv[i].uv * scale[f.material_index]
        for m in me.materials:
            for n in m.node_tree.nodes:
                if n.type == 'MAPPING':
                    n.inputs['Scale'].default_value = (1, 1, 1)
        me.uv_layers.new(name='light')
        me.uv_layers['light'].active = True
        me.uv_layers['light'].active_render = True
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=.0012, area_weight=.2,
            correct_aspect=True)
        bpy.ops.object.mode_set(mode='OBJECT')
        if which not in ('both', o.name):
            continue
        img = bpy.data.images.new('light_' + o.name, size, size, float_buffer=True)
        img.colorspace_settings.name = 'Non-Color'
        for m in me.materials:
            n = m.node_tree.nodes.new('ShaderNodeTexImage')
            n.image = img
            m.node_tree.nodes.active = n
            n.select = True
        bpy.ops.object.bake(type='DIFFUSE')
        a = np.empty(size * size * 4, np.float32)
        img.pixels.foreach_get(a)
        a = a.reshape(size, size, 4)
        np.save(os.path.join(OUT, f'light_{o.name}{SUFFIX}.npy'), a[::-1, :, :3].astype(np.float16))
        print('BAKED', o.name, 'mean', a[..., :3].mean().round(3), '99%',
            np.percentile(a[..., :3], 99).round(2), 'max', a[..., :3].max().round(1))
    if which == 'export' or (which == 'both' and LIGHT == 'evening'):
        light_crumbs(things)
        for m in list(room.data.materials) + list(things.data.materials):
            nt = m.node_tree
            nt.nodes.clear()
            out = nt.nodes.new('ShaderNodeOutputMaterial')
            b = nt.nodes.new('ShaderNodeBsdfPrincipled')
            nt.links.new(b.outputs[0], out.inputs[0])
            c = nt.nodes.new('ShaderNodeVertexColor')
            c.layer_name = 'Color'
            nt.links.new(c.outputs[0], b.inputs['Base Color'])   # the exporter keeps only colours a material uses
        bpy.ops.object.select_all(action='DESELECT')
        room.select_set(True)
        things.select_set(True)
        for o in (room, things):
            o.data.uv_layers['UVMap'].active = True
            o.data.uv_layers['UVMap'].active_render = True
            o.data.color_attributes.active_color = o.data.color_attributes['Color']
        # The exporter keeps vertex colours only for the first material of a mesh, so give each material its own mesh.
        for o in (room, things):
            bpy.ops.object.select_all(action='DESELECT')
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.mode_set(mode='EDIT')
            bpy.ops.mesh.separate(type='MATERIAL')
            bpy.ops.object.mode_set(mode='OBJECT')
        bpy.ops.object.select_all(action='DESELECT')
        for o in bpy.data.objects:
            if o.type == 'MESH' and o.name.split('.')[0] in ('shell', 'things'):
                o.select_set(True)
        bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'room.glb'), export_format='GLB',
            use_selection=True, export_yup=True, export_vertex_color='MATERIAL', export_animations=False)
        g = lambda v: [round(v[0], 4), round(v[2], 4), round(-v[1], 4)]   # to the game's axes
        json.dump(dict(size=[W, H, D], places={n: dict(pos=g((x, y,
            .40 if n == 'cat' else (.016 if n == 'dog' else 0))), turn=math.radians(r)) for n,
                (x, y, r) in PLACES.items()},
                       window=dict(pos=g((WIN['x'], -D / 2, WIN['z'])), w=WIN['w'], h=WIN['h']),
                           zapper=g(ZAP), rug=dict(pos=g((.15, -.75, .016)), w=3.5, d=2.5),
                               tv=dict(pos=g((.95, -D / 2 + .21, .935)), w=1.285, h=.735),
                       lights={n: dict(pos=g(p), color=c, watts=e) for n, p, c, e, _ in LIGHTS}),
                           open(os.path.join(OUT, 'layout.json'), 'w'), indent=1)
