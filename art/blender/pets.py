"""Converts the pet models in art/source into game assets. blender -b -P art/blender/pets.py -- dog|cat"""
import bpy, bmesh, sys, os, math
import numpy as np
from mathutils import Vector, Matrix, Quaternion

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(ROOT, 'art', 'source', 'pets')
OUT = os.path.join(ROOT, 'art', 'build', 'pets')
os.makedirs(OUT, exist_ok=True)
ZONES = ['body', 'eyelid', 'ear', 'nose']


def gpu():
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    p = bpy.context.preferences.addons['cycles'].preferences
    p.compute_device_type = 'METAL'
    p.get_devices()
    for d in p.devices:
        d.use = True
    sc.cycles.device = 'GPU'


def export(path):
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_attributes=True,
        export_animations=False, export_rest_position_armature=False, export_yup=True)


def dog():
    bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, 'sleeping_dog_01.glb'))
    o = max((o for o in bpy.data.objects if o.type == 'MESH'), key=lambda o: len(o.data.polygons))
    me = o.data
    me.transform(o.matrix_world)
    o.parent = None
    o.matrix_world = Matrix.Identity(4)
    v = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', v)
    v = v.reshape(-1, 3)
    t = np.array([p.vertices[:] for p in me.polygons])
    c = v[t].mean(1)
    # Fit the ground plane, then keep what stands on it near the centre.
    g = c.copy()
    for _ in range(12):
        X = np.c_[g[:, :2], np.ones(len(g))]
        k = np.linalg.lstsq(X, g[:, 2], rcond=None)[0]
        r = g[:, 2] - X @ k
        g = g[np.abs(r) < max(.01, 1.5 * r.std())]
    height = lambda p: p[:, 2] - np.c_[p[:, :2], np.ones(len(p))] @ k
    h = height(c)
    mid = (v.min(0) + v.max(0)) / 2
    m = (h > .05) & (np.hypot(*(c[:, :2] - mid[:2]).T) < 1.6)
    med = np.median(c[m], 0)
    near = np.hypot(*(c[:, :2] - med[:2]).T) < .8
    keep = near & (h > .014)
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep[f.index]], context='FACES')
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    # Keep the largest connected piece, which is the dog.
    bm.verts.ensure_lookup_table()
    seen, best = set(), []
    for s in bm.verts:
        if s in seen:
            continue
        stack, part = [s], []
        seen.add(s)
        while stack:
            a = stack.pop()
            part.append(a)
            for e in a.link_edges:
                b = e.other_vert(a)
                if b not in seen:
                    seen.add(b)
                    stack.append(b)
        if len(part) > len(best):
            best = part
    best = set(best)
    bmesh.ops.delete(bm, geom=[x for x in bm.verts if x not in best], context='VERTS')
    tilt = Vector((-k[0], -k[1], 1)).normalized().rotation_difference(Vector((0, 0, 1)))
    centre = Vector((float(med[0]), float(med[1]), float(np.r_[med[:2], 1] @ k)))
    bm.transform(tilt.to_matrix().to_4x4() @ Matrix.Translation(-centre))
    bmesh.ops.smooth_vert(bm, verts=[x for x in bm.verts if x.is_boundary], factor=.5, use_axis_x=True,
        use_axis_y=True, use_axis_z=True)
    # Tuck the cut edge under the body.
    for x in bm.verts:
        if x.is_boundary:
            x.co.z = -.012
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    # Unwrap again and rebake the fur texture.
    src = me.uv_layers.active.name
    me.uv_layers.new(name='atlas')
    me.uv_layers['atlas'].active = True
    me.uv_layers['atlas'].active_render = True
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.mesh.customdata_custom_splitnormals_clear()
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=.004)
    bpy.ops.object.mode_set(mode='OBJECT')
    gpu()
    sc = bpy.context.scene
    sc.cycles.samples = 4
    sc.render.bake.margin = 12
    mat = me.materials[0]
    nt = mat.node_tree
    tex = next(n for n in nt.nodes if n.type == 'TEX_IMAGE')
    uvn = nt.nodes.new('ShaderNodeUVMap')
    uvn.uv_map = src
    nt.links.new(uvn.outputs[0], tex.inputs[0])
    out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
    em = nt.nodes.new('ShaderNodeEmission')
    nt.links.new(em.outputs[0], out.inputs[0])
    N = 2048
    def bake(name, link):
        img = bpy.data.images.new(name, N, N, float_buffer=True)
        img.colorspace_settings.name = 'Non-Color'
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = img
        nt.nodes.active = n
        nt.links.new(link, em.inputs[0])
        bpy.ops.object.bake(type='EMIT')
        a = np.empty(N * N * 4, np.float32)
        img.pixels.foreach_get(a)
        return a.reshape(-1, 4)[:, :3]
    fur = bake('fur', tex.outputs['Color'])
    geo = nt.nodes.new('ShaderNodeNewGeometry')
    half = nt.nodes.new('ShaderNodeVectorMath')
    half.operation = 'MULTIPLY_ADD'
    half.inputs[1].default_value = (.5,) * 3
    half.inputs[2].default_value = (.5,) * 3
    nt.links.new(geo.outputs['Normal'], half.inputs[0])
    nrm = bake('nrm', half.outputs[0]) * 2 - 1
    # The scan has sunlight from one side. Fit that gradient and divide it out.
    lum = np.log(np.maximum(fur @ np.array([.3, .59, .11]), .004))
    ok = (np.abs((nrm ** 2).sum(1) - 1) < .2) & (fur.sum(1) > .01)
    x, y, z = nrm.T
    basis = np.c_[x, y, z, np.ones(len(x))]
    w = np.linalg.lstsq(basis[ok], lum[ok], rcond=None)[0]
    side = basis[:, :2] @ w[:2]
    fur = fur * np.exp(-.5 * side)[:, None]
    med_l = np.median((fur @ np.array([.3, .59, .11]))[ok])
    fur = np.where((fur.sum(1) > 0)[:, None], .8 * fur * (.17 / med_l) ** .8, 0)
    fur = fur / (1 + np.maximum(fur - .45, 0) * .9)
    img = bpy.data.images.new('dog_fur', N, N)
    px = np.ones((N * N, 4), np.float32)
    f = np.clip(fur, 0, 1)
    px[:, :3] = np.where(f <= .0031308, f * 12.92, 1.055 * np.maximum(f, 1e-6) ** (1 / 2.4) - .055)
    img.pixels.foreach_set(px.ravel())
    img.filepath_raw = os.path.join(OUT, 'dog_fur.png')
    img.file_format = 'PNG'
    img.save()
    me.uv_layers.remove(me.uv_layers[src])
    me.materials.clear()
    m2 = bpy.data.materials.new('dog_fur')
    m2.use_nodes = True
    b = next(n for n in m2.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Roughness'].default_value = .8
    n = m2.node_tree.nodes.new('ShaderNodeTexImage')
    n.image = img
    m2.node_tree.links.new(n.outputs[0], b.inputs['Base Color'])
    me.materials.append(m2)
    for name in [a.name for a in me.color_attributes]:
        me.color_attributes.remove(me.color_attributes[name])
    P = np.array([q.co[:] for q in me.vertices])
    tip = P[P[:, 1].argmax()]
    print('dog', len(me.polygons), 'triangles')
    np.save(os.path.join(OUT, 'dog_points.npy'), P)
    # Bitable zones: the nose tip and both ears.
    zone = np.zeros(len(P), np.float32)
    zone[np.linalg.norm(P - tip, axis=1) < .034] = 3
    for ear in EARS:
        q = (P - np.array(ear[:3])) / np.array(ear[3:])
        zone[(q ** 2).sum(1) < 1] = 2
    me.attributes.new('_ZONE', 'FLOAT', 'POINT').data.foreach_set('value', zone)
    o.name = 'dog'
    export(os.path.join(OUT, 'dog.glb'))


EARS = [(.255, .25, .15, .05, .06, .09), (.04, .27, .15, .045, .06, .08)]


def turn(rig, name, q):
    pb = rig.pose.bones[name]
    h = pb.head.copy()
    pb.matrix = Matrix.Translation(h) @ q.to_matrix().to_4x4() @ Matrix.Translation(-h) @ pb.matrix
    bpy.context.view_layer.update()


def read_glb(path):
    """Reads raw mesh data. The file stores fur, eyes and skeleton in different spaces, so importers misplace them."""
    import json, struct
    d = open(path, 'rb').read()
    n = struct.unpack('<I', d[12:16])[0]
    j = json.loads(d[20:20 + n])
    b = d[28 + n:]
    def acc(i):
        a = j['accessors'][i]
        v = j['bufferViews'][a['bufferView']]
        w = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        t = {5126: 'f4', 5123: 'u2', 5121: 'u1', 5125: 'u4'}[a['componentType']]
        size = np.dtype(t).itemsize * w
        step = v.get('byteStride') or size
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        return np.stack([np.frombuffer(b, t, w, o + k * step) for k in range(a['count'])])
    out = {}
    for m in j['meshes']:
        for q in m['primitives']:
            mat = j['materials'][q['material']]
            out[mat['name']] = dict(v=acc(q['attributes']['POSITION']), uv=acc(q['attributes']['TEXCOORD_0']),
                f=acc(q['indices']).reshape(-1, 3), mat=mat)
    def image(tex, name):
        v = j['bufferViews'][j['images'][j['textures'][tex['index']]['source']]['bufferView']]
        path = os.path.join(OUT, name)
        open(path, 'wb').write(b[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])
        return bpy.data.images.load(path)
    return out, image


# Joints in the cat's own units: forward, up, sideways.
CAT = dict(root=(-.2, .1, 0), hips=(-1.5, 3.3, 0), spine=(-.3, 3.3, 0), chest=(1.05, 3.25, 0),
    neck=(2.2, 3.6, 0), head=(2.85, 3.95, 0),
           tail_1=(-2.15, 3.5, 0), tail_2=(-2.9, 3.2, 0), tail_3=(-3.55, 2.7, 0), tail_4=(-4.0, 2.2, 0),
               tail_5=(-4.35, 1.85, 0), tail_6=(-4.65, 1.6, 0),
           shoulder=(1.75, 2.95, .45), elbow=(1.55, 1.9, .45), wrist=(1.72, .85, .4), paw=(1.9, .25, .38),
           thigh=(-1.55, 2.9, .45), knee=(-1.3, 1.85, .45), hock=(-2.2, 1.05, .42), toe=(-2.1, .25, .42))
CHAIN = [('hips', 'root', 'spine'), ('spine', 'hips', 'chest'), ('chest', 'spine', 'neck'),
    ('neck', 'chest', 'head'), ('head', 'neck', None),
         ('tail_1', 'hips', 'tail_2'), ('tail_2', 'tail_1', 'tail_3'), ('tail_3', 'tail_2', 'tail_4'),
             ('tail_4', 'tail_3', 'tail_5'), ('tail_5', 'tail_4', 'tail_6'), ('tail_6', 'tail_5', None)]
LEGS = [('shoulder', 'chest', 'elbow'), ('elbow', 'shoulder', 'wrist'), ('wrist', 'elbow', 'paw'),
    ('paw', 'wrist', None),
        ('thigh', 'hips', 'knee'), ('knee', 'thigh', 'hock'), ('hock', 'knee', 'toe'), ('toe', 'hock', None)]
UNIT = .25 / 3.3  # 25 cm at the shoulder


def cat():
    raw, image = read_glb(os.path.join(SRC, 'fripouille_cat.glb'))
    fwd, up = np.array([-.925, 0, -.379]), np.array([0, -1, 0])  # directions of the raw fur mesh
    fwd = fwd / np.linalg.norm(fwd)
    left = np.cross(up, fwd)
    fur = raw['SHD_frip']['v'] * .01
    F = np.c_[fur @ fwd, fur @ up, fur @ left]
    ears = F[F[:, 1] > F[:, 1].max() - .3]
    F -= [0, F[:, 1].min(), (ears[:, 2].min() + ears[:, 2].max()) / 2]
    if F[F[:, 1] > F[:, 1].max() - .3][:, 0].mean() < (F[:, 0].min() + F[:, 0].max()) / 2:
        F[:, [0, 2]] *= -1  # ears are at the front
    F[:, 0] += 3.88 - F[:, 0].max()
    eye = raw['SHD_eye']['v']
    ef = np.array([.8745, 0, .485])
    ef /= np.linalg.norm(ef)
    el = np.cross([0, 1, 0], ef)
    ax = eye - (eye.min(0) + eye.max(0)) / 2
    el = np.linalg.svd(ax * [1, 0, 1], full_matrices=False)[2][0]
    el *= np.sign(el @ np.cross([0, 1, 0], ef))
    ef = np.cross(el, [0, 1, 0])
    E = np.c_[ax @ ef, ax[:, 1], ax @ el]
    for k in (1, -1):  # seat each eye in its own socket
        m = np.sign(E[:, 2]) == k
        E[m] -= (E[m].min(0) + E[m].max(0)) / 2
        a = math.radians(-13)
        E[m] = E[m] @ np.array([[math.cos(a), 0, math.sin(a)], [0, 1, 0], [-math.sin(a), 0, math.cos(a)]])
        E[m, 2] += k * EYE_SIDE
    # World is (left, back, up), facing -Y.
    W = lambda a: np.c_[a[:, 2], -a[:, 0], a[:, 1]] * UNIT
    def mesh(name, v, uv, f, imgs, rough):
        me = bpy.data.meshes.new(name)
        me.from_pydata(v.tolist(), [], f.tolist())
        layer = me.uv_layers.new(name='UVMap')
        for l in me.loops:
            layer.data[l.index].uv = (uv[l.vertex_index][0], 1 - uv[l.vertex_index][1])
        o = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(o)
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        for p in me.polygons:
            p.use_smooth = True
        m = bpy.data.materials.new('cat_' + name)
        m.use_nodes = True
        nt = m.node_tree
        b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
        b.inputs['Roughness'].default_value = rough
        for key, img in imgs.items():
            t = nt.nodes.new('ShaderNodeTexImage')
            t.image = img
            if key == 'n':
                img.colorspace_settings.name = 'Non-Color'
                k = nt.nodes.new('ShaderNodeNormalMap')
                nt.links.new(t.outputs[0], k.inputs['Color'])
                nt.links.new(k.outputs[0], b.inputs['Normal'])
            else:
                nt.links.new(t.outputs[0], b.inputs['Base Color'])
        me.materials.append(m)
        return o
    fm, em = raw['SHD_frip']['mat'], raw['SHD_eye']['mat']
    parts = [mesh('fur', W(F), raw['SHD_frip']['uv'], raw['SHD_frip']['f'],
        dict(c=image(fm['pbrMetallicRoughness']['baseColorTexture'], 'cat_fur.png'),
            n=image(fm['normalTexture'], 'cat_fur_n.png')), .75),
             mesh('eye', W(E + EYES), raw['SHD_eye']['uv'], raw['SHD_eye']['f'],
                 dict(c=image(em['pbrMetallicRoughness']['baseColorTexture'], 'cat_eye.png')), .08)]
    arm = bpy.data.armatures.new('cat')
    rig = bpy.data.objects.new('cat', arm)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    pt = lambda n, k=1: Vector((CAT[n][2] * k, -CAT[n][0], CAT[n][1])) * UNIT
    def bone(name, joint, parent, tail, k=1):
        e = arm.edit_bones.new(name)
        e.head = pt(joint, k)
        e.tail = pt(tail, k) if tail else e.head + Vector((0,
            -.045 if joint in ('head', 'paw', 'toe') else .03, 0))
        if parent:
            e.parent = arm.edit_bones[parent]
    bone('root', 'root', None, None)
    arm.edit_bones['root'].use_deform = False
    for n, p, t in CHAIN:
        bone(n, n, p, t)
    for s, k in (('_l', 1), ('_r', -1)):
        for n, p, t in LEGS:
            bone(n + s, n, p if p in ('chest', 'hips') else p + s, t, k)
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='DESELECT')
    parts[0].select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    print('cat', len(parts[0].data.polygons), 'fur polygons')
    # Build new whiskers, since those in the file are misplaced.
    import random
    random.seed(4)
    V, FF = [], []
    for k in (1, -1):
        for i in range(9):
            a = Vector((k * .2, -3.74, 3.52 - .035 * (i % 3)))
            d = Vector((k * (.9 + random.random() * .2), .25 + .12 * (i // 3),
                .28 - .2 * (i % 3) + random.random() * .1))
            base = len(V)
            for j in range(6):
                t = j / 5
                p = (a + d * t * (.95 + .2 * (i % 2)) + Vector((0, 0, -.22 * t * t))) * UNIT
                r = .0006 * (1 - t * .85)
                for q in range(3):
                    V.append(p + Vector((0, math.cos(q * 2.094), math.sin(q * 2.094))) * r)
            for j in range(5):
                for q in range(3):
                    FF.append((base + j * 3 + q, base + j * 3 + (q + 1) % 3, base + j * 3 + 3 + (q + 1) % 3,
                        base + j * 3 + 3 + q))
    me = bpy.data.meshes.new('whiskers')
    me.from_pydata(V, [], FF)
    wh = bpy.data.objects.new('whiskers', me)
    bpy.context.scene.collection.objects.link(wh)
    m = bpy.data.materials.new('cat_whiskers')
    me.materials.append(m)
    parts.append(wh)
    for o in parts[1:]:
        o.vertex_groups.new(name='head').add(range(len(o.data.vertices)), 1, 'REPLACE')
        o.parent = rig
        o.modifiers.new('Armature', 'ARMATURE').object = rig
    pose_cat(rig, parts)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'cat.blend'))
    export(os.path.join(OUT, 'cat.glb'))


EYES, EYE_SIDE = (3.45, 4.0, 0), .285


def pose_cat(rig, meshes):
    P = rig.pose.bones
    X = Vector((1, 0, 0))
    bpy.context.view_layer.update()
    # Sitting upright and alert: hips down, chest up, front legs straight.
    def aim(b, nxt, d):
        turn(rig, b, (P[nxt].head - P[b].head).normalized().rotation_difference(Vector(d).normalized()))
    def sit(pitch):
        for b in P:
            b.matrix_basis = Matrix.Identity(4)
        bpy.context.view_layer.update()
        turn(rig, 'root', Quaternion(X, math.radians(-pitch)))
        aim('chest', 'neck', (0, -.75, .8))
        aim('neck', 'head', (0, -.62, .75))
        turn(rig, 'head', Quaternion(X, math.radians(28)))
        for s, k in (('_l', 1), ('_r', -1)):
            aim('shoulder' + s, 'elbow' + s, (.05 * k, .22, -1))
            aim('elbow' + s, 'wrist' + s, (0, -.10, -1))
            aim('wrist' + s, 'paw' + s, (0, -.16, -1))
            aim('thigh' + s, 'knee' + s, (.38 * k, -.95, -.35))
            aim('knee' + s, 'hock' + s, (.05 * k, .92, -.55))
            aim('hock' + s, 'toe' + s, (0, -1, -.16))
        return P['paw_l'].head.z - P['toe_l'].head.z
    lo, hi = 5, 60  # find the lean that puts all four feet on the ground
    for _ in range(9):
        m = (lo + hi) / 2
        if sit(m) > 0:
            hi = m
        else:
            lo = m
    aim('tail_1', 'tail_2', (.2, .75, -.75))
    for i, d in zip(range(2, 6), ((.6, .8, -.25), (1, .3, 0), (1, -.45, 0), (.7, -.9, .02))):
        aim(f'tail_{i}', f'tail_{i + 1}', d)
    dg = bpy.context.evaluated_depsgraph_get()
    low = 9
    for o in meshes:
        if o.name != 'fur':
            continue
        m = o.evaluated_get(dg).to_mesh()
        low = min(v.co.z for v in m.vertices)
    rig.location.z = -low
    bpy.context.view_layer.update()


bpy.ops.wm.read_factory_settings(use_empty=True)
{'dog': dog, 'cat': cat}[sys.argv[-1]]()
