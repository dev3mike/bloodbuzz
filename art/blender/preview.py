"""Renders a GLB: blender -b -P preview.py -- in.glb out.png [az,el,dist,x,y,z,lens]..."""
import bpy, sys, math, os
from mathutils import Vector
a = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=a[0])
sc = bpy.context.scene
w = bpy.data.worlds.new('w')
sc.world = w
w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (.35, .38, .45, 1)
w.node_tree.nodes['Background'].inputs[1].default_value = .6
def light(p, e, s, c):
    l = bpy.data.lights.new('l', 'AREA')
    l.energy = e
    l.size = s
    l.color = c
    o = bpy.data.objects.new('l', l)
    o.location = p
    o.rotation_euler = (Vector((0, 0, .8)) - Vector(p)).to_track_quat('-Z', 'Y').to_euler()
    sc.collection.objects.link(o)
light((1.6, -1.8, 2.2), 70, .5, (1, .82, .62))
light((-2, -1, 1.5), 25, 1, (.6, .7, 1))
light((0, 2, 2), 40, 1, (1, .9, .8))
sc.render.engine = 'CYCLES'
sc.cycles.samples = 40
sc.cycles.use_denoising = True
p = bpy.context.preferences.addons['cycles'].preferences
p.compute_device_type = 'METAL'
p.get_devices()
[setattr(d, 'use', True) for d in p.devices]
sc.cycles.device = 'GPU'
sc.render.resolution_x = sc.render.resolution_y = 700
cam = bpy.data.objects.new('c', bpy.data.cameras.new('c'))
sc.collection.objects.link(cam)
sc.camera = cam
cam.data.clip_start = .005
for i, v in enumerate(a[2:]):
    az, el, d, x, y, z, lens = map(float, v.split(','))
    t = Vector((x, y, z))
    az, el = math.radians(az), math.radians(el)
    cam.location = t + d * Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.rotation_euler = (t - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = lens
    sc.render.filepath = a[1].replace('.png', f'_{i}.png')
    bpy.ops.render.render(write_still=True)
