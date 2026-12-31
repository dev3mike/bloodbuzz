"""Builds one member of the family as a posed, rigged GLB.

blender -b --python-exit-code 1 -P art/blender/people.py -- grandpa
Needs the MPFB extension and the CC0 packs listed in docs/ASSETS.md under art/vendor/packs.
"""
import bpy, bmesh, sys, os, glob, importlib, math, json
import numpy as np
from mathutils import Vector, Matrix, Quaternion

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PACKS = os.path.join(ROOT, 'art', 'vendor', 'packs')
OUT = os.path.join(ROOT, 'art', 'build', 'people')
TEX = os.path.join(OUT, 'tex')
os.makedirs(TEX, exist_ok=True)

FACE_MORPHS = ['eyeBlinkLeft', 'eyeBlinkRight', 'jawOpen', 'browInnerUp', 'browDownLeft', 'browDownRight',
               'eyeWideLeft', 'eyeWideRight', 'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft',
                   'mouthFrownRight']
ANKLE = .085  # height of the ankle joint above the sole
ZONES = ['body', 'eyelid', 'ear', 'nose', 'face', 'neck', 'hand', 'arm', 'leg', 'foot']

# Directions are (outward, forward, up), so one line describes both sides.
PEOPLE = {
    'grandpa': dict(
        macro=dict(gender=1.0, age=0.93, muscle=0.42, weight=0.66, proportions=0.42, height=0.46, cupsize=0.5,
            firmness=0.5),
        targets={'nose/nose-scale-vert-incr': .35, 'nose/nose-volume-incr': .45, 'nose/nose-hump-incr': .4,
            'ears/{lr}-ear-scale-incr': .5,
                 'cheek/{lr}-cheek-volume-decr': .3, 'chin/chin-jaw-drop-incr': .25,
                     'eyebrows/eyebrows-angle-down': .4, 'head/head-square': .3},
        skin='makehuman_system_assets/skins/old_caucasian_male', eyes='grey',
        parts=[('hair', 'hair/short04', dict(grey=1.0, gain=2.6)),
            ('brow', 'eyebrows/eyebrow010', dict(grey=1.0, gain=3.0)), ('lash', 'eyelashes/eyelashes02', {}),
               ('cloth', 'namuhekam_male_polo_shirt', dict(tint=(.95, 1.10, .82), gain=1.25)),
                   ('cloth', 'toigo_wool_pants', dict(tint=(1.35, 1.15, .92), gain=1.7)),
               ('glasses', 'spamrakuen_tbm_glasses_frames_01', dict(tint=(1.2, .8, .5)))],
        hip=.51, lean=-27, head=(-10, 9, 8), jaw=.05,
        pose=dict(upperarm=(.42, .28, -.86), lowerarm=(.10, .96, -.12), thigh=(.20, .97, .08),
            calf=(.05, .30, -.95), foot=(.18, .95, -.25)),
        palm=(0, 0, -1), curl=28),
    'teen': dict(
        macro=dict(gender=1.0, age=0.36, muscle=0.42, weight=0.40, proportions=0.6, height=0.50, cupsize=0.5,
            firmness=0.5),
        targets={'nose/nose-point-up': .3, 'cheek/{lr}-cheek-volume-incr': .3,
            'eyes/{lr}-eye-scale-incr': .25, 'head/head-oval': .4},
        skin='makehuman_system_assets/skins/young_caucasian_male', eyes='brown',
        parts=[('hair', 'hair/short02', dict(tint=(1.5, 1.05, .75))), ('brow', 'eyebrows/eyebrow006', {}),
            ('lash', 'eyelashes/eyelashes01', {}),
               ('cloth', 'elvs_crude_t-shirt_male', dict(tint=(.86, .38, .16))),
                   ('cloth', 'cortu_cargo_pants', dict(tint=(1.5, 1.5, 1.6), gain=2))],
        hip=.47, lean=10, head=(12, 0, 0), jaw=0,
        pose=dict(upperarm=(.24, .42, -.87), lowerarm=(-.44, .86, .08), thigh=(.36, .92, .02),
            calf=(-.02, .12, -.99), foot=(.25, .95, -.22)),
        palm=(-1, 0, -.25), curl=38),
    'dad': dict(
        macro=dict(gender=1.0, age=0.62, muscle=0.6, weight=0.64, proportions=0.5, height=0.62, cupsize=0.5,
            firmness=0.5),
        targets={'chin/chin-width-incr': .4, 'nose/nose-width1-incr': .3, 'head/head-square': .5,
            'neck/neck-scale-horiz-incr': .3},
        skin='makehuman_system_assets/skins/middleage_caucasian_male', eyes='bluegreen',
        parts=[('hair', 'hair/short01', dict(tint=(1.15, .85, .65), gain=1.1)),
            ('brow', 'eyebrows/eyebrow010', {}), ('lash', 'eyelashes/eyelashes02', {}),
               ('cloth', 'toigo_basic_tucked_t-shirt', dict(tint=(.55, .76, 1.1), gain=1.2)),
                   ('cloth', 'toigo_wool_pants', dict(tint=(1.05, 1.0, .92), gain=2))],
        hip=.47, lean=-16, head=(4, 0, -12), jaw=0,
        pose=dict(upperarm=(.40, .18, -.90), lowerarm=(-.30, .90, -.28), thigh=(.30, .95, .03),
            calf=(.0, .18, -.98), foot=(.25, .95, -.22)),
        palm=(0, 0, -1), curl=24),
    'mom': dict(
        macro=dict(gender=0.0, age=0.56, muscle=0.45, weight=0.48, proportions=0.68, height=0.52, cupsize=0.5,
            firmness=0.55),
        targets={'nose/nose-scale-horiz-decr': .3, 'cheek/{lr}-cheek-bones-incr': .4,
            'mouth/mouth-upperlip-volume-incr': .3, 'mouth/mouth-lowerlip-volume-incr': .3, 'head/head-oval': .5},
        skin='makehuman_system_assets/skins/middleage_caucasian_female', eyes='green',
        parts=[('hair', 'hair/ponytail01', dict(tint=(1.1, .85, .75))), ('brow', 'eyebrows/eyebrow002', {}),
            ('lash', 'eyelashes/eyelashes03', {}),
               ('cloth', 'joepal_crude_t-shirt_female', dict(tint=(.80, .66, .42))),
                   ('cloth', 'cortu_jeans_shorts', dict(tint=(1.5, 1.6, 1.9)))],
        hip=.46, lean=-10, head=(5, 0, 10), jaw=0,
        pose=dict(upperarm=(.26, .24, -.93), lowerarm=(-.42, .84, -.18), thigh=(.10, .98, .06),
            calf=(-.05, .22, -.97), foot=(.12, .93, -.33),
                  thigh_r=(-.13, .95, .24), calf_r=(-.20, .42, -.88), foot_r=(-.05, .85, -.52)),
        palm=(-.2, 0, -1), curl=30),
}

M = 'bl_ext.user_default.mpfb'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.preferences.addon_enable(module=M)
svc = lambda f, c: getattr(importlib.import_module(f'{M}.services.{f}'), c)
Human, Target = svc('humanservice', 'HumanService'), svc('targetservice', 'TargetService')
Mhclo = importlib.import_module(f'{M}.entities.clothes.mhclo').Mhclo


def find(pattern):
    hits = sorted(glob.glob(os.path.join(PACKS, '*', pattern)) + glob.glob(os.path.join(PACKS, '*', '*', pattern)))
    if not hits:
        raise SystemExit(f'Missing asset: {pattern}')
    return hits[0]


def mhmat(path):
    out = {}
    for line in open(path, errors='ignore'):
        bits = line.split(None, 1)
        if len(bits) == 2 and bits[0].lower() in ('diffusetexture', 'normalmaptexture', 'diffusecolor'):
            v = bits[1].strip()
            out[bits[0].lower()] = v if 'color' in bits[0].lower() else os.path.join(os.path.dirname(path), v)
    return out


def image(src, name, size, grey=0, gain=1, tint=(1, 1, 1)):
    """Resizes a texture and bakes in colour changes."""
    img = bpy.data.images.load(src, check_existing=False)
    if max(img.size) > size:
        img.scale(size, max(1, round(size * img.size[1] / img.size[0])))
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)
    if grey or gain != 1 or tuple(tint) != (1, 1, 1):
        lum = (px[:, :3] @ np.array([.3, .59, .11], np.float32))[:, None]
        px[:, :3] = np.clip((px[:, :3] * (1 - grey) + lum * grey) * gain * np.array(tint, np.float32), 0, 1)
    new = bpy.data.images.new(name, w, h, alpha=True)
    new.pixels.foreach_set(px.ravel())
    new.filepath_raw = os.path.join(TEX, name + '.png')
    new.file_format = 'PNG'
    new.save()
    bpy.data.images.remove(img)
    return new, bool((px[:, 3] < .9).mean() > .002)


def material(name, mat, size=1024, alpha=None, **colour):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = .6
    if mat.get('diffusetexture') and os.path.exists(mat['diffusetexture']):
        img, has_alpha = image(mat['diffusetexture'], name, size, **colour)
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = img
        nt.links.new(t.outputs['Color'], bsdf.inputs['Base Color'])
        if has_alpha if alpha is None else alpha:
            nt.links.new(t.outputs['Alpha'], bsdf.inputs['Alpha'])
    else:
        c = [float(x) for x in mat.get('diffusecolor', '.8 .8 .8').split()]
        t = colour.get('tint', (1, 1, 1))
        bsdf.inputs['Base Color'].default_value = (*(min(1, a * b) for a, b in zip(c, t)), 1)
    nm = mat.get('normalmaptexture')
    if nm and os.path.exists(nm):
        img, _ = image(nm, name + '_n', size)
        img.colorspace_settings.name = 'Non-Color'
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = img
        n = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(t.outputs['Color'], n.inputs['Color'])
        nt.links.new(n.outputs['Normal'], bsdf.inputs['Normal'])
    return m


def covered(path):
    """Skin vertices hidden by a garment, listed at the end of its .mhclo file as indices and 'a - b' ranges."""
    ids, on = set(), False
    for line in open(path, errors='ignore'):
        b = line.split()
        if b and b[0] == 'delete_verts':
            on = True
            continue
        if not on or not b:
            continue
        if not b[0].isdigit():
            break
        i = 0
        while i < len(b):
            if i + 2 < len(b) and b[i + 1] == '-':
                ids.update(range(int(b[i]), int(b[i + 2]) + 1))
                i += 3
            else:
                ids.add(int(b[i]))
                i += 1
    return ids


def coords(block):
    a = np.empty(len(block) * 3, np.float32)
    block.foreach_get('co', a)
    return a.reshape(-1, 3)


def build(who):
    spec = PEOPLE[who]
    macro = Target.get_default_macro_info_dict()
    macro.update(spec['macro'])
    macro['race'] = dict(asian=0.0, caucasian=1.0, african=0.0)
    body = Human.create_human(macro_detail_dict=macro)
    tdir = os.path.join(os.path.dirname(importlib.import_module(M).__file__), 'data', 'targets')
    for key, value in spec['targets'].items():
        for name in ([key.replace('{lr}', s) for s in 'lr'] if '{lr}' in key else [key]):
            path = os.path.join(tdir, name + '.target.gz')
            if not os.path.exists(path):
                raise SystemExit('No such face target: ' + name)
            Target.load_target(body, path, weight=value)
    Target.bake_targets(body)

    # Fit clothes and hair to the body, and hide the skin they cover.
    parts, hidden = [], set()
    entries = [('eye', 'eyes/high-poly', {}), ('teeth', 'teeth/teeth_base', {})] + spec['parts']
    for kind, name, colour in entries:
        folder = find(name if '/' in name else 'clothes/' + name)
        path = sorted(glob.glob(folder + '/*.mhclo'))[0]
        o = Human.add_mhclo_asset(path, body, asset_type='Clothes', subdiv_levels=0, material_type='NONE',
            set_up_rigging=False)
        clo = Mhclo()
        clo.load(path)
        mat = mhmat(os.path.join(os.path.dirname(folder), 'materials',
            spec['eyes'] + '.mhmat')) if kind == 'eye' else (mhmat(clo.material) if clo.material else {})
        o.data.materials.clear()
        o.data.materials.append(material(f'{who}_{kind}_{os.path.basename(folder)}'[:55], mat,
            512 if kind in ('eye', 'brow', 'lash', 'teeth', 'glasses') else 1024,
                                         alpha=False if kind in ('teeth', 'cloth') else None, **colour))
        o.parent = None
        if kind == 'teeth':
            o.modifiers.clear()
            o.modifiers.new('Light', 'DECIMATE').ratio = .22
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier='Light')
        if kind == 'cloth':
            hidden |= covered(path)
            o.modifiers.clear()
            o.modifiers.new('Smooth', 'SUBSURF').levels = 1
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier='Smooth')
            for v, n in [(v, v.normal.copy()) for v in o.data.vertices]:
                v.co += n * .0035  # clear of the skin
        parts.append((kind, o))

    rig = Human.add_builtin_rig(body, 'game_engine')

    # Keep expressions as shape keys.
    for name in FACE_MORPHS:
        Target.load_target(body, find(f'faceunits/{name}.target'), weight=0, name=name)
    me = body.data
    base = coords(me.shape_keys.key_blocks[0].data)
    morphs = {k: coords(me.shape_keys.key_blocks[k].data) - base for k in FACE_MORPHS}

    # Copy bone weights and expressions to each part from the nearest skin.
    group_names = [g.name for g in body.vertex_groups]
    bones = {b.name for b in rig.data.bones}
    in_body = np.zeros(len(me.vertices), bool)
    gi = body.vertex_groups['body'].index
    weights = [dict() for _ in me.vertices]
    for v in me.vertices:
        for g in v.groups:
            n = group_names[g.group]
            if g.group == gi and g.weight > .5:
                in_body[v.index] = True
            if n in bones and g.weight > .001:
                weights[v.index][n] = g.weight
    from mathutils.kdtree import KDTree
    skin_ids = np.flatnonzero(in_body)
    kd = KDTree(len(skin_ids))
    for i in skin_ids:
        kd.insert(base[i], int(i))
    kd.balance()
    head_only = {'eye', 'teeth', 'brow', 'lash', 'hair', 'glasses'}
    for kind, o in parts:
        o.vertex_groups.clear()
        o.modifiers.clear()
        groups = {}
        shapes = {k: np.zeros((len(o.data.vertices), 3), np.float32) for k in FACE_MORPHS} if kind in ('brow',
            'lash') else {}
        for v in o.data.vertices:
            near = kd.find_n(v.co, 4 if kind not in ('brow', 'lash') else 3)
            inv = [1 / (d + 1e-4) for _, _, d in near]
            total = sum(inv)
            mix = {}
            if kind in head_only and not (kind == 'hair' and v.co.z < base[skin_ids][:, 2].max() - .27):
                mix = {'head': 1.0}
            else:
                for (_, i, _), w in zip(near, inv):
                    for b, bw in weights[i].items():
                        mix[b] = mix.get(b, 0) + bw * w / total
            for b, w in mix.items():
                groups.setdefault(b, o.vertex_groups.new(name=b) if b not in groups else groups[b]).add([v.index], w, 'REPLACE')
            for k, arr in shapes.items():
                arr[v.index] = sum(morphs[k][i] * (w / total) for (_, i, _), w in zip(near, inv))
        if shapes:
            o.shape_key_add(name='Basis')
            own = coords(o.data.vertices)
            for k, arr in shapes.items():
                if np.abs(arr).max() > 1e-4:
                    o.shape_key_add(name=k).data.foreach_set('co', (own + arr).ravel())

    # Body zone of each skin vertex, used by the game rules.
    eyes = coords(next(o for k, o in parts if k == 'eye').data.vertices)
    eye_c = [eyes[eyes[:, 0] > 0].mean(0), eyes[eyes[:, 0] < 0].mean(0)]
    moved = lambda pat: np.max([np.abs(load(p)).max(1) for p in glob.glob(os.path.join(tdir, pat))], 0) > .002
    def load(p):
        import gzip
        d = np.zeros((len(me.vertices), 3), np.float32)
        for line in gzip.open(p, 'rt'):
            b = line.split()
            if len(b) == 4 and b[0].isdigit() and int(b[0]) < len(d):
                d[int(b[0])] = [float(x) * .1 for x in b[1:]]
        return d
    nose, ear = moved('nose/nose-scale-horiz-incr*'), moved('ears/?-ear-scale-incr*')
    zone = np.zeros(len(me.vertices), np.float32)
    for i in range(len(me.vertices)):
        if not weights[i]:
            continue
        b = max(weights[i], key=weights[i].get)
        z = ('head' in b and 'face') or ('neck' in b and 'neck') or (any(x in b for x in ('hand', 'thumb',
            'index', 'middle', 'ring', 'pinky')) and 'hand') \
            or ('arm' in b and 'arm') or (any(x in b for x in ('thigh',
                'calf')) and 'leg') or (any(x in b for x in ('foot', 'ball')) and 'foot') or 'body'
        if z == 'face':
            if min(np.linalg.norm(base[i] - c) for c in eye_c) < .0235:
                z = 'eyelid'
            elif ear[i]:
                z = 'ear'
            elif nose[i]:
                z = 'nose'
        zone[i] = ZONES.index(z)
    me.attributes.new('_ZONE', 'FLOAT', 'POINT').data.foreach_set('value', zone)

    # Remove hidden skin.
    for mod in list(body.modifiers):
        if mod.type != 'ARMATURE':
            body.modifiers.remove(mod)
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    # Leave a margin of skin under hems, to avoid gaps at necks and cuffs.
    for _ in range(3):
        hidden -= {v.index for v in bm.verts if v.index in hidden and any(e.other_vert(v).index not in hidden and in_body[e.other_vert(v).index] for e in v.link_edges)}
    drop = [v for v in bm.verts if not in_body[v.index] or v.index in hidden]
    bmesh.ops.delete(bm, geom=drop, context='VERTS')
    bm.to_mesh(me)
    bm.free()
    for g in list(body.vertex_groups):
        if g.name not in bones:
            body.vertex_groups.remove(g)
    me.materials.clear()
    me.materials.append(material(f'{who}_skin', mhmat(glob.glob(find(spec['skin'].split('/',
        1)[1]) + '/*.mhmat')[0]), 2048, alpha=False))
    for p in me.polygons:
        p.material_index = 0
        p.use_smooth = True
    body.name = 'skin'

    # One mesh per kind keeps draw calls low.
    for kind, o in parts:
        o.parent = rig
        o.modifiers.new('Armature', 'ARMATURE').object = rig
        for p in o.data.polygons:
            p.use_smooth = True
        o.name = kind
    pose(rig, spec)
    if spec['jaw']:
        me.shape_keys.key_blocks['jawOpen'].value = spec['jaw']
    rig.name = who
    bpy.context.view_layer.update()
    tris = {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in [body] + [o for _, o in parts]}
    print(who, sum(tris.values()), 'triangles')
    path = os.path.join(OUT, who + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_attributes=True,
        export_animations=False, export_rest_position_armature=False,
                              export_morph_normal=True, export_tangents=False, export_image_format='AUTO',
                                  export_yup=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, who + '.blend'))


def turn(pb, q):
    h = pb.head.copy()
    pb.matrix = Matrix.Translation(h) @ q.to_matrix().to_4x4() @ Matrix.Translation(-h) @ pb.matrix
    bpy.context.view_layer.update()


def pose(rig, spec):
    P = rig.pose.bones
    bpy.context.view_layer.update()
    X = Vector((1, 0, 0))
    # Facing -Y. A positive lean tips forward.
    for b in ('pelvis', 'spine_01', 'spine_02', 'spine_03'):
        turn(P[b], Quaternion(X, math.radians(spec['lean'] * (.4 if b == 'pelvis' else .2))))
    nod, tilt, look = spec['head']
    turn(P['neck_01'], Quaternion(X, math.radians(-spec['lean'] * .6 + nod * .4)))
    turn(P['head'], Quaternion(X, math.radians(-spec['lean'] * .25 + nod * .6)) @ Quaternion((0, 1, 0),
        math.radians(tilt)) @ Quaternion((0, 0, 1), math.radians(look)))
    hip_z = P['pelvis'].head.z
    rest = {s: (rig.data.bones['ball' + s].head_local - rig.data.bones['foot' + s].head_local).normalized().z for s in ('_l', '_r')}
    nexts = dict(upperarm='lowerarm', lowerarm='hand', thigh='calf', calf='foot', foot='ball')
    for s, side in (('_l', 1), ('_r', -1)):
        for bone, nxt in nexts.items():
            d = spec['pose'].get(bone + s, spec['pose'][bone])
            want = Vector((d[0] * side, -d[1], d[2])).normalized()
            if bone == 'calf' and spec.get('plant', True) and bone + s not in spec['pose']:
                # Bend the knee until the sole is on the floor.
                length = (P['foot' + s].head - P['calf' + s].head).length
                drop = P['calf' + s].head.z - hip_z + spec['hip'] - ANKLE
                z = max(-.995, -drop / length)
                want = Vector((want.x, -math.sqrt(max(0, 1 - z * z - want.x ** 2)), z)).normalized()
            if bone == 'foot' and bone + s not in spec['pose']:
                want = Vector((want.x, want.y, rest[s])).normalized()
            have = (P[nxt + s].head - P[bone + s].head).normalized()
            turn(P[bone + s], have.rotation_difference(want))
        # Turn the forearm and hand until the palm faces the right way.
        hand = P['hand' + s]
        along = (P['middle_01' + s].head - hand.head).normalized()
        fore = (hand.head - P['lowerarm' + s].head).normalized()
        turn(hand, along.rotation_difference((fore + Vector((0, 0, -.12))).normalized()))
        along = (P['middle_01' + s].head - hand.head).normalized()
        across = (P['pinky_01' + s].head - P['index_01' + s].head).normalized()
        palm = across.cross(along) * side
        palm = (palm - along * palm.dot(along)).normalized()
        p = spec['palm']
        want = Vector((p[0] * side, -p[1], p[2]))
        want = (want - along * want.dot(along)).normalized()
        ang = palm.angle(want) * (1 if palm.cross(want).dot(along) > 0 else -1)
        turn(P['lowerarm' + s], Quaternion(fore, ang * .5))
        turn(hand, Quaternion((P['middle_01' + s].head - hand.head).normalized(), ang * .5))
        for f in ('index', 'middle', 'ring', 'pinky'):
            for j in '123':
                across = (P['pinky_01' + s].head - P['index_01' + s].head).normalized()
                turn(P[f'{f}_0{j}{s}'], Quaternion(across,
                    math.radians(spec['curl'] * (.6 if j == '1' else 1)) * side))
    hip = P['pelvis'].head
    rig.location = Vector((-hip.x, -hip.y, spec['hip'] - hip.z))
    bpy.context.view_layer.update()


build(sys.argv[sys.argv.index('--') + 1])
