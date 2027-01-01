#!/usr/bin/env python3
"""Gera os cenários (imagem de satélite + relevo + água) a partir de dados abertos.

  pip install rasterio numpy pillow pyproj scipy
  python3 tools/bake/bake.py rio alps himalaia ... [--no-rgb]   (sem nomes: todos)

Fontes: Copernicus Sentinel-2 L2A (10 m) e Copernicus DEM GLO-30, ambos no S3 público da AWS.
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
from scipy import ndimage as ndi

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
    "himalaia": dict(lon=86.82, lat=27.85, epsg=32645, bands=True, tiles=[
        f"S2A_{t}_20201029_1_L2A" for t in ("45RVL", "45RVM", "45RWL", "45RWM")]),
    # julho = lagoas cheias; "patch" cobre as poucas nuvens com a imagem de agosto
    "lencois": dict(lon=-42.95, lat=-2.60, epsg=32723, bands=True, dunes=True, tiles=[
        "S2B_23MQS_20180724_0_L2A", "S2B_23MQT_20180724_0_L2A", "S2A_23MPS_20260818_0_L2A", "S2A_23MPT_20260818_0_L2A",
        "S2B_23MRS_20210913_1_L2A", "S2B_23MRT_20210913_1_L2A", "S2A_23MQS_20260818_1_L2A", "S2B_23MQS_20260818_0_L2A"],
        patch=["S2B_23MQS_20180823_0_L2A", "S2B_23MQT_20180823_0_L2A"]),
    "lofoten": dict(lon=13.30, lat=68.03, epsg=32633, tiles=[
        f"S2B_{t}_20180728_0_L2A" for t in ("33WVR", "33WVQ", "33WVS", "33WWR", "33WWQ", "33WWS", "32WPA", "32WPV", "32WNA", "32WNB")]),
    "santorini": dict(lon=25.42, lat=36.40, epsg=32635, inner=20480.0, tex=2048, bands=True, tiles=[
        f"S2B_{t}_20210626_1_L2A" for t in ("35SLA", "35SLB", "35SLV", "35SMA", "35SMB", "35SMV", "35SKA", "35SKV")]),
}


def tci(name):
    tile, date = name.split("_")[1:3]
    return (f"/vsis3/sentinel-cogs/sentinel-s2-l2a-cogs/{int(tile[:-3])}/{tile[-3]}/{tile[-2:]}/"
            f"{date[:4]}/{int(date[4:6])}/{name}/TCI.tif")


def ridges(b):
    """Dobra o contraste local só da areia, para as cristas das dunas aparecerem."""
    b = b.astype(np.float32)
    lum = b.mean(0)
    hard = (b.min(0) > 1900).astype(np.float32)
    mean = ndi.gaussian_filter(lum * hard, 9) / (ndi.gaussian_filter(hard, 9) + 1e-3)
    sand = np.minimum(ndi.gaussian_filter(hard, 1.2), ndi.gaussian_filter(np.clip((lum - 1700) / 900, 0, 1), 0.8))
    gain = 1 + 1.3 * (lum - mean) / np.maximum(lum, 1)
    return b * (1 + sand * (0.72 * np.clip(gain, 0.5, 1.5) - 1))


def soft(dn):
    """Refletância -> 8 bits igual ao TCI nos escuros, com ombro suave: neve e areia não estouram."""
    x, k = dn.astype(np.float32) / 3558, 0.35
    return (np.where(x <= k, x, k + (1 - k) * (1 - np.exp(-np.maximum(x - k, 0) / (1 - k)))) * 255).round().astype(np.uint8)


def photo(name, s, crs, tf, n, res):
    bands, dunes = s.get("bands"), s.get("dunes") and res == Resampling.cubic
    if not bands: return warp(tci(name), crs, tf, n, res, 3)
    b = [warp(tci(name).replace("TCI.tif", f"{k}.tif"), crs, tf, n, res, 1, 0) for k in ("B04", "B03", "B02")]
    a = np.stack([q for q, _ in b])
    return soft(ridges(a) if dunes else a), np.all([m for _, m in b], 0)


def ponds(names, crs, tf, n):
    """Lagoas pequenas, que a máscara do GLO-30 não tem: índice de água NDWI (verde x infravermelho)."""
    out = np.zeros((n, n), np.uint8)
    for t in names:
        g, r = (warp(tci(t).replace("TCI.tif", f"{k}.tif"), crs, tf, n, Resampling.average, 1, 0)[0].astype(np.float32) for k in ("B03", "B08"))
        out |= np.where((g + r > 0) & (g - r > 0.02 * (g + r)) & (r < 1900), 255, 0).astype(np.uint8)
    return out


def dem(lat, lon, kind="DEM"):
    ns = f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}_00_{'E' if lon >= 0 else 'W'}{abs(lon):03d}_00"
    base = f"Copernicus_DSM_COG_10_{ns}"
    sub = "" if kind == "DEM" else "AUXFILES/"
    return f"/vsis3/copernicus-dem-30m/{base}_DEM/{sub}{base}_{kind}.tif"


def warp(path, crs, tf, n, resampling, bands, nd=None):
    with rasterio.Env(**ENV):
        try:
            # sem um nodata explícito, a máscara do VRT vem toda válida e um ladrilho cobre os vizinhos
            if nd is None: nd = 0 if bands == 3 else 255 if "WBM" in path else -9999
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
    layers = [("inner", s.get("inner", INNER), s.get("tex", 4096), 1025 if s.get("inner", INNER) < 30000 else 1365, 2048)]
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
            [pool.submit(photo, t, s, crs, tt, tex, Resampling.cubic if name == "inner" else Resampling.average) for t in ((s["tiles"] + s.get("patch", [])) if rgb_too else [])],
            [pool.submit(warp, dem(*q), crs, th, hn, Resampling.bilinear if name == "inner" else Resampling.average, 1) for q in cells],
            [pool.submit(warp, dem(*q, "WBM"), crs, tw, wn, Resampling.nearest, 1) for q in cells])
    for name, size, tex, hn, wn in layers:
        jc, jh, jw = jobs[name]
        rgb, alt, done = np.zeros((3, tex, tex), np.uint8), np.zeros((3, tex, tex), np.uint8), np.zeros((tex, tex), bool)
        for j in jc[len(s["tiles"]):]:  # onde o remendo é bem mais escuro, havia nuvem
            a, m = j.result()
            np.copyto(alt, a, where=m)
        for j in jc[:len(s["tiles"])]:
            a, m = j.result()
            m = m & ~done
            rgb[:, m] = a[:, m]
            done |= m
        if alt.any():
            lum = lambda q: q.min(0).astype(np.float32)
            d = ndi.gaussian_filter(lum(rgb) - lum(alt), 2) * alt.any(0)
            px = size / tex
            w = ndi.gaussian_filter(ndi.binary_dilation(ndi.binary_opening(d > 45, iterations=3), iterations=int(250 / px)).astype(np.float32), 60 / px)
            rgb = (rgb * (1 - w) + alt * w).astype(np.uint8)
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
        if s.get("dunes") and name == "inner": W = np.maximum(W, ponds(s["tiles"][:2], crs, grid(cx, cy, size, wn, False), wn))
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
