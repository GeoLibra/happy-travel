"""Prepare the 2026 Red Bull RB22 (#3) showroom GLB (v3).

Builds on ``prepare_rb22_showroom_v1.py``'s orientation, wheel-pivot hierarchy,
and RearHardRockAeroPanel contract with two targeted upgrades:

1. Real-time WebGL PBR material calibration (eliminating the greasy/oily look
   caused by stacking a 0.015 wet clearcoat over low-roughness metallic paint
   and metallic clearcoated carbon):
   - Gloss royal-cobalt metallic bodywork with balanced automotive clearcoat
     (factor 0.72, roughness 0.09) and refined flake roughness (0.24-0.30).
   - Saturation-preserving HSV grade keeping white sponsor logos pure white
     while preserving vivid chrome yellow and crimson red without AgX/ACES wash.
   - Dry/satin autoclave carbon fiber (metallic 0.05-0.06, roughness 0.40-0.56,
     subtle resin coat 0.08-0.14) so carbon never turns oily or brassy under
     warm room HDRIs.
   - Matte-satin jet-black Pirelli slick rubber (zero clearcoat, roughness
     0.56-0.76) with fiery crimson P ZERO sidewall lettering.

2. Mechanical 2026 Active-Aero / DRS rear-wing flap pivot rig inside
   ``RearHardRockAeroPanel`` so holding the car smoothly opens & closes the
   movable rear wing elements without altering ``RearBodyAssembly`` ownership:
   - ``RearWingDRS_LowerFlapPivot`` -> ``Rear element 2`` (trailing-edge hinge)
   - ``RearWingDRS_UpperFlapPivot`` -> ``Rear element 3`` (trailing-edge hinge)
   - ``RearWingDRS_ActuatorLinkPivot`` -> ``Actuator link`` (forward actuator hinge)
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))

import prepare_rb22_showroom_v1 as v1  # noqa: E402

v1.DEFAULT_SOURCE = Path("/Users/hgis/Downloads/RB22_03_2026/RB22_03.blend")
v1.DEFAULT_OUTPUT = v1.PROJECT_ROOT / "public/models/2026_redbull_rb22_showroom_v3-uncompressed.glb"

# Balanced automotive lacquer coat — glossy & refined in WebGL without oily smears.
PAINT_COAT = (0.72, 0.09)
NAVY_BOOST = np.array([0.28, 0.52, 1.38], dtype=np.float32)
SIDEWALL_TINT = np.array([1.0, 0.54, 0.54], dtype=np.float32)

# Movable rear-wing DRS / Active Aero elements inside RearHardRockAeroPanel.
# Each entry maps mesh name -> (pivot_node_name, hinge_mode).
# - 'trailing_edge': hinge on the rear-most edge (Blender max Y after -90 deg Z)
# - 'leading_edge':  hinge on the front-most joint (Blender min Y after -90 deg Z)
DRS_PIVOT_SPECS = {
    "Rear element 2": ("RearWingDRS_LowerFlapPivot", "trailing_edge"),
    "Rear element 3": ("RearWingDRS_UpperFlapPivot", "trailing_edge"),
    "Actuator link": ("RearWingDRS_ActuatorLinkPivot", "leading_edge"),
}


def rgb_to_hsv(rgb: np.ndarray) -> np.ndarray:
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    maxc = np.max(rgb, axis=-1)
    minc = np.min(rgb, axis=-1)
    delta = maxc - minc
    s = np.where(maxc > 1e-8, delta / np.maximum(maxc, 1e-8), 0.0)
    safe = np.maximum(delta, 1e-8)
    rc = (maxc - r) / safe
    gc = (maxc - g) / safe
    bc = (maxc - b) / safe
    h = np.where(r == maxc, bc - gc, np.where(g == maxc, 2.0 + rc - bc, 4.0 + gc - rc))
    h = np.where(delta > 1e-8, (h / 6.0) % 1.0, 0.0)
    return np.stack([h, s, maxc], axis=-1)


def hsv_to_rgb(hsv: np.ndarray) -> np.ndarray:
    h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    i = np.floor(h * 6.0)
    f = h * 6.0 - i
    p = v * (1.0 - s)
    q = v * (1.0 - s * f)
    t = v * (1.0 - s * (1.0 - f))
    i = i.astype(np.int32) % 6
    r = np.choose(i, [v, q, p, p, t, v])
    g = np.choose(i, [t, v, v, q, p, p])
    b = np.choose(i, [p, p, t, v, v, q])
    return np.stack([r, g, b], axis=-1)


def vivid_grade(lin: np.ndarray, value_for_saturated: float, saturation: float, hue_shift: float) -> np.ndarray:
    """Deepen saturated paint without dimming white/neutral sponsor logos."""
    hsv = rgb_to_hsv(np.clip(lin, 0.0, None))
    sat_t = np.clip((hsv[..., 1] - 0.20) / (0.85 - 0.20), 0.0, 1.0)
    value_scale = 1.0 + (value_for_saturated - 1.0) * sat_t
    hsv[..., 0] = (hsv[..., 0] + hue_shift) % 1.0
    hsv[..., 1] = np.clip(hsv[..., 1] * saturation, 0.0, 1.0)
    hsv[..., 2] = hsv[..., 2] * value_scale
    return np.clip(hsv_to_rgb(hsv), 0.0, 1.0)


def solid_material(name, rgb, metallic, roughness, coat, emission=None):
    mat = bpy.data.materials.get(name)
    if mat is None:
        return None
    nt, bsdf = v1.clear_node_tree(mat)
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    v1.set_bsdf_coat(bsdf, *coat)
    if emission is not None:
        em_rgb, em_strength = emission
        bsdf.inputs["Emission Color"].default_value = (*em_rgb, 1.0)
        bsdf.inputs["Emission Strength"].default_value = em_strength
    return bsdf


def convert_materials_v3(car_objects: list[bpy.types.Object]) -> None:
    used_mats = sorted(
        {
            mat
            for obj in car_objects
            if hasattr(obj.data, "materials")
            for mat in obj.data.materials
            if mat is not None
        },
        key=lambda m: m.name,
    )

    twill_src = bpy.data.images.get("Twill.png")
    if twill_src is None:
        raise RuntimeError("Missing packed Twill.png in RB22 blend file")
    twill_raw = v1.resize_rgba(v1.load_image_rgba(twill_src), 256)
    twill_h = twill_raw[..., 0]
    twill_f = np.clip((twill_h - 0.43) / (0.87 - 0.43), 0.0, 1.0)
    # Deep dry/satin autoclave carbon weave — low metallic so it never reflects yellow/oily
    c1 = np.array([0.003, 0.0035, 0.0045], dtype=np.float32)
    c2 = np.array([0.022, 0.024, 0.028], dtype=np.float32)
    twill_lin = c1[None, None, :] * (1.0 - twill_f[..., None]) + c2[None, None, :] * twill_f[..., None]
    twill_bc = np.ones((*twill_h.shape, 4), dtype=np.float32)
    twill_bc[..., :3] = v1.linear_to_srgb(twill_lin)
    twill_bc_img = v1.make_packed_image("RB22v3_CarbonTwill_BaseColor", twill_bc, "sRGB")

    twill_mr = np.ones((*twill_h.shape, 4), dtype=np.float32)
    twill_mr[..., 1] = np.clip(0.56 + (0.40 - 0.56) * twill_h, 0.38, 0.58)  # crisp satin-matte carbon
    twill_mr[..., 2] = 0.05  # dielectric carbon resin
    twill_mr_img = v1.make_packed_image("RB22v3_CarbonTwill_MR", twill_mr, "Non-Color")
    twill_nrm_img = v1.make_packed_image(
        "RB22v3_CarbonTwill_Normal", v1.height_to_normal_rgba(twill_h, strength=1.25), "Non-Color"
    )

    twill_micro_raw = v1.resize_rgba(twill_raw, 24)
    twill_micro_f = np.clip((twill_micro_raw[..., 0] - 0.43) / (0.87 - 0.43), 0.0, 1.0)
    mc1 = np.array([0.003, 0.0035, 0.0045], dtype=np.float32)
    mc2 = np.array([0.017, 0.019, 0.022], dtype=np.float32)
    twill_tile_lin = mc1[None, None, :] * (1.0 - twill_micro_f[..., None]) + mc2[None, None, :] * twill_micro_f[..., None]

    def find_film_image(mat):
        if not mat.node_tree:
            return None
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image and node.image.name != "Twill.png":
                return node.image
        return None

    metallic_film_names = {
        "Film • bonnet", "Film • flank-1", "Film • flank1", "Film • front-1", "Film • front1",
        "Film • plane", "Film • pod-1", "Film • pod1", "Film • rear-1", "Film • rear1",
        "Film • spine-1", "Film • spine1",
    }
    carbon_film_names = {
        "Film • fence", "Film • fin-1", "Film • fin1", "Film • gate", "Film • halo",
        "Film • inner", "Film • mirror", "Film • sill-1", "Film • sill1",
    }
    direct_image_specs = {
        # name: (image, max_dim, metallic, roughness, coat_weight, coat_roughness)
        "03 / Commemorative white": ("Helmet.png", 1536, 0.06, 0.22, 0.78, 0.07),
        "03 / Crown": ("Crown.png", 768, 0.08, 0.22, 0.78, 0.07),
        "03 / Visor strip": ("Brow.png", 1024, 0.10, 0.24, 0.75, 0.08),
        "Halo | leading face": ("FrontHalo.png", 1024, 0.08, 0.42, 0.14, 0.28),
        "Head restraint | Gate": ("Headrest.png", 1024, 0.08, 0.38, 0.18, 0.24),
    }
    solid_specs = {
        # name: (rgb_linear, metallic, roughness, (coat, coat_roughness), emission)
        "Midnight • metallic": ((0.004, 0.011, 0.122), 0.38, 0.24, PAINT_COAT, None),
        "Sun • chrome yellow": ((0.84, 0.45, 0.0005), 0.02, 0.28, PAINT_COAT, None),
        "Black lacquer": ((0.012, 0.013, 0.016), 0.45, 0.36, (0.15, 0.24), None),
        "Graphite": ((0.058, 0.061, 0.068), 0.72, 0.32, (0.0, 0.20), None),
        "Heat stain": ((0.33, 0.20, 0.105), 0.84, 0.28, (0.0, 0.20), None),
        "Lock ring": ((0.22, 0.24, 0.018), 0.82, 0.28, (0.0, 0.20), None),
        "Machined alloy": ((0.34, 0.36, 0.39), 0.86, 0.26, (0.0, 0.20), None),
        "Rim pinstripe": ((0.004, 0.016, 0.135), 0.70, 0.24, (0.35, 0.12), None),
        "Duct lining": ((0.003, 0.003, 0.004), 0.02, 0.82, (0.0, 0.20), None),
        "03 / Weather seal": ((0.005, 0.005, 0.007), 0.0, 0.64, (0.0, 0.25), None),
        "Slick • tread": ((0.005, 0.005, 0.006), 0.0, 0.66, (0.0, 0.25), None),
        "Safety light": ((0.62, 0.008, 0.004), 0.15, 0.22, (0.35, 0.12), ((1.0, 0.035, 0.008), 2.8)),
        "03 / Iridium shield": ((0.016, 0.068, 0.54), 0.88, 0.11, (0.85, 0.05), None),
    }

    for mat in used_mats:
        name = mat.name

        if name in metallic_film_names:
            src_img = find_film_image(mat)
            if src_img is None:
                raise RuntimeError(f"Missing film texture on {name}")
            rgba = v1.resize_rgba(v1.load_image_rgba(src_img), 1536)
            lin = v1.srgb_to_linear(rgba[..., :3])
            navy_mask = np.clip((0.155 - lin[..., 0]) / (0.155 - 0.013), 0.0, 1.0)
            boosted = lin * (1.0 - navy_mask[..., None]) + (lin * NAVY_BOOST[None, None, :]) * navy_mask[..., None]
            graded = vivid_grade(boosted, value_for_saturated=0.74, saturation=1.24, hue_shift=0.003)
            out_rgba = np.ones_like(rgba)
            out_rgba[..., :3] = v1.linear_to_srgb(graded)
            bc_img = v1.make_packed_image(f"RB22v3_BC_{src_img.name}", out_rgba, "sRGB", file_format="JPEG", jpeg_quality=92)

            # Controlled metallic flake + satin base under crisp automotive clearcoat
            mr = np.ones((rgba.shape[0], rgba.shape[1], 4), dtype=np.float32)
            mr[..., 1] = 0.32 - 0.08 * navy_mask  # 0.24 navy base, 0.32 decals/yellow/red
            mr[..., 2] = navy_mask * 0.38  # restrained metallic flake so blue stays deep & non-oily
            mr_img = v1.make_packed_image(f"RB22v3_MR_{src_img.name}", v1.resize_rgba(mr, 512), "Non-Color")

            nt, bsdf = v1.clear_node_tree(mat)
            bc_node = v1.attach_image_node(nt, bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            v1.attach_mr_texture(nt, bsdf, mr_img)
            coat = (0.58, 0.11) if name == "Film • plane" else PAINT_COAT
            v1.set_bsdf_coat(bsdf, *coat)

        elif name in carbon_film_names:
            src_img = find_film_image(mat)
            if src_img is None:
                raise RuntimeError(f"Missing carbon film texture on {name}")
            rgba = v1.resize_rgba(v1.load_image_rgba(src_img), 1280)
            lin = v1.srgb_to_linear(rgba[..., :3])
            luma = 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]
            decal_mask = np.clip((luma - 0.01) / (0.21 - 0.01), 0.0, 1.0)
            h, w, _ = rgba.shape
            th, tw, _ = twill_tile_lin.shape
            carbon_bg = twill_tile_lin[np.ix_(np.arange(h) % th, np.arange(w) % tw)]
            decals = vivid_grade(lin, value_for_saturated=0.78, saturation=1.20, hue_shift=0.0)
            out_lin = carbon_bg * (1.0 - decal_mask[..., None]) + decals * decal_mask[..., None]
            out_rgba = np.ones_like(rgba)
            out_rgba[..., :3] = v1.linear_to_srgb(np.clip(out_lin, 0.0, 1.0))
            bc_img = v1.make_packed_image(f"RB22v3_CBC_{src_img.name}", out_rgba, "sRGB", file_format="JPEG", jpeg_quality=92)

            nt, bsdf = v1.clear_node_tree(mat)
            bc_node = v1.attach_image_node(nt, bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            bsdf.inputs["Metallic"].default_value = 0.06
            bsdf.inputs["Roughness"].default_value = 0.40
            v1.set_bsdf_coat(bsdf, 0.14, 0.28)

        elif name == "Twill • satin":
            nt, bsdf = v1.clear_node_tree(mat)
            bc_node = v1.attach_image_node(nt, twill_bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            v1.attach_mr_texture(nt, bsdf, twill_mr_img)
            v1.attach_normal_texture(nt, bsdf, twill_nrm_img, strength=0.60)
            v1.set_bsdf_coat(bsdf, 0.08, 0.36)

        elif name == "Soft • C range":
            src_img = bpy.data.images.get("Soft.png")
            if src_img is None:
                raise RuntimeError("Missing Soft.png")
            rgba = v1.resize_rgba(v1.load_image_rgba(src_img), 1024)
            lin = v1.srgb_to_linear(rgba[..., :3])
            out_rgba = np.ones_like(rgba)
            out_rgba[..., :3] = v1.linear_to_srgb(np.clip(lin * SIDEWALL_TINT[None, None, :], 0.0, 1.0))
            bc_img = v1.make_packed_image("RB22v3_TireSidewall_Soft", out_rgba, "sRGB", file_format="JPEG", jpeg_quality=92)

            nt, bsdf = v1.clear_node_tree(mat)
            bc_node = v1.attach_image_node(nt, bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            bsdf.inputs["Metallic"].default_value = 0.0
            bsdf.inputs["Roughness"].default_value = 0.58

        elif name == "Scrubbed slick":
            src_img = bpy.data.images.get("Scrub.png")
            if src_img is None:
                raise RuntimeError("Missing Scrub.png")
            rgba = v1.resize_rgba(v1.load_image_rgba(src_img), 1024)
            r, g, b = rgba[..., 0], rgba[..., 1], rgba[..., 2]
            f = np.clip((r - 0.23) / (0.79 - 0.23), 0.0, 1.0)
            rc1 = np.array([0.003, 0.003, 0.0035], dtype=np.float32)
            rc2 = np.array([0.015, 0.015, 0.016], dtype=np.float32)
            bc_rgba = np.ones_like(rgba)
            bc_rgba[..., :3] = v1.linear_to_srgb(rc1[None, None, :] * (1.0 - f[..., None]) + rc2[None, None, :] * f[..., None])
            bc_img = v1.make_packed_image("RB22v3_TireTread_BaseColor", bc_rgba, "sRGB", file_format="JPEG", jpeg_quality=90)

            rf = np.clip((g - 0.10) / (0.84 - 0.10), 0.0, 1.0)
            mr = np.ones_like(rgba)
            mr[..., 1] = 0.56 + (0.76 - 0.56) * rf  # matte-satin vulcanized tire rubber
            mr[..., 2] = 0.0
            mr_img = v1.make_packed_image("RB22v3_TireTread_MR", v1.resize_rgba(mr, 512), "Non-Color")
            nrm_img = v1.make_packed_image(
                "RB22v3_TireTread_Normal", v1.resize_rgba(v1.height_to_normal_rgba(b, strength=0.85), 512), "Non-Color"
            )

            nt, bsdf = v1.clear_node_tree(mat)
            bc_node = v1.attach_image_node(nt, bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            v1.attach_mr_texture(nt, bsdf, mr_img)
            v1.attach_normal_texture(nt, bsdf, nrm_img, strength=0.45)

        elif name in direct_image_specs:
            img_name, max_dim, metallic, roughness, coat_w, coat_r = direct_image_specs[name]
            src_img = bpy.data.images.get(img_name)
            if src_img is None:
                raise RuntimeError(f"Missing {img_name} for {name}")
            rgba = v1.resize_rgba(v1.load_image_rgba(src_img), max_dim)
            bc_img = v1.make_packed_image(f"RB22v3_Direct_{img_name}", rgba, "sRGB", file_format="JPEG", jpeg_quality=92)
            nt, bsdf = v1.clear_node_tree(mat)
            bc_node = v1.attach_image_node(nt, bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            bsdf.inputs["Metallic"].default_value = metallic
            bsdf.inputs["Roughness"].default_value = roughness
            v1.set_bsdf_coat(bsdf, coat_w, coat_r)

        elif name in solid_specs:
            rgb, metallic, roughness, coat, emission = solid_specs[name]
            bsdf = solid_material(name, rgb, metallic, roughness, coat, emission)
            if name == "03 / Iridium shield" and bsdf is not None:
                if "Thin Film Thickness" in bsdf.inputs:
                    bsdf.inputs["Thin Film Thickness"].default_value = 335.0
                if "Thin Film IOR" in bsdf.inputs:
                    bsdf.inputs["Thin Film IOR"].default_value = 1.39

        else:
            print(f"[WARN] Unhandled material {name}, leaving as-is")

    brake_mat = bpy.data.materials.new("Brake_Disc_Carbon")
    nt, bsdf = v1.clear_node_tree(brake_mat)
    bsdf.inputs["Base Color"].default_value = (0.045, 0.048, 0.054, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.72
    bsdf.inputs["Roughness"].default_value = 0.38
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.22, 0.02, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.0


def install_drs_pivots() -> None:
    """Reparent movable rear-wing DRS flaps under dedicated hinge pivots inside RearHardRockAeroPanel."""
    rear_panel = bpy.data.objects.get("RearHardRockAeroPanel")
    if rear_panel is None:
        raise RuntimeError("Missing RearHardRockAeroPanel for DRS pivot rig")

    bpy.context.view_layer.update()
    for mesh_name, (pivot_name, hinge_mode) in DRS_PIVOT_SPECS.items():
        obj = bpy.data.objects.get(mesh_name)
        if obj is None or obj.type != "MESH":
            raise RuntimeError(f"Missing DRS wing mesh '{mesh_name}'")
        if obj.parent != rear_panel:
            raise RuntimeError(f"Expected '{mesh_name}' to be direct child of RearHardRockAeroPanel")

        mw = obj.matrix_world.copy()
        pts = [mw @ v.co for v in obj.data.vertices]
        if not pts:
            raise RuntimeError(f"Empty geometry on DRS wing mesh '{mesh_name}'")

        # In oriented Blender space: -Y is forward (glTF +Z), +Y is rear (glTF -Z), +Z is up (glTF +Y).
        # Sample vertices near the centerline (|x| < 0.08) to locate the exact physical hinge line!
        mid_pts = [p for p in pts if abs(p.x) < 0.08] or pts
        if hinge_mode == "trailing_edge":
            hinge_ref = max(mid_pts, key=lambda p: p.y)
        else:
            hinge_ref = min(mid_pts, key=lambda p: p.y)

        # Keep pivot centered on car symmetry plane X = 0.0 so local X is the pure spanwise hinge axis.
        hinge_world = Vector((0.0, hinge_ref.y, hinge_ref.z))
        pivot = v1.new_empty(pivot_name, rear_panel, location=hinge_world)
        pivot["semantic_role"] = "rear_wing_drs_pivot"
        bpy.context.view_layer.update()

        v1.bake_object_world_preserve_pivot(obj, pivot)
        print(
            f"DRS pivot '{pivot_name}' installed at Blender {tuple(round(c, 4) for c in hinge_world)} "
            f"(glTF {(round(hinge_world.x, 4), round(hinge_world.z, 4), round(-hinge_world.y, 4))}) for '{mesh_name}'"
        )
    bpy.context.view_layer.update()


orig_validate_contract = v1.validate_contract


def validate_contract_v3(root: bpy.types.Object) -> None:
    install_drs_pivots()
    orig_validate_contract(root)

    # Verify DRS pivots live inside RearHardRockAeroPanel and rotating them moves ONLY their flap
    # without moving the fixed main plane (Rear element 1) or wheels!
    rear_panel = bpy.data.objects["RearHardRockAeroPanel"]
    fixed_plane = bpy.data.objects.get("Rear element 1")
    if fixed_plane is None:
        raise RuntimeError("Missing fixed Rear element 1")

    for mesh_name, (pivot_name, _) in DRS_PIVOT_SPECS.items():
        pivot = bpy.data.objects.get(pivot_name)
        flap = bpy.data.objects.get(mesh_name)
        if pivot is None or flap is None:
            raise RuntimeError(f"Missing DRS node {pivot_name}/{mesh_name}")
        if pivot.parent != rear_panel or flap.parent != pivot:
            raise RuntimeError(f"Invalid DRS hierarchy for {pivot_name}")

        before_fixed = fixed_plane.matrix_world.copy()
        before_flap_pts = [flap.matrix_world @ Vector(c) for c in flap.bound_box]
        before_le_z = min(before_flap_pts, key=lambda p: p.y).z  # min Blender Y = leading edge

        # Negative X rotation opens DRS (lifts leading edge +Z in Blender / +Y in glTF)
        pivot.rotation_mode = "XYZ"
        pivot.rotation_euler.x = -math.radians(26.0)
        bpy.context.view_layer.update()

        after_flap_pts = [flap.matrix_world @ Vector(c) for c in flap.bound_box]
        after_le_z = min(after_flap_pts, key=lambda p: p.y).z
        if v1.matrix_delta(fixed_plane.matrix_world, before_fixed) > 1e-5:
            raise RuntimeError(f"Fixed Rear element 1 moved while actuating {pivot_name}")
        if mesh_name.startswith("Rear element") and after_le_z <= before_le_z + 0.03:
            raise RuntimeError(
                f"DRS rotation -26 deg on {pivot_name} did not lift leading edge "
                f"(before Z={before_le_z:.4f}, after Z={after_le_z:.4f})"
            )

        pivot.rotation_euler.x = 0.0
        bpy.context.view_layer.update()
    print("DRS PIVOT RIG VALIDATED: clean leading-edge lift with zero fixed-wing drift")


v1.convert_materials = convert_materials_v3
v1.validate_contract = validate_contract_v3


if __name__ == "__main__":
    args = v1.parse_args()
    v1.build_showroom_rb22(args.source, args.output)
