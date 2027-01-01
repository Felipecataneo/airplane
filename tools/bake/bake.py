#!/usr/bin/env python3
"""Gera os cenários (imagem de satélite + relevo + água) a partir de dados abertos.

  pip install rasterio numpy pillow pyproj
  python3 tools/bake/bake.py rio alps canyon noronha [--no-rgb]

Fontes: Copernicus Sentinel-2 L2A (TCI, 10 m) e Copernicus DEM GLO-30, ambos no S3 público da AWS.
Saída em public/scenes/<id>/:
  inner.webp / outer.webp   textura RGB
  inner.hgt / outer.hgt     relevo: gzip de uint16 LE (delta por linha), altura = v*scale+offset (ver meta.json)
  water.webp / water-outer.webp   máscara de água
"""
import gzip, json, math, os, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import rasterio
from rasterio.vrt import WarpedVRT
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from pyproj import Transformer
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), "../../public/scenes")
ENV = dict(AWS_NO_SIGN_REQUEST="YES", GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
           CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif", GDAL_HTTP_MAX_RETRY="4", GDAL_HTTP_RETRY_DELAY="1",
           GDAL_HTTP_MERGE_CONSECUTIVE_RANGES="YES", VSI_CACHE="TRUE")

INNER, OUTER = 40960.0, 163840.0
SCENES = {
    "rio": dict(lon=-43.21, lat=-22.90, epsg=32723, tiles=[
        *(f"S2A_{t}_20230627_0_L2A" for t in ("23KPQ", "23KQQ", "23KQP", "23KPP")),
        "S2A_23KPR_20200602_1_L2A", "S2A_23KQR_20200602_1_L2A"]),
    "alps": dict(lon=7.49, lat=46.10, epsg=32632, tiles=[
        "S2A_32TLS_20260724_1_L2A", "S2A_32TLR_20260724_1_L2A", "S2B_32TMS_20260724_0_L2A", "S2B_32TMR_20260724_0_L2A"]),
    "canyon": dict(lon=-112.13, lat=36.08, epsg=32612, tiles=[
        f"S2A_{t}_20191015_1_L2A" for t in ("12SUF", "12SVF", "12SUE", "12SVE")]),
    "noronha": dict(lon=-32.42, lat=-3.85, epsg=32725, inner=20480.0, tex=2048, outer=False, tiles=[
        "S2A_25MER_20240920_0_L2A"]),
}


def tci(name):
    tile, date = name.split("_")[1:3]
    return (f"/vsis3/sentinel-cogs/sentinel-s2-l2a-cogs/{int(tile[:-3])}/{tile[-3]}/{tile[-2:]}/"
            f"{date[:4]}/{int(date[4:6])}/{name}/TCI.tif")


def dem(lat, lon, kind="DEM"):
    ns = f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}_00_{'E' if lon >= 0 else 'W'}{abs(lon):03d}_00"
    base = f"Copernicus_DSM_COG_10_{ns}"
    sub = "" if kind == "DEM" else "AUXFILES/"
    return f"/vsis3/copernicus-dem-30m/{base}_DEM/{sub}{base}_{kind}.tif"


def warp(path, crs, tf, n, resampling, bands):
    with rasterio.Env(**ENV):
        try:
            # sem um nodata explícito, a máscara do VRT vem toda válida e um ladrilho cobre os vizinhos
            nd = 0 if bands == 3 else 255 if "WBM" in path else -9999
            with rasterio.open(path) as src, WarpedVRT(src, crs=crs, transform=tf, width=n, height=n,
                                                       resampling=resampling, src_nodata=nd, nodata=nd) as v:
                a = v.read(1) if bands == 1 else v.read([1, 2, 3])
                return a, (a != nd) if bands == 1 else a.any(0)
        except rasterio.errors.RasterioIOError as e:
            if "does not exist" in str(e) or "404" in str(e):
                return None  # ladrilho só de oceano não existe no GLO-30
            raise


def grid(cx, cy, size, n, vertex):
    """vertex=True: amostras nos nós (0..size inclusive); False: centros de pixel."""
    px = size / (n - 1) if vertex else size / n
    half = size / 2 + (px / 2 if vertex else 0)
    return from_origin(cx - half, cy + half, px, px)


def bake(sid, rgb_too=True):
    s = SCENES[sid]
    crs = f"EPSG:{s['epsg']}"
    cx, cy = Transformer.from_crs(4326, s["epsg"], always_xy=True).transform(s["lon"], s["lat"])
    inv = Transformer.from_crs(s["epsg"], 4326, always_xy=True)
    out = os.path.join(OUT, sid)
    os.makedirs(out, exist_ok=True)
    layers = [("inner", s.get("inner", INNER), s.get("tex", 4096), 1025 if sid == "noronha" else 1365, 2048)]
    if s.get("outer", True):
        layers.append(("outer", OUTER, 2048, 1025, 1024))
    meta = dict(id=sid, epsg=s["epsg"], cx=cx, cy=cy, lon=s["lon"], lat=s["lat"], layers={})
    pool = ThreadPoolExecutor(24)
    jobs = {}
    for name, size, tex, hn, wn in layers:
        h = size / 2
        c = [inv.transform(cx + a * h, cy + b * h) for a in (-1, 0, 1) for b in (-1, 0, 1)]
        cells = [(la, lo) for la in range(math.floor(min(p[1] for p in c)), math.floor(max(p[1] for p in c)) + 1)
                 for lo in range(math.floor(min(p[0] for p in c)), math.floor(max(p[0] for p in c)) + 1)]
        tt, th, tw = grid(cx, cy, size, tex, False), grid(cx, cy, size, hn, True), grid(cx, cy, size, wn, False)
        jobs[name] = (
            [pool.submit(warp, tci(t), crs, tt, tex, Resampling.cubic if name == "inner" else Resampling.average, 3) for t in (s["tiles"] if rgb_too else [])],
            [pool.submit(warp, dem(*q), crs, th, hn, Resampling.bilinear if name == "inner" else Resampling.average, 1) for q in cells],
            [pool.submit(warp, dem(*q, "WBM"), crs, tw, wn, Resampling.nearest, 1) for q in cells])
    for name, size, tex, hn, wn in layers:
        jc, jh, jw = jobs[name]
        rgb, done = np.zeros((3, tex, tex), np.uint8), np.zeros((tex, tex), bool)
        for j in jc:
            a, m = j.result()
            m = m & ~done
            rgb[:, m] = a[:, m]
            done |= m
        H, seen = np.zeros((hn, hn), np.float32), np.zeros((hn, hn), bool)
        for j in jh:
            r = j.result()
            if r is None: continue
            m = r[1] & ~seen
            H[m] = r[0][m]
            seen |= m
        W, seen = np.full((wn, wn), 255, np.uint8), np.zeros((wn, wn), bool)
        for j in jw:
            r = j.result()
            if r is None: continue
            m = r[1] & ~seen
            W[m] = np.where(r[0][m] > 0, 255, 0)
            seen |= m
        suffix = "" if name == "inner" else "-outer"
        if rgb_too: Image.fromarray(rgb.transpose(1, 2, 0)).save(f"{out}/{name}.webp", quality=72 if name == "inner" else 70, method=4)
        Image.fromarray(W).save(f"{out}/water{suffix}.webp", quality=60, method=4)
        step, off = (0.25 if name == "inner" else 1.0), math.floor(float(H.min()))
        q = np.round((H - off) / step).astype(np.uint16)
        d = q.copy()
        d[:, 1:] = q[:, 1:] - q[:, :-1]
        # separa byte baixo/alto: comprime muito melhor
        b = d.astype("<u2").view(np.uint8).reshape(-1, 2)
        with open(f"{out}/{name}.hgt", "wb") as f:
            f.write(gzip.compress(b[:, 0].tobytes() + b[:, 1].tobytes(), 9))
        meta["layers"][name] = dict(size=size, hn=hn, scale=step, offset=off)
        print(sid, name, "cobertura", round(done.mean(), 3), "altura", H.min(), H.max(), "agua", round((W > 0).mean(), 3),
              {f: os.path.getsize(f"{out}/{f}") // 1024 for f in (f"{name}.webp", f"{name}.hgt", f"water{suffix}.webp")}, flush=True)
    json.dump(meta, open(f"{out}/meta.json", "w"), indent=1)


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("-")]
    for sid in args or SCENES:
        bake(sid, rgb_too="--no-rgb" not in sys.argv)
