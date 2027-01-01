#!/usr/bin/env python3
"""Prédios reais (Overture Maps / OpenStreetMap, ODbL) -> caixas orientadas compactas.

  pip install pyarrow shapely scipy   (além das dependências do bake.py)
  python3 tools/bake/buildings.py rio      # rodar DEPOIS do bake.py

Também remove do relevo da área urbana a "casca" de prédios embutida no DSM do Copernicus.
Saída: public/scenes/<id>/buildings.bin = gzip de N registros
  uint16 x, uint16 y (fração do lado do cenário interno), uint8 largura, uint8 comprimento (m),
  uint8 ângulo (0..255 = 0..180°), uint8 altura (m)
"""
import gzip, json, os, sys, tempfile
from concurrent.futures import ThreadPoolExecutor, ProcessPoolExecutor
import numpy as np, pyarrow as pa, pyarrow.fs as pafs, pyarrow.parquet as pq, pyarrow.compute as pc, shapely
from pyproj import Transformer
from scipy import ndimage as ndi
from bake import OUT, dem, grid, warp, Resampling

RELEASE = "2026-12-16.0"
BBOX = {"rio": (-43.41, -23.03, -43.10, -22.78)}
MAX_N = 330_000


def fetch(sid):
    cache = os.path.join(tempfile.gettempdir(), f"overture-{sid}-{RELEASE}.parquet")
    if os.path.exists(cache):
        return pq.read_table(cache)
    W, S, E, N = BBOX[sid]
    fs = pafs.S3FileSystem(anonymous=True, region="us-west-2")
    files = [f.path for f in fs.get_file_info(pafs.FileSelector(
        f"overturemaps-us-west-2/release/{RELEASE}/theme=buildings/type=building/"))]

    def groups(p):
        m = pq.ParquetFile(fs.open_input_file(p)).metadata
        ix = {m.schema.column(i).path: i for i in range(len(m.schema))}
        st = lambda g, k: m.row_group(g).column(ix["bbox." + k]).statistics
        return [(p, g) for g in range(m.num_row_groups)
                if st(g, "xmin").min <= E and st(g, "xmax").max >= W and st(g, "ymin").min <= N and st(g, "ymax").max >= S]
    with ThreadPoolExecutor(64) as ex:
        hits = [h for r in ex.map(groups, files) for h in r]
    with ThreadPoolExecutor(12) as ex:
        t = pa.concat_tables(ex.map(lambda h: pq.ParquetFile(fs.open_input_file(h[0]), pre_buffer=True).read_row_group(
            h[1], columns=["geometry", "height", "num_floors", "bbox"]), hits))
    b = t["bbox"].combine_chunks()
    x, y = b.field("xmin"), b.field("ymin")
    t = t.filter(pc.and_(pc.and_(pc.less(x, E), pc.greater(x, W)), pc.and_(pc.less(y, N), pc.greater(y, S))))
    pq.write_table(t, cache)
    return t


def boxes(a):
    wkb, epsg = a
    g = shapely.from_wkb(wkb)
    tr = Transformer.from_crs(4326, epsg, always_xy=True)
    g = shapely.transform(g, lambda c: np.column_stack(tr.transform(c[:, 0], c[:, 1])))
    area = shapely.area(g)
    keep = area > 45
    r = shapely.oriented_envelope(g[keep])
    c = np.full((len(r), 4, 2), np.nan)
    ok = shapely.get_type_id(r) == 3
    c[ok] = shapely.get_coordinates(shapely.get_exterior_ring(r[ok])).reshape(-1, 5, 2)[:, :4]
    return keep, area[keep], c


def main(sid):
    d = os.path.join(OUT, sid)
    meta = json.load(open(f"{d}/meta.json"))
    L = meta["layers"]["inner"]
    size, hn = L["size"], L["hn"]
    t = fetch(sid)
    wkb = np.array(t["geometry"].to_pylist(), dtype=object)
    with ProcessPoolExecutor(4) as ex:
        res = list(ex.map(boxes, [(w, meta["epsg"]) for w in np.array_split(wkb, 16)]))
    keep = np.concatenate([r[0] for r in res]); area = np.concatenate([r[1] for r in res]); c = np.concatenate([r[2] for r in res])
    col = lambda k: np.nan_to_num(t[k].to_numpy(zero_copy_only=False).astype(float))[keep]
    hg, fl = col("height"), col("num_floors")
    e1, e2 = c[:, 1] - c[:, 0], c[:, 2] - c[:, 1]
    w, l = np.hypot(*e1.T), np.hypot(*e2.T)
    fill = np.sqrt(np.clip(area / (w * l), 0.3, 1))  # plantas em L/U: encolhe a caixa p/ manter a área
    w, l, ang = w * fill, l * fill, np.arctan2(e1[:, 1], e1[:, 0]) % np.pi
    ctr = c.mean(1)
    u = (ctr[:, 0] - meta["cx"]) / size + 0.5
    v = 0.5 - (ctr[:, 1] - meta["cy"]) / size
    ok = np.isfinite(u) & (u > 0) & (u < 1) & (v > 0) & (v < 1) & (w < 250) & (l < 250)
    print("prédios", len(wkb), "após filtro", ok.sum())

    # relevo: DSM original, chão por abertura morfológica (preserva encostas, remove prédios)
    tf, lat, lon = grid(meta["cx"], meta["cy"], size, hn, True), meta["lat"], meta["lon"]
    H = np.zeros((hn, hn), np.float32)
    for la in (int(np.floor(lat - .2)), int(np.floor(lat + .2))):
        for lo in (int(np.floor(lon - .21)), int(np.floor(lon + .21))):
            r = warp(dem(la, lo), f"EPSG:{meta['epsg']}", tf, hn, Resampling.bilinear, 1)
            if r is not None: H = np.where(r[1], r[0], H)
    ground = np.minimum(ndi.gaussian_filter(ndi.grey_opening(H, size=(9, 9)), 1.2), H)
    iu, iv = (u * (hn - 1)).round(), (v * (hn - 1)).round()
    cov = np.zeros((hn, hn), np.float32)
    np.add.at(cov, (iv[ok].astype(int), iu[ok].astype(int)), area[ok])
    built = np.clip(ndi.gaussian_filter(cov, 1.5) / 90, 0, 1)
    H2 = H + (ground - H) * built
    q = np.round((H2 - L["offset"]).clip(0) / L["scale"]).astype(np.uint16)
    dd = q.copy(); dd[:, 1:] = q[:, 1:] - q[:, :-1]
    b = dd.astype("<u2").view(np.uint8).reshape(-1, 2)
    open(f"{d}/inner.hgt", "wb").write(gzip.compress(b[:, 0].tobytes() + b[:, 1].tobytes(), 9))

    rng = np.random.default_rng(7)
    ex = np.zeros(len(u))
    ex[ok] = ndi.maximum_filter(H - ground, 3)[iv[ok].astype(int), iu[ok].astype(int)]
    est = np.where(area > 110, 3.2 + rng.integers(0, 3, len(u)) * 3.1, 3.2 + rng.integers(0, 2, len(u)) * 3.0)
    tall = (area > 130) & (ex > 7)
    est = np.where(tall, np.clip(ex * rng.uniform(0.9, 1.6, len(u)), 6, 90), est)
    est = np.minimum(est, 9 * np.sqrt(np.minimum(w, l)))
    h = np.where(hg > 2, hg, np.where(fl > 0, fl * 3.1, est)).clip(3, 255)
    print("com altura medida", int(((hg > 2) | (fl > 0)).sum()), "altura mediana", np.median(h[ok]), "p99", np.percentile(h[ok], 99))
    score = area * np.sqrt(h); score[~ok] = -1
    idx = np.argsort(-score)[:min(MAX_N, int(ok.sum()))]
    rec = np.zeros(len(idx), dtype=[("x", "<u2"), ("y", "<u2"), ("w", "u1"), ("l", "u1"), ("a", "u1"), ("h", "u1")])
    rec["x"], rec["y"] = u[idx] * 65535, v[idx] * 65535
    rec["w"], rec["l"], rec["h"] = w[idx].round().clip(3, 255), l[idx].round().clip(3, 255), h[idx]
    rec["a"] = (ang[idx] / np.pi * 256).astype(int) % 256
    # ordem espacial (ladrilhos de 1/32) e, dentro dela, do maior p/ o menor: melhor compressão e LOD
    k = np.lexsort((np.arange(len(idx)), (u[idx] * 32).astype(int), (v[idx] * 32).astype(int)))
    rec = rec[k]
    raw = b"".join(rec[f].tobytes() for f in ("x", "y", "w", "l", "a", "h"))
    open(f"{d}/buildings.bin", "wb").write(gzip.compress(raw, 9))
    meta["buildings"] = len(rec)
    json.dump(meta, open(f"{d}/meta.json", "w"), indent=1)
    print(len(rec), os.path.getsize(f"{d}/buildings.bin") // 1024, "KB; hgt", os.path.getsize(f"{d}/inner.hgt") // 1024, "KB")


if __name__ == "__main__":
    for s in sys.argv[1:] or BBOX: main(s)
