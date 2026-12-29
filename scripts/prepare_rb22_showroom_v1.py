"""Prepare the 2026 Red Bull RB22 (#3 Max Verstappen) blend file for the interactive showroom.

Converts Cycles procedural/composite shader graphs into clean glTF 2.0 PBR
materials (preserving metallic navy flake, clearcoat, carbon-fiber twill weave,
Pirelli red soft sidewalls, scrubbed slick tread, iridium helmet visor, and
emissive FIA rain/ERS lights), consolidates micro-hardware into clean semantic
sub-assemblies, orients the car to match the showroom glTF coordinate system
(+Z forward, +Y up, +X left, grounded at Y=0, wheelbase centered on Z=0), and
establishes the strict runtime node hierarchy:

  F1_Car
    ├── WheelPivot_{FL,FR,RL,RR}
    │     ├── WheelSpin_{FL,FR,RL,RR} -> WHEEL_{FL,FR,RL,RR}
    │     └── WheelStatic_{FL,FR,RL,RR} -> HUB_{FL,FR,RL,RR}
    ├── RearBodyAssembly
    │     └── RearHardRockAeroPanel -> (all 07 / Rear wing meshes)
    └── RB22_Body -> (semantic chassis, aero, floor, cockpit, helmet, suspension)
"""

from __future__ import annotations

import argparse
import math
import sys
from collections import defaultdict
from pathlib import Path

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = Path(
    "/Users/hgis/.gemini/antigravity/brain/429ab7c8-595d-41d9-a7af-3e78e270803c/scratch/RB22_03_2026/RB22_03.blend"
)
DEFAULT_OUTPUT = PROJECT_ROOT / "public/models/2026_redbull_rb22_showroom_v1-uncompressed.glb"

WHEEL_AXLE_MAP = {
    "FL": "Axle   /   Front L",
    "FR": "Axle   /   Front R",
    "RL": "Axle   /   Rear L",
    "RR": "Axle   /   Rear R",
}

# Wheelbase midpoint along original +X (rear axle at 0.0, front axle at 3.400)
WHEELBASE_MID_X = 1.700


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Prepare RB22 showroom GLB from blend file.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    return parser.parse_args(argv)


def srgb_to_linear(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.04045, c / 12.92, np.power((c + 0.055) / 1.055, 2.4))


def linear_to_srgb(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1.0 / 2.4) - 0.055)


def load_image_rgba(img: bpy.types.Image) -> np.ndarray:
    w, h = img.size[0], img.size[1]
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    return buf.reshape((h, w, 4))


def resize_rgba(arr: np.ndarray, max_dim: int) -> np.ndarray:
    h, w, _ = arr.shape
    longest = max(h, w)
    if longest <= max_dim:
        return arr
    scale = max_dim / float(longest)
    new_h = max(16, int(round(h * scale)))
    new_w = max(16, int(round(w * scale)))
    # Bilinear resampling via numpy (fast, anti-aliased when pre-filtered via area box for >1.8x)
    cur = arr
    while cur.shape[0] >= new_h * 2 and cur.shape[1] >= new_w * 2:
        ch = (cur.shape[0] // 2) * 2
        cw = (cur.shape[1] // 2) * 2
        cur = cur[:ch, :cw].reshape(ch // 2, 2, cw // 2, 2, 4).mean(axis=(1, 3))
    sh, sw, _ = cur.shape
    y = np.linspace(0, sh - 1, new_h, dtype=np.float32)
    x = np.linspace(0, sw - 1, new_w, dtype=np.float32)
    y0 = np.floor(y).astype(np.int32)
    x0 = np.floor(x).astype(np.int32)
    y1 = np.minimum(y0 + 1, sh - 1)
    x1 = np.minimum(x0 + 1, sw - 1)
    wy = (y - y0)[:, None, None]
    wx = (x - x0)[None, :, None]
    top = cur[y0][:, x0] * (1.0 - wx) + cur[y0][:, x1] * wx
    bot = cur[y1][:, x0] * (1.0 - wx) + cur[y1][:, x1] * wx
    return (top * (1.0 - wy) + bot * wy).astype(np.float32)


def make_packed_image(
    name: str,
    rgba: np.ndarray,
    colorspace: str = "sRGB",
    file_format: str = "PNG",
    jpeg_quality: int = 92,
) -> bpy.types.Image:
    h, w, _ = rgba.shape
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=False, float_buffer=False)
    img.colorspace_settings.name = colorspace
    flat = np.clip(rgba, 0.0, 1.0).astype(np.float32).ravel()
    img.pixels.foreach_set(flat)
    if file_format == "JPEG":
        import tempfile

        scene = bpy.context.scene
        prev_fmt = scene.render.image_settings.file_format
        prev_qual = scene.render.image_settings.quality
        prev_mode = scene.render.image_settings.color_mode
        scene.render.image_settings.file_format = "JPEG"
        scene.render.image_settings.quality = jpeg_quality
        scene.render.image_settings.color_mode = "RGB"
        with tempfile.TemporaryDirectory() as td:
            jpg_path = Path(td) / f"{name}.jpg"
            img.filepath_raw = str(jpg_path)
            img.file_format = "JPEG"
            img.save(quality=jpeg_quality)
            bpy.data.images.remove(img)
            img = bpy.data.images.load(filepath=str(jpg_path))
            img.name = name
            img.colorspace_settings.name = colorspace
            img.pack()
        scene.render.image_settings.file_format = prev_fmt
        scene.render.image_settings.quality = prev_qual
        scene.render.image_settings.color_mode = prev_mode
    else:
        img.file_format = "PNG"
        img.pack()
    return img


def height_to_normal_rgba(height: np.ndarray, strength: float = 1.0) -> np.ndarray:
    # Wrap-around Sobel gradient for tileable height fields
    dx = (
        np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)
    ) * strength
    dy = (
        np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)
    ) * strength
    nx = -dx
    ny = -dy
    nz = np.ones_like(height)
    length = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-8
    out = np.ones((height.shape[0], height.shape[1], 4), dtype=np.float32)
    out[..., 0] = (nx / length) * 0.5 + 0.5
    out[..., 1] = (ny / length) * 0.5 + 0.5
    out[..., 2] = (nz / length) * 0.5 + 0.5
    return out


def clear_node_tree(mat: bpy.types.Material):
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (400, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (0, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return nt, bsdf


def set_bsdf_coat(bsdf, weight: float, roughness: float) -> None:
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = weight
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = roughness


def attach_image_node(nt, image: bpy.types.Image, x: float, y: float):
    node = nt.nodes.new("ShaderNodeTexImage")
    node.image = image
    node.location = (x, y)
    return node


def attach_mr_texture(nt, bsdf, mr_image: bpy.types.Image) -> None:
    tex = attach_image_node(nt, mr_image, -420, -180)
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    sep.location = (-200, -180)
    nt.links.new(tex.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])


def attach_normal_texture(nt, bsdf, normal_image: bpy.types.Image, strength: float = 0.6) -> None:
    tex = attach_image_node(nt, normal_image, -420, -420)
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.location = (-180, -420)
    nmap.inputs["Strength"].default_value = strength
    nt.links.new(tex.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])


def convert_materials(car_objects: list[bpy.types.Object]) -> None:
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

    # Pre-build carbon twill tileable textures from packed Twill.png
    twill_src = bpy.data.images.get("Twill.png")
    if twill_src is None:
        raise RuntimeError("Missing packed Twill.png in RB22 blend file")
    twill_raw = resize_rgba(load_image_rgba(twill_src), 256)
    twill_h = twill_raw[..., 0]
    twill_f = np.clip((twill_h - 0.43) / (0.87 - 0.43), 0.0, 1.0)
    c1 = np.array([0.004, 0.005, 0.007], dtype=np.float32)
    c2 = np.array([0.048, 0.053, 0.062], dtype=np.float32)
    twill_lin = c1[None, None, :] * (1.0 - twill_f[..., None]) + c2[None, None, :] * twill_f[..., None]
    twill_bc_rgba = np.ones((twill_h.shape[0], twill_h.shape[1], 4), dtype=np.float32)
    twill_bc_rgba[..., :3] = linear_to_srgb(twill_lin)
    twill_bc_img = make_packed_image("RB22_CarbonTwill_BaseColor", twill_bc_rgba, "sRGB")

    twill_mr_rgba = np.ones((twill_h.shape[0], twill_h.shape[1], 4), dtype=np.float32)
    twill_mr_rgba[..., 0] = 1.0
    twill_mr_rgba[..., 1] = np.clip(0.407 + (0.233 - 0.407) * twill_h, 0.20, 0.45)  # G = roughness
    twill_mr_rgba[..., 2] = 0.32  # B = metallic
    twill_mr_img = make_packed_image("RB22_CarbonTwill_MR", twill_mr_rgba, "Non-Color")

    twill_nrm_rgba = height_to_normal_rgba(twill_h, strength=1.15)
    twill_nrm_img = make_packed_image("RB22_CarbonTwill_Normal", twill_nrm_rgba, "Non-Color")

    # Fine micro-scale twill tile (24x24) for carbon-backed decal films so weave
    # reads as realistic fine carbon fiber rather than oversized chevrons.
    twill_micro_raw = resize_rgba(twill_raw, 24)
    twill_micro_f = np.clip((twill_micro_raw[..., 0] - 0.43) / (0.87 - 0.43), 0.0, 1.0)
    mc1 = np.array([0.008, 0.009, 0.011], dtype=np.float32)
    mc2 = np.array([0.024, 0.026, 0.031], dtype=np.float32)
    twill_tile_lin = mc1[None, None, :] * (1.0 - twill_micro_f[..., None]) + mc2[None, None, :] * twill_micro_f[..., None]

    def find_film_image(mat: bpy.types.Material) -> bpy.types.Image | None:
        if not mat.node_tree:
            return None
        for n in mat.node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image and n.image.name != "Twill.png":
                return n.image
        return None

    metallic_film_names = {
        "Film • bonnet",
        "Film • flank-1",
        "Film • flank1",
        "Film • front-1",
        "Film • front1",
        "Film • plane",
        "Film • pod-1",
        "Film • pod1",
        "Film • rear-1",
        "Film • rear1",
        "Film • spine-1",
        "Film • spine1",
    }
    carbon_film_names = {
        "Film • fence",
        "Film • fin-1",
        "Film • fin1",
        "Film • gate",
        "Film • halo",
        "Film • inner",
        "Film • mirror",
        "Film • sill-1",
        "Film • sill1",
    }

    direct_image_specs = {
        "03 / Commemorative white": ("Helmet.png", 1536, 0.09, 0.27, 0.55, 0.08),
        "03 / Crown": ("Crown.png", 768, 0.12, 0.24, 0.55, 0.08),
        "03 / Visor strip": ("Brow.png", 1024, 0.14, 0.29, 0.56, 0.08),
        "Halo | leading face": ("FrontHalo.png", 1024, 0.20, 0.35, 0.17, 0.18),
        "Head restraint | Gate": ("Headrest.png", 1024, 0.18, 0.29, 0.30, 0.15),
    }

    solid_specs = {
        # name: (base_rgb_linear, metallic, roughness, coat_weight, coat_roughness, emission_rgb, emission_strength)
        "Midnight • metallic": ((0.005, 0.012, 0.128), 0.52, 0.26, 0.75, 0.075, None, 0.0),
        "Sun • chrome yellow": ((1.0, 0.385, 0.002), 0.04, 0.24, 0.71, 0.079, None, 0.0),
        "Black lacquer": ((0.014, 0.016, 0.020), 0.84, 0.24, 0.36, 0.16, None, 0.0),
        "Graphite": ((0.072, 0.075, 0.084), 0.84, 0.26, 0.0, 0.18, None, 0.0),
        "Heat stain": ((0.33, 0.20, 0.105), 0.86, 0.24, 0.0, 0.18, None, 0.0),
        "Lock ring": ((0.22, 0.24, 0.018), 0.86, 0.24, 0.0, 0.18, None, 0.0),
        "Machined alloy": ((0.34, 0.36, 0.39), 0.88, 0.23, 0.0, 0.18, None, 0.0),
        "Rim pinstripe": ((0.004, 0.018, 0.14), 0.86, 0.22, 0.30, 0.12, None, 0.0),
        "Duct lining": ((0.004, 0.004, 0.006), 0.04, 0.78, 0.0, 0.18, None, 0.0),
        "03 / Weather seal": ((0.006, 0.006, 0.008), 0.0, 0.57, 0.02, 0.25, None, 0.0),
        "Slick • tread": ((0.010, 0.010, 0.012), 0.02, 0.66, 0.0, 0.18, None, 0.0),
        "Safety light": ((0.62, 0.008, 0.004), 0.18, 0.20, 0.35, 0.10, (1.0, 0.035, 0.008), 2.8),
        "03 / Iridium shield": ((0.016, 0.068, 0.54), 0.88, 0.12, 0.72, 0.08, None, 0.0),
    }

    for mat in used_mats:
        name = mat.name

        if name in metallic_film_names:
            src_img = find_film_image(mat)
            if src_img is None:
                raise RuntimeError(f"Missing film texture on {name}")
            coat_w = 0.45 if name == "Film • plane" else 0.72
            rgba = resize_rgba(load_image_rgba(src_img), 1536)
            lin = srgb_to_linear(rgba[..., :3])
            # Exact RB22 metallic cobalt navy mask from red channel
            navy_mask = np.clip((0.155 - lin[..., 0]) / (0.155 - 0.013), 0.0, 1.0)
            boost = np.array([0.67, 0.84, 1.59], dtype=np.float32)
            out_lin = lin * (1.0 - navy_mask[..., None]) + (lin * boost[None, None, :]) * navy_mask[..., None]
            out_rgba = np.ones_like(rgba)
            out_rgba[..., :3] = linear_to_srgb(np.clip(out_lin, 0.0, 1.0))
            bc_img = make_packed_image(f"RB22_BC_{src_img.name}", out_rgba, "sRGB", file_format="JPEG", jpeg_quality=92)

            # Compact Metallic-Roughness map (512 max dim is plenty for material mask)
            mr_rgba = np.ones((rgba.shape[0], rgba.shape[1], 4), dtype=np.float32)
            mr_rgba[..., 0] = 1.0
            mr_rgba[..., 1] = 0.26 - 0.04 * navy_mask  # glossy navy, satin decals
            mr_rgba[..., 2] = navy_mask * 0.54  # metallic flake only on navy paint
            mr_small = resize_rgba(mr_rgba, 512)
            mr_img = make_packed_image(f"RB22_MR_{src_img.name}", mr_small, "Non-Color")

            nt, bsdf = clear_node_tree(mat)
            bc_node = attach_image_node(nt, bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            attach_mr_texture(nt, bsdf, mr_img)
            set_bsdf_coat(bsdf, coat_w, 0.079)

        elif name in carbon_film_names:
            src_img = find_film_image(mat)
            if src_img is None:
                raise RuntimeError(f"Missing carbon film texture on {name}")
            rgba = resize_rgba(load_image_rgba(src_img), 1280)
            lin = srgb_to_linear(rgba[..., :3])
            # Luminance-based decal mask matching MapRange(0.01..0.21)
            luma = 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]
            decal_mask = np.clip((luma - 0.01) / (0.21 - 0.01), 0.0, 1.0)
            # Tile subtle carbon twill onto non-decal regions
            h, w, _ = rgba.shape
            th, tw, _ = twill_tile_lin.shape
            ty = np.arange(h) % th
            tx = np.arange(w) % tw
            carbon_bg = twill_tile_lin[np.ix_(ty, tx)]
            out_lin = carbon_bg * (1.0 - decal_mask[..., None]) + lin * decal_mask[..., None]
            out_rgba = np.ones_like(rgba)
            out_rgba[..., :3] = linear_to_srgb(np.clip(out_lin, 0.0, 1.0))
            bc_img = make_packed_image(f"RB22_CBC_{src_img.name}", out_rgba, "sRGB", file_format="JPEG", jpeg_quality=92)

            nt, bsdf = clear_node_tree(mat)
            bc_node = attach_image_node(nt, bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            bsdf.inputs["Metallic"].default_value = 0.30
            bsdf.inputs["Roughness"].default_value = 0.32
            set_bsdf_coat(bsdf, 0.27, 0.19)

        elif name == "Twill • satin":
            nt, bsdf = clear_node_tree(mat)
            bc_node = attach_image_node(nt, twill_bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            attach_mr_texture(nt, bsdf, twill_mr_img)
            attach_normal_texture(nt, bsdf, twill_nrm_img, strength=0.45)
            set_bsdf_coat(bsdf, 0.27, 0.19)

        elif name == "Soft • C range":
            src_img = bpy.data.images.get("Soft.png")
            if src_img is None:
                raise RuntimeError("Missing Soft.png")
            rgba = resize_rgba(load_image_rgba(src_img), 1024)
            lin = srgb_to_linear(rgba[..., :3])
            tint = np.array([0.64, 0.87, 0.91], dtype=np.float32)
            out_rgba = np.ones_like(rgba)
            out_rgba[..., :3] = linear_to_srgb(np.clip(lin * tint[None, None, :], 0.0, 1.0))
            bc_img = make_packed_image("RB22_TireSidewall_Soft", out_rgba, "sRGB", file_format="JPEG", jpeg_quality=92)

            nt, bsdf = clear_node_tree(mat)
            bc_node = attach_image_node(nt, bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            bsdf.inputs["Metallic"].default_value = 0.0
            bsdf.inputs["Roughness"].default_value = 0.56

        elif name == "Scrubbed slick":
            src_img = bpy.data.images.get("Scrub.png")
            if src_img is None:
                raise RuntimeError("Missing Scrub.png")
            rgba = resize_rgba(load_image_rgba(src_img), 1024)
            r = rgba[..., 0]
            g = rgba[..., 1]
            b = rgba[..., 2]
            f = np.clip((r - 0.23) / (0.79 - 0.23), 0.0, 1.0)
            rc1 = np.array([0.005, 0.005, 0.006], dtype=np.float32)
            rc2 = np.array([0.028, 0.027, 0.026], dtype=np.float32)
            out_lin = rc1[None, None, :] * (1.0 - f[..., None]) + rc2[None, None, :] * f[..., None]
            bc_rgba = np.ones_like(rgba)
            bc_rgba[..., :3] = linear_to_srgb(out_lin)
            bc_img = make_packed_image("RB22_TireTread_BaseColor", bc_rgba, "sRGB", file_format="JPEG", jpeg_quality=90)

            rf = np.clip((g - 0.10) / (0.84 - 0.10), 0.0, 1.0)
            mr_rgba = np.ones_like(rgba)
            mr_rgba[..., 0] = 1.0
            mr_rgba[..., 1] = 0.34 + (0.78 - 0.34) * rf
            mr_rgba[..., 2] = 0.0
            mr_small = resize_rgba(mr_rgba, 512)
            mr_img = make_packed_image("RB22_TireTread_MR", mr_small, "Non-Color")

            nrm_small = resize_rgba(height_to_normal_rgba(b, strength=0.85), 512)
            nrm_img = make_packed_image("RB22_TireTread_Normal", nrm_small, "Non-Color")

            nt, bsdf = clear_node_tree(mat)
            bc_node = attach_image_node(nt, bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            attach_mr_texture(nt, bsdf, mr_img)
            attach_normal_texture(nt, bsdf, nrm_img, strength=0.42)

        elif name in direct_image_specs:
            img_name, max_dim, metallic, roughness, coat_w, coat_r = direct_image_specs[name]
            src_img = bpy.data.images.get(img_name)
            if src_img is None:
                raise RuntimeError(f"Missing {img_name} for {name}")
            rgba = resize_rgba(load_image_rgba(src_img), max_dim)
            bc_img = make_packed_image(f"RB22_Direct_{img_name}", rgba, "sRGB", file_format="JPEG", jpeg_quality=92)
            nt, bsdf = clear_node_tree(mat)
            bc_node = attach_image_node(nt, bc_img, -420, 180)
            nt.links.new(bc_node.outputs["Color"], bsdf.inputs["Base Color"])
            bsdf.inputs["Metallic"].default_value = metallic
            bsdf.inputs["Roughness"].default_value = roughness
            set_bsdf_coat(bsdf, coat_w, coat_r)

        elif name in solid_specs:
            rgb, metallic, roughness, coat_w, coat_r, em_rgb, em_str = solid_specs[name]
            nt, bsdf = clear_node_tree(mat)
            bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
            bsdf.inputs["Metallic"].default_value = metallic
            bsdf.inputs["Roughness"].default_value = roughness
            set_bsdf_coat(bsdf, coat_w, coat_r)
            if em_rgb is not None and em_str > 0.0:
                bsdf.inputs["Emission Color"].default_value = (*em_rgb, 1.0)
                bsdf.inputs["Emission Strength"].default_value = em_str
            if name == "03 / Iridium shield":
                if "Thin Film Thickness" in bsdf.inputs:
                    bsdf.inputs["Thin Film Thickness"].default_value = 335.0
                if "Thin Film IOR" in bsdf.inputs:
                    bsdf.inputs["Thin Film IOR"].default_value = 1.39

        else:
            print(f"[WARN] Unhandled material {name}, leaving as-is")

    # Create a dedicated carbon-ceramic brake disc material so runtime can glow
    # brake discs during wheel-hold revving without affecting suspension graphite!
    brake_mat = bpy.data.materials.new("Brake_Disc_Carbon")
    nt, bsdf = clear_node_tree(brake_mat)
    bsdf.inputs["Base Color"].default_value = (0.055, 0.058, 0.064, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.78
    bsdf.inputs["Roughness"].default_value = 0.34
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.22, 0.02, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.0


def ensure_twill_box_uvs(obj: bpy.types.Object, scale: float = 8.25) -> None:
    if obj.type != "MESH" or not obj.data.polygons:
        return
    twill_slots = {
        idx
        for idx, mat in enumerate(obj.data.materials)
        if mat is not None and mat.name == "Twill • satin"
    }
    if not twill_slots:
        return
    mesh = obj.data
    uv_layer = mesh.uv_layers[0] if len(mesh.uv_layers) > 0 else mesh.uv_layers.new(name="UVMap")
    world_mat = obj.matrix_world
    verts = mesh.vertices
    for poly in mesh.polygons:
        if poly.material_index not in twill_slots:
            continue
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop_idx in poly.loop_indices:
            v_world = world_mat @ verts[mesh.loops[loop_idx].vertex_index].co
            if az >= ax and az >= ay:
                u, v = v_world.x * scale, v_world.y * scale
            elif ax >= ay and ax >= az:
                u, v = v_world.y * scale, v_world.z * scale
            else:
                u, v = v_world.x * scale, v_world.z * scale
            uv_layer.data[loop_idx].uv = (u, v)


def convert_curves_and_apply_modifiers(car_objects: list[bpy.types.Object]) -> list[bpy.types.Object]:
    # Make all object data single-user before applying modifiers or converting curves
    for obj in car_objects:
        if obj.type in ("MESH", "CURVE") and obj.data is not None and obj.data.users > 1:
            obj.data = obj.data.copy()

    bpy.ops.object.select_all(action="DESELECT")
    curve_objs = [o for o in car_objects if o.type == "CURVE"]
    if curve_objs:
        for o in curve_objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = curve_objs[0]
        bpy.ops.object.convert(target="MESH")

    # Apply modifiers on all car meshes via depsgraph evaluation
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in car_objects:
        if obj.type != "MESH" or not obj.modifiers:
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        new_mesh = bpy.data.meshes.new_from_object(
            eval_obj, preserve_all_data_layers=True, depsgraph=depsgraph
        )
        old_mesh = obj.data
        obj.modifiers.clear()
        obj.data = new_mesh
        if old_mesh.users == 0:
            bpy.data.meshes.remove(old_mesh)

    return [o for o in car_objects if o.name in bpy.data.objects]


def is_live(obj: bpy.types.Object) -> bool:
    try:
        return obj.name in bpy.data.objects
    except ReferenceError:
        return False


def normalize_negative_scale(obj: bpy.types.Object) -> None:
    if obj.type != "MESH" or obj.matrix_world.determinant() >= 0:
        return
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.flip_normals()
    obj.data.update()


def join_objects_into(
    objs: list[bpy.types.Object],
    name: str,
    origin_world: Vector | None = None,
) -> bpy.types.Object:
    valid = [o for o in objs if is_live(o) and o.type == "MESH" and len(o.data.vertices) > 0]
    if not valid:
        raise RuntimeError(f"No mesh objects to join for {name}")

    for o in valid:
        normalize_negative_scale(o)

    # Ensure every object has a UVMap if ANY object in the batch has a UVMap so
    # Blender's join preserves UV channels cleanly across multi-material joins.
    any_uv = any(len(o.data.uv_layers) > 0 for o in valid)
    if any_uv:
        for o in valid:
            if len(o.data.uv_layers) == 0:
                o.data.uv_layers.new(name="UVMap")
            else:
                o.data.uv_layers[0].name = "UVMap"

    bpy.ops.object.select_all(action="DESELECT")
    for o in valid:
        o.select_set(True)
    bpy.context.view_layer.objects.active = valid[0]
    if len(valid) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = f"{name}_Mesh"

    # Detach from parent while preserving world transform, then bake world into
    # vertices relative to origin_world so transform is clean identity at origin_world.
    bpy.context.view_layer.update()
    world_mat = joined.matrix_world.copy()
    joined.parent = None
    joined.matrix_parent_inverse.identity()
    if origin_world is None:
        origin_world = Vector((0.0, 0.0, 0.0))
    bake_mat = Matrix.Translation(-origin_world) @ world_mat
    joined.data.transform(bake_mat)
    if bake_mat.determinant() < 0:
        joined.data.flip_normals()
    joined.data.update()
    joined.matrix_world = Matrix.Translation(origin_world)
    return joined


def new_empty(name: str, parent: bpy.types.Object | None = None, location: Vector | None = None) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
        obj.matrix_parent_inverse.identity()
    if location is not None:
        obj.location = location
    return obj


def bake_object_world_preserve_pivot(obj: bpy.types.Object, parent: bpy.types.Object) -> None:
    """Reparent a mesh under parent with identity transform and world-space vertices."""
    bpy.context.view_layer.update()
    world_mat = obj.matrix_world.copy()
    obj.parent = parent
    obj.matrix_parent_inverse.identity()
    parent_inv = parent.matrix_world.inverted()
    local_bake = parent_inv @ world_mat
    obj.data.transform(local_bake)
    if local_bake.determinant() < 0:
        obj.data.flip_normals()
    obj.data.update()
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)


def world_center(obj: bpy.types.Object) -> Vector:
    pts = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    return sum(pts, Vector((0.0, 0.0, 0.0))) / 8.0


def world_bounds(objs: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    pts: list[Vector] = []
    for o in objs:
        if o.type == "MESH" and len(o.data.vertices) > 0:
            pts.extend(o.matrix_world @ Vector(c) for c in o.bound_box)
    if not pts:
        raise RuntimeError("No mesh vertices found for bounds calculation")
    return (
        Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))),
        Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))),
    )


def matrix_delta(a: Matrix, b: Matrix) -> float:
    return max(abs(a[r][c] - b[r][c]) for r in range(4) for c in range(4))


def build_showroom_rb22(source_blend: Path, output_glb: Path) -> None:
    bpy.ops.wm.open_mainfile(filepath=str(source_blend))

    # Work in the primary scene and ensure all objects under datum are linked to scene collection
    scene = bpy.data.scenes.get("01 | Studio") or bpy.context.scene
    bpy.context.window.scene = scene

    datum = bpy.data.objects.get("RB22   |   rear axle datum")
    if datum is None:
        raise RuntimeError("Could not find 'RB22   |   rear axle datum' in blend file")

    car_set = {datum, *datum.children_recursive}

    # Remove all non-car objects (cameras, lights, floors, cyclorama, other scenes)
    for other_scene in list(bpy.data.scenes):
        if other_scene != scene:
            bpy.data.scenes.remove(other_scene)
    for obj in list(bpy.data.objects):
        if obj not in car_set:
            bpy.data.objects.remove(obj, do_unlink=True)

    # Ensure every car object is linked in scene.collection and visible
    for obj in car_set:
        if obj.name not in scene.collection.objects:
            scene.collection.objects.link(obj)
        obj.hide_viewport = False
        obj.hide_render = False

    # Record each object's original collection prefix BEFORE reparenting
    col_prefix_by_name: dict[str, str] = {}
    for obj in car_set:
        prefix = ""
        for col in obj.users_collection:
            cname = col.name.strip()
            if len(cname) >= 2 and cname[:2].isdigit():
                prefix = cname[:2]
                break
        col_prefix_by_name[obj.name] = prefix

    # 1. Convert all 88 curves to meshes and apply all Bevel modifiers
    car_objs = convert_curves_and_apply_modifiers(list(car_set))
    bpy.context.view_layer.update()

    # 2. Generate seamless box-projected UVs for carbon-twill meshes that lacked UVs
    #    (while still in original meter space so scale 8.25 matches Cycles Object coords!)
    for obj in car_objs:
        ensure_twill_box_uvs(obj, scale=8.25)

    # 3. Convert all 42 Cycles materials into clean glTF PBR + clearcoat + emission
    convert_materials(car_objs)

    # Assign dedicated Brake_Disc_Carbon material to the 4 brake discs
    brake_mat = bpy.data.materials.get("Brake_Disc_Carbon")
    if brake_mat is not None:
        for obj in car_objs:
            if obj.type == "MESH" and obj.name.startswith("Brake disc"):
                obj.data.materials.clear()
                obj.data.materials.append(brake_mat)

    # 4. Orient RB22 so nose points to Blender -Y (glTF +Z), Left is +X (glTF +X),
    #    Up is +Z (glTF +Y), wheelbase midpoint sits at Blender Y=0 (glTF Z=0),
    #    and tires rest at Blender Z=0 (glTF Y=0).
    #    Transformation: rotate -90° around Z, then translate (0, +WHEELBASE_MID_X, 0)
    #    Check: old (3.4, +0.81, 0.3525) -> rot(-90°Z): (+0.81, -3.4, 0.3525)
    #           -> + (0, +1.70, 0) = (+0.81, -1.70, 0.3525) -> glTF (+0.81, 0.3525, +1.70)!
    datum.rotation_mode = "XYZ"
    datum.rotation_euler = Euler((0.0, 0.0, -math.pi * 0.5), "XYZ")
    datum.location = Vector((0.0, WHEELBASE_MID_X, 0.0))
    bpy.context.view_layer.update()

    # Ground adjustment if min Z differs slightly from 0
    car_meshes = [o for o in car_objs if o.type == "MESH"]
    mn, mx = world_bounds(car_meshes)
    if abs(mn.z) > 1e-5:
        datum.location.z -= mn.z
        bpy.context.view_layer.update()
        mn, mx = world_bounds(car_meshes)
    print(f"Oriented RB22 Blender bounds: min={mn}, max={mx}, size={mx - mn}")

    # 5. Build canonical semantic hierarchy root
    root = new_empty("F1_Car")
    root["asset"] = "2026_redbull_rb22"
    root["driver"] = "Max Verstappen #3"
    root["semantic_role"] = "showroom_car_root"

    assigned_names: set[str] = set()

    # 5a. Build the 4 wheel pivots (WheelPivot_*, WheelSpin_*, WheelStatic_*)
    axle_centers: dict[str, Vector] = {}
    for key, axle_name in WHEEL_AXLE_MAP.items():
        axle = bpy.data.objects.get(axle_name)
        if axle is None:
            raise RuntimeError(f"Missing wheel axle empty: {axle_name}")
        axle_world = axle.matrix_world.translation.copy()
        axle_centers[key] = axle_world

        rotating_parts = [c for c in axle.children_recursive if is_live(c) and c.type == "MESH"]
        if not rotating_parts:
            raise RuntimeError(f"No rotating wheel meshes under {axle_name}")
        for part in rotating_parts:
            assigned_names.add(part.name)

        pivot = new_empty(f"WheelPivot_{key}", root, location=axle_world)
        pivot["semantic_role"] = "wheel_pivot"

        spin = new_empty(f"WheelSpin_{key}", pivot, location=Vector((0.0, 0.0, 0.0)))
        spin["semantic_role"] = "rotating_wheel_assembly"

        static = new_empty(f"WheelStatic_{key}", pivot, location=Vector((0.0, 0.0, 0.0)))
        static["semantic_role"] = "stationary_wheel_hardware"

        wheel_mesh = join_objects_into(rotating_parts, f"WHEEL_{key}", origin_world=axle_world)
        wheel_mesh.parent = spin
        wheel_mesh.matrix_parent_inverse.identity()
        wheel_mesh.location = (0.0, 0.0, 0.0)
        wheel_mesh.rotation_euler = (0.0, 0.0, 0.0)
        wheel_mesh.scale = (1.0, 1.0, 1.0)
        assigned_names.add(wheel_mesh.name)

    def live_unassigned_meshes() -> list[bpy.types.Object]:
        return [
            o
            for o in bpy.data.objects
            if o.type == "MESH" and o.name not in assigned_names and o.name in col_prefix_by_name
        ]

    # Assign stationary brake/upright hardware from Collection 08 to nearest WheelStatic_{key}
    static_prefixes = (
        "Brake bell",
        "Brake disc",
        "Brake fin",
        "Cooling scoop",
        "Duct entrance",
        "Upright",
        "Rod end",
    )
    static_by_wheel: dict[str, list[bpy.types.Object]] = defaultdict(list)
    for obj in live_unassigned_meshes():
        if col_prefix_by_name.get(obj.name) == "08" and obj.name.startswith(static_prefixes):
            ctr = world_center(obj)
            nearest_key = min(axle_centers.keys(), key=lambda k: (ctr - axle_centers[k]).length)
            static_by_wheel[nearest_key].append(obj)
            assigned_names.add(obj.name)

    for key in WHEEL_AXLE_MAP:
        static_parent = bpy.data.objects[f"WheelStatic_{key}"]
        parts = static_by_wheel[key]
        if not parts:
            raise RuntimeError(f"No stationary brake/upright parts found for {key}")
        hub_mesh = join_objects_into(parts, f"HUB_{key}", origin_world=axle_centers[key])
        hub_mesh.parent = static_parent
        hub_mesh.matrix_parent_inverse.identity()
        hub_mesh.location = (0.0, 0.0, 0.0)
        hub_mesh.rotation_euler = (0.0, 0.0, 0.0)
        hub_mesh.scale = (1.0, 1.0, 1.0)
        hub_mesh["semantic_role"] = "stationary_hub_and_suspension"
        assigned_names.add(hub_mesh.name)

    # 5b. Build RearBodyAssembly -> RearHardRockAeroPanel (Collection 07: Rear wing)
    rear_body = new_empty("RearBodyAssembly", root)
    rear_body["semantic_role"] = "rear_body_explosion_group"
    rear_panel = new_empty("RearHardRockAeroPanel", rear_body)
    rear_panel["semantic_role"] = "rear_wing_body_panel_assembly"

    rear_wing_objs = [
        o for o in live_unassigned_meshes() if col_prefix_by_name.get(o.name) == "07"
    ]
    if not rear_wing_objs:
        raise RuntimeError("No rear-wing meshes found in collection 07")
    for obj in rear_wing_objs:
        bake_object_world_preserve_pivot(obj, rear_panel)
        assigned_names.add(obj.name)

    # 5c. Consolidate micro-hardware & multi-part subassemblies cleanly under RB22_Body
    body_group = new_empty("RB22_Body", root)
    body_group["semantic_role"] = "chassis_and_aero_body"

    remaining = live_unassigned_meshes()

    def extract_matching(predicate) -> list[bpy.types.Object]:
        matched = [o for o in remaining if is_live(o) and predicate(o)]
        for o in matched:
            remaining.remove(o)
            assigned_names.add(o.name)
        return matched

    def consolidate(objs: list[bpy.types.Object], group_name: str) -> None:
        if not objs:
            return
        mesh_obj = join_objects_into(objs, group_name, origin_world=Vector((0.0, 0.0, 0.0)))
        mesh_obj.parent = body_group
        mesh_obj.matrix_parent_inverse.identity()
        mesh_obj.location = (0.0, 0.0, 0.0)
        assigned_names.add(mesh_obj.name)

    def consolidate_lr(objs: list[bpy.types.Object], base_name: str) -> None:
        left = [o for o in objs if is_live(o) and world_center(o).x >= 0]
        right = [o for o in objs if is_live(o) and world_center(o).x < 0]
        consolidate(left, f"{base_name}_L")
        consolidate(right, f"{base_name}_R")

    # Helmet #3 -> single coherent driver helmet assembly
    consolidate(
        extract_matching(lambda o: col_prefix_by_name.get(o.name) == "11"),
        "Driver_Helmet_MV3",
    )
    # Chassis panel fasteners/gaps (179 tiny objects) -> split L/R so explode stays symmetric!
    consolidate_lr(
        extract_matching(lambda o: col_prefix_by_name.get(o.name) == "10"),
        "Chassis_Fasteners",
    )

    # Radiator matrix fins (56) -> L / R
    consolidate_lr(
        extract_matching(lambda o: o.name.startswith("Radiator matrix")),
        "Sidepod_RadiatorMatrix",
    )

    # Cooling louvres (14) -> L / R
    consolidate_lr(
        extract_matching(lambda o: o.name.startswith("Louvre")),
        "Sidepod_Louvres",
    )

    # Exhaust tailpipe assembly
    consolidate(
        extract_matching(lambda o: o.name.startswith("Tailpipe |")),
        "Exhaust_Tailpipe_Inconel",
    )

    # Rear FIA rain light assembly (15 diodes + housing)
    consolidate(
        extract_matching(lambda o: o.name.startswith(("Rain diode", "Rain lamp"))),
        "Rear_FIA_RainLight",
    )

    # Steering wheel + shift lamps + selectors + display + shaft
    consolidate(
        extract_matching(
            lambda o: col_prefix_by_name.get(o.name) == "04"
            and o.name.startswith(("Wheel", "Display", "Selector", "Shift lamp", "Steering shaft"))
        ),
        "Cockpit_SteeringWheel",
    )

    # Seat + bolsters + harness + fixings
    consolidate(
        extract_matching(
            lambda o: col_prefix_by_name.get(o.name) == "04"
            and o.name.startswith(("Seat", "Harness"))
        ),
        "Cockpit_SeatHarness",
    )

    # T-Cam + lens + forward camera slots
    consolidate(
        extract_matching(
            lambda o: o.name.startswith(("Onboard camera", "T cam", "T-cam", "Forward camera"))
        ),
        "RollHoop_TCam_Assembly",
    )

    # Front wing flap pivots (18 tiny clips) -> L / R
    consolidate_lr(
        extract_matching(lambda o: o.name.startswith("Flap | pivot")),
        "FrontWing_FlapPivots",
    )

    # Outwash fasteners -> L / R
    consolidate_lr(
        extract_matching(lambda o: o.name.startswith("Outwash | fastener")),
        "Floor_OutwashFasteners",
    )

    # Wake board slots -> L / R
    consolidate_lr(
        extract_matching(lambda o: o.name.startswith("Wake board | slot")),
        "Floor_WakeSlots",
    )

    # Keep all remaining semantic aero/body/floor/diffuser/suspension/wing/halo/mirror meshes
    # as individual crisp meshes under RB22_Body!
    for obj in list(remaining):
        if is_live(obj):
            bake_object_world_preserve_pivot(obj, body_group)
            assigned_names.add(obj.name)

    # Remove old datum and Axle empties now that everything is reparented cleanly
    for old_empty in [datum, *(bpy.data.objects.get(n) for n in WHEEL_AXLE_MAP.values())]:
        if old_empty is not None and old_empty.name in bpy.data.objects:
            bpy.data.objects.remove(old_empty, do_unlink=True)

    # Purge unused images/materials/meshes so the exported GLB carries ZERO bloat
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)
    for mat in list(bpy.data.materials):
        if mat.users == 0:
            bpy.data.materials.remove(mat)
    for me in list(bpy.data.meshes):
        if me.users == 0:
            bpy.data.meshes.remove(me)

    bpy.context.view_layer.update()

    # 6. Strict Contract Validation inside Blender before export
    validate_contract(root)

    # 7. Export GLB
    output_glb.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    root.select_set(True)
    for child in root.children_recursive:
        child.select_set(True)
    bpy.context.view_layer.objects.active = root

    bpy.ops.export_scene.gltf(
        filepath=str(output_glb),
        export_format="GLB",
        export_image_format="AUTO",
        export_image_quality=92,
        use_selection=True,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_materials="EXPORT",
        export_normals=True,
        export_texcoords=True,
        export_attributes=True,
    )
    mesh_count = sum(1 for o in root.children_recursive if o.type == "MESH")
    print(f"RB22 showroom v1 export complete: {output_glb} ({mesh_count} meshes)")


def validate_contract(root: bpy.types.Object) -> None:
    rear_body = bpy.data.objects.get("RearBodyAssembly")
    rear_panel = bpy.data.objects.get("RearHardRockAeroPanel")
    if rear_body is None or rear_panel is None or rear_panel.parent != rear_body:
        raise RuntimeError("Invalid RearBodyAssembly -> RearHardRockAeroPanel hierarchy")
    if not any(c.type == "MESH" for c in rear_panel.children_recursive):
        raise RuntimeError("RearHardRockAeroPanel has no mesh geometry")

    for key in ("FL", "FR", "RL", "RR"):
        pivot = bpy.data.objects.get(f"WheelPivot_{key}")
        spin = bpy.data.objects.get(f"WheelSpin_{key}")
        static = bpy.data.objects.get(f"WheelStatic_{key}")
        wheel = bpy.data.objects.get(f"WHEEL_{key}")
        hub = bpy.data.objects.get(f"HUB_{key}")
        if None in (pivot, spin, static, wheel, hub):
            raise RuntimeError(f"Missing semantic wheel node for {key}")
        if spin.parent != pivot or static.parent != pivot or wheel.parent != spin or hub.parent != static:
            raise RuntimeError(f"Invalid wheel parentage for {key}")
        if spin.location.length > 1e-6:
            raise RuntimeError(f"WheelSpin_{key} must have zero local translation")

        # Verify front pivots sit at Blender -Y (glTF +Z) and rear pivots at Blender +Y (glTF -Z)
        if key.startswith("F") and pivot.location.y >= 0:
            raise RuntimeError(f"WheelPivot_{key} must be on Blender -Y (glTF +Z), got {pivot.location}")
        if key.startswith("R") and pivot.location.y <= 0:
            raise RuntimeError(f"WheelPivot_{key} must be on Blender +Y (glTF -Z), got {pivot.location}")

        # Verify rotating WheelSpin_{key} moves ZERO static hubs or rear-wing parts
        protected = [hub, *rear_panel.children_recursive]
        before = {o.name: o.matrix_world.copy() for o in protected}
        spin.rotation_euler.x += 1.2
        bpy.context.view_layer.update()
        for o in protected:
            if matrix_delta(o.matrix_world, before[o.name]) > 1e-5:
                raise RuntimeError(f"{o.name} moved while rotating WheelSpin_{key}")
        spin.rotation_euler.x = 0.0
        bpy.context.view_layer.update()

    # Check final mesh bounds
    all_meshes = [o for o in root.children_recursive if o.type == "MESH"]
    mn, mx = world_bounds(all_meshes)
    if abs(mn.z) > 0.01:
        raise RuntimeError(f"RB22 is not grounded at Z=0: min.z={mn.z}")
    print(
        f"CONTRACT VALIDATED: meshes={len(all_meshes)}, "
        f"glTF size=({mx.x - mn.x:.3f}, {mx.z - mn.z:.3f}, {mx.y - mn.y:.3f})m"
    )


if __name__ == "__main__":
    args = parse_args()
    build_showroom_rb22(args.source, args.output)
