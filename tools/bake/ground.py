#!/usr/bin/env python3
"""Chão em volta dos aeroportos (Overture Maps / OpenStreetMap, ODbL).

  pip install pyarrow shapely pyproj pillow numpy
  python3 tools/bake/ground.py             # todos os cenários; rodar depois do bake.py

A foto de satélite tem 10 m por pixel e borra perto do chão. Aqui saem, em vetor:
  ground.webp   máscara sem perda, uma janela por aeroporto lado a lado. R = pátio, táxi e pista; G = rua
  ground.json   {"windows": [[x, z, lado em m]...], "taxi": [[x, z, x, z, ...]...]}  (metros, como em scenes.ts)
"""
import json, os, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
import numpy as np, pyarrow as pa, pyarrow.fs as pafs, pyarrow.parquet as pq, shapely
from PIL import Image, ImageDraw
from pyproj import Transformer

OUT = os.path.join(os.path.dirname(__file__), "../../public/scenes")
RELEASE = "2026-12-16.0"
N, SS = 2048, 2  # lado da máscara em pixels; superamostragem
WINDOWS = {
    "rio": [(4800, 1200, 4096), (-3000, -10000, 6144)], "alps": [(-12320, -13512, 4096)], "canyon": [(-1697, 14141, 4096)],
    "noronha": [(-331, 498, 4096)], "himalaia": [(-8953, 18056, 2048)], "lencois": [(16322, 17352, 4096)],
    "lofoten": [(13226, -13348, 4096)], "santorini": [(5312, 180, 4096)],
}
ROAD = dict(motorway=13, trunk=12, primary=10, secondary=9, tertiary=7.5, residential=6.5, living_street=5.5, unclassified=6, service=4.5)
WIDTH = dict(runway=0, taxiway=15, taxilane=12, airstrip=18)
TYPES = {"infra": ("base", "infrastructure", ["geometry", "class", "subtype", "bbox", "source_tags"]),
         "road": ("transportation", "segment", ["geometry", "class", "subtype", "bbox"])}


def frame(sid):
    m = json.load(open(f"{OUT}/{sid}/meta.json"))
    return m["cx"], m["cy"], Transformer.from_crs(4326, m["epsg"], always_xy=True), Transformer.from_crs(m["epsg"], 4326, always_xy=True)


def bounds(sid, w):
    cx, cy, _, inv = frame(sid)
    x, z, size = w
    h = size / 2 + 50
    p = [inv.transform(cx + x + a * h, cy - z + b * h) for a in (-1, 1) for b in (-1, 1)]
    return min(q[0] for q in p), min(q[1] for q in p), max(q[0] for q in p), max(q[1] for q in p)


def fetch(kind):
    """Baixa só os blocos que tocam alguma janela e guarda em cache."""
    cache = os.path.join(tempfile.gettempdir(), f"overture-{kind}-{RELEASE}.parquet")
    if os.path.exists(cache): return pq.read_table(cache)
    theme, typ, cols = TYPES[kind]
    fs = pafs.S3FileSystem(anonymous=True, region="us-west-2")
    files = [f.path for f in fs.get_file_info(pafs.FileSelector(f"overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={typ}/"))]
    boxes = [bounds(s, w) for s, ws in WINDOWS.items() for w in ws]
    touch = lambda a, b, c, d: [i for i, (W, S, E, NN) in enumerate(boxes) if a <= E and c >= W and b <= NN and d >= S]

    def groups(p):
        m = pq.ParquetFile(fs.open_input_file(p)).metadata
        ix = {m.schema.column(i).path: i for i in range(len(m.schema))}
        st = lambda g, k: m.row_group(g).column(ix["bbox." + k]).statistics
        return [(p, g) for g in range(m.num_row_groups) if touch(st(g, "xmin").min, st(g, "ymin").min, st(g, "xmax").max, st(g, "ymax").max)]

    def read(h):
        t = pq.ParquetFile(fs.open_input_file(h[0]), pre_buffer=True).read_row_group(h[1], columns=cols)
        b = t["bbox"].combine_chunks()
        c = [b.field(k).to_numpy(zero_copy_only=False) for k in ("xmin", "ymin", "xmax", "ymax")]
        k = np.zeros(len(t), bool)
        for W, S, E, NN in boxes: k |= (c[0] <= E) & (c[2] >= W) & (c[1] <= NN) & (c[3] >= S)
        return t.filter(pa.array(k))
    with ThreadPoolExecutor(64) as ex: hits = [h for r in ex.map(groups, files) for h in r]
    print(kind, len(files), "arquivos,", len(hits), "blocos", flush=True)
    with ThreadPoolExecutor(8) as ex: t = pa.concat_tables(ex.map(read, hits))
    pq.write_table(t, cache)
    return t


def main(ids):
    infra, road = fetch("infra"), fetch("road")
    for sid in ids:
        cx, cy, tr, _ = frame(sid)
        conv = lambda c: (lambda x, y: np.column_stack([np.asarray(x) - cx, cy - np.asarray(y)]))(*tr.transform(c[:, 0], c[:, 1]))

        def pick(t, W, S, E, NN):
            b = t["bbox"].combine_chunks()
            f = lambda k: b.field(k).to_numpy(zero_copy_only=False)
            k = (f("xmin") <= E) & (f("xmax") >= W) & (f("ymin") <= NN) & (f("ymax") >= S)
            t = t.filter(pa.array(k))
            return list(zip(shapely.transform(shapely.from_wkb(t["geometry"].to_pylist()), conv), t["class"].to_pylist(), t["subtype"].to_pylist(), t["source_tags"].to_pylist() if "source_tags" in t.column_names else [None] * len(t)))

        strips, taxi, info = [], {}, {}
        for wx, wz, size in WINDOWS[sid]:
            n, k = N * SS, N * SS / size
            layers = [Image.new("L", (n, n), 0) for _ in range(2)]
            dr = [ImageDraw.Draw(i) for i in layers]
            px = lambda c: [((x - wx + size / 2) * k, (z - wz + size / 2) * k) for x, z in c[:, :2]]

            def fill(d, g):
                for p in shapely.get_parts(g):
                    if shapely.get_type_id(p) != 3: continue
                    d.polygon(px(shapely.get_coordinates(p.exterior)), fill=255)
                    for r in p.interiors: d.polygon(px(shapely.get_coordinates(r)), fill=0)
            box = bounds(sid, (wx, wz, size))
            for g, c, sub, tags in pick(infra, *box):
                if c not in ("runway", "taxiway", "taxilane", "apron", "helipad", "airstrip", "parking"): continue
                info[c] = info.get(c, 0) + 1
                if shapely.get_dimensions(g) == 2: fill(dr[1 if c == "parking" else 0], g)
                elif shapely.get_dimensions(g) == 1 and c in WIDTH:
                    w = dict(tags or []).get("width", "")
                    w = float(w) if w.replace(".", "", 1).isdigit() else WIDTH[c]
                    if c == "runway": continue  # as pistas são desenhadas por props.ts
                    if c == "taxiway" and sid == "himalaia": w = min(w, 10)
                    fill(dr[0], shapely.buffer(g, w / 2))
                    for p in shapely.get_parts(g):
                        q = shapely.get_coordinates(shapely.simplify(p, 0.3))
                        if shapely.length(p) > 25: taxi[tuple(np.round(q, 1).ravel().tolist())] = 1
            for g, c, sub, _ in pick(road, *box):
                if sub == "road" and c in ROAD:
                    info["rua"] = info.get("rua", 0) + 1
                    fill(dr[1], shapely.buffer(g, ROAD[c] / 2))
            strips.append(np.stack([np.asarray(i.resize((N, N), Image.BOX)) for i in layers] + [np.zeros((N, N), np.uint8)], -1))
        a = np.concatenate(strips, 1) // 17 * 17  # 16 níveis bastam para a borda e comprimem muito melhor
        Image.fromarray(a).save(f"{OUT}/{sid}/ground.webp", lossless=True, quality=100, method=6)
        json.dump(dict(windows=WINDOWS[sid], taxi=[list(t) for t in taxi]), open(f"{OUT}/{sid}/ground.json", "w"), separators=(",", ":"))
        print(sid, info, "táxis", len(taxi), {f: os.path.getsize(f"{OUT}/{sid}/{f}") // 1024 for f in ("ground.webp", "ground.json")}, "KB", flush=True)


if __name__ == "__main__":
    main(sys.argv[1:] or list(WINDOWS))
