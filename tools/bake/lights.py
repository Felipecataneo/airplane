#!/usr/bin/env python3
"""Luzes da noite a partir da malha de ruas (Overture Maps / OpenStreetMap, ODbL).

  python3 tools/bake/lights.py             # todos os cenários; mesmas dependências do ground.py

lights.webp: 1024 px de lado cobrindo a imagem interna, um canal. Metros de rua iluminada por pixel, comprimidos.
Não é medição de luz: é onde há rua, com peso menor para estrada fora de cidade, que quase nunca tem poste.
"""
import os, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
import json
import numpy as np, pyarrow as pa, pyarrow.fs as pafs, pyarrow.parquet as pq, shapely
from PIL import Image
from ground import OUT, RELEASE, frame

N = 1024
LAMP = dict(motorway=.5, trunk=.6, primary=.9, secondary=.9, tertiary=.8, residential=1, living_street=1, unclassified=.35, service=.35, pedestrian=.8)
IDS = ["rio", "alps", "canyon", "noronha", "himalaia", "lencois", "lofoten", "santorini"]


def size(sid): return json.load(open(f"{OUT}/{sid}/meta.json"))["layers"]["inner"]["size"]


def box(sid):
    cx, cy, _, inv = frame(sid); h = size(sid) / 2
    p = [inv.transform(cx + a * h, cy + b * h) for a in (-1, 0, 1) for b in (-1, 0, 1)]
    return min(q[0] for q in p), min(q[1] for q in p), max(q[0] for q in p), max(q[1] for q in p)


def blur(a, r=6): c = np.cumsum(np.pad(a, ((r + 1, r), (0, 0)), 'edge'), 0); return (c[2 * r + 1:] - c[:-2 * r - 1]) / (2 * r + 1)


def main(ids):
    fs = pafs.S3FileSystem(anonymous=True, region="us-west-2"); boxes = {s: box(s) for s in ids}
    files = [f.path for f in fs.get_file_info(pafs.FileSelector(f"overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment/"))]

    def groups(p):
        m = pq.ParquetFile(fs.open_input_file(p)).metadata; ix = {m.schema.column(i).path: i for i in range(len(m.schema))}; out = []
        for g in range(m.num_row_groups):
            s = {k: m.row_group(g).column(ix["bbox." + k]).statistics for k in ("xmin", "ymin", "xmax", "ymax")}
            if any(s["xmin"].min <= E and s["xmax"].max >= W and s["ymin"].min <= NN and s["ymax"].max >= S for W, S, E, NN in boxes.values()): out.append((p, g))
        return out

    def read(h):
        t = pq.ParquetFile(fs.open_input_file(h[0]), pre_buffer=True).read_row_group(h[1], columns=["geometry", "class", "bbox"]); b = t["bbox"].combine_chunks()
        c = [b.field(k).to_numpy(zero_copy_only=False) for k in ("xmin", "ymin", "xmax", "ymax")]; cl = np.array([LAMP.get(x, 0) for x in t["class"].to_pylist()], np.float32)
        return {s: (t["geometry"].filter(pa.array(k)).to_pylist(), cl[k]) for s, (W, S, E, NN) in boxes.items() if (k := (c[0] <= E) & (c[2] >= W) & (c[1] <= NN) & (c[3] >= S) & (cl > 0)).any()}
    with ThreadPoolExecutor(64) as ex: hits = [h for r in ex.map(groups, files) for h in r]
    print(len(hits), "blocos", flush=True)
    acc = {s: np.zeros(N * N) for s in ids}; proj = {s: (*frame(s)[:3], size(s)) for s in ids}; total = dict.fromkeys(ids, 0)
    with ThreadPoolExecutor(6) as ex:
        for r in ex.map(read, hits):
            for s, (geo, w) in r.items():
                cx, cy, tr, sz = proj[s]; g = shapely.from_wkb(geo); xy, ix = shapely.get_coordinates(g, return_index=True); x, y = tr.transform(xy[:, 0], xy[:, 1])
                u = (np.asarray(x) - cx) / sz + .5; v = (cy - np.asarray(y)) / sz + .5; same = ix[1:] == ix[:-1]
                du, dv = np.diff(u)[same], np.diff(v)[same]; u0, v0, ww = u[:-1][same], v[:-1][same], w[ix[:-1][same]]
                L = np.hypot(du, dv) * sz; n = np.maximum(1, np.ceil(L / 10)).astype(int); k = np.repeat(np.arange(len(n)), n); f = (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n) + .5) / n[k]
                i, j = ((u0[k] + du[k] * f) * N).astype(int), ((v0[k] + dv[k] * f) * N).astype(int); ok = (i >= 0) & (j >= 0) & (i < N) & (j < N)
                np.add.at(acc[s], (j * N + i)[ok], (L / n * ww)[k][ok]); total[s] += len(geo)
    for s in ids:
        a = acc[s].reshape(N, N) / (proj[s][3] / N)  # comprimento de rua em larguras de pixel
        near = blur(blur(a).T).T
        a = a * np.clip(near / 0.35, 0.12, 1)        # rua isolada no mato: poste raro
        im = Image.fromarray((255 * np.sqrt(np.clip(a / 2.5, 0, 1))).astype(np.uint8) // 9 * 9); im.save(f"{OUT}/{s}/lights.webp", lossless=True, quality=100, method=6)
        print(s, total[s], "ruas,", os.path.getsize(f"{OUT}/{s}/lights.webp") // 1024, "KB, cobertura %.1f%%" % (100 * np.mean(np.asarray(im) > 40)), flush=True)


if __name__ == "__main__":
    main(sys.argv[1:] or IDS)
