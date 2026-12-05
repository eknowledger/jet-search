#!/usr/bin/env python3
"""Adapt the PP-OCR models for the OCR packs, so less memory crosses between the GPU and the window.

    python3 scripts/packs/adapt-models.py --ppocr <PaddleOCR models dir> --out <dir>

Needs onnx 1.23.2 and numpy (pip install onnx==1.23.2 numpy); the same versions write the same bytes,
which build-packs.mjs checks against its pins.

- Detectors (`*_det`) take the picture's 8-bit BGR planes (uint8) and normalise them inside the model,
  as the plugin did before: (x / 255 - mean) / std. A quarter of the bytes go to the GPU.
- Recognisers (`*_rec`) end with the best character of each step (int32) and its probability: the argmax
  runs on the GPU, so B x T values come back instead of B x T x the dictionary (18,000+ for v6-small).
- Every model's weights go to a file beside it (`det.data` or `rec.data`, the name the pack gives it), as
  ONNX external data: the runtime uploads them to the GPU straight from that file's bytes, where weights
  inside the model passed through the wasm memory first (which never shrinks). Weights held in Constant
  nodes (the v5 recognisers) are made initializers first, as the runtime does when it loads a model.

Every other file (the dictionaries) is copied as it is.
"""

import argparse
import hashlib
import os
import shutil

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

# SHA-256 of PaddleOCR's models as downloaded: a different file stops the run.
ORIGINAL = {
    "PP-OCRv5_mobile_det/inference.onnx": "a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d",
    "PP-OCRv6_small_det/inference.onnx": "d73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e",
    "PP-OCRv6_small_rec/inference.onnx": "5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634",
    "PP-OCRv6_tiny_det/inference.onnx": "193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8",
    "arabic_PP-OCRv5_mobile_rec/inference.onnx": "799113ebf267fbe742deb99eb36e8d42c9ddc5291ceacf92add41b4d52a59110",
    "devanagari_PP-OCRv5_mobile_rec/inference.onnx": "cb789212ce96c69d3e74728ae4309d179281d68cb3945d0616b67cafab41c986",
    "el_PP-OCRv5_mobile_rec/inference.onnx": "2acf17fcaea2bc81b878e311e6263b8885f48bb03796f75f9f30ed3242bbaa6d",
    "eslav_PP-OCRv5_mobile_rec/inference.onnx": "b3018ef2b09a0250b6e0c8e871c927098363e5fd4df890cc68e8358eb0aaf1bd",
    "korean_PP-OCRv5_mobile_rec/inference.onnx": "92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08",
    "ta_PP-OCRv5_mobile_rec/inference.onnx": "c6d2b682d2a0ea4cb1fccdba295976f93fd439964d16cdc666cadef531accbee",
    "th_PP-OCRv5_mobile_rec/inference.onnx": "27618be66018f8598ac0a526a593f9f1cebf794e7eded93428e8fb016e537f5f",
}

MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)

# Weights of at least this many bytes go to the external data file; smaller tensors (shapes, the detectors'
# two normalisation constants) stay inside the model.
EXTERNAL_FROM = 1024


def eight_bit_input(m: onnx.ModelProto) -> None:
    g = m.graph
    inp = g.input[0]
    for n in g.node:
        for i, x in enumerate(n.input):
            if x == inp.name:
                n.input[i] = "x_float"
    scale = (1 / (255 * STD)).reshape(1, 3, 1, 1).astype(np.float32)
    offset = (MEAN / STD).reshape(1, 3, 1, 1).astype(np.float32)
    g.initializer.extend([numpy_helper.from_array(scale, "x8_scale"), numpy_helper.from_array(offset, "x8_offset")])
    pre = [
        helper.make_node("Cast", ["x"], ["x_cast"], to=TensorProto.FLOAT),
        helper.make_node("Mul", ["x_cast", "x8_scale"], ["x_scaled"]),
        helper.make_node("Sub", ["x_scaled", "x8_offset"], ["x_float"]),
    ]
    nodes = pre + list(g.node)
    del g.node[:]
    g.node.extend(nodes)
    inp.name = "x"
    inp.type.tensor_type.elem_type = TensorProto.UINT8


def best_characters(m: onnx.ModelProto) -> None:
    g = m.graph
    y = g.output[0].name
    last = next(n for n in g.node if y in n.output)
    probs = y
    if last.op_type != "Softmax":
        g.node.append(helper.make_node("Softmax", [y], ["y_softmax"], axis=-1))
        probs = "y_softmax"
    opset = max(o.version for o in m.opset_import if o.domain in ("", "ai.onnx"))
    g.node.append(helper.make_node("ArgMax", [probs], ["best64"], axis=2, keepdims=0))
    g.node.append(helper.make_node("Cast", ["best64"], ["best"], to=TensorProto.INT32))
    if opset >= 18:
        g.initializer.append(helper.make_tensor("axes2", TensorProto.INT64, [1], [2]))
        g.node.append(helper.make_node("ReduceMax", [probs, "axes2"], ["best_p"], keepdims=0))
    else:
        g.node.append(helper.make_node("ReduceMax", [probs], ["best_p"], axes=[2], keepdims=0))
    del g.output[:]
    g.output.extend(
        [
            helper.make_tensor_value_info("best", TensorProto.INT32, ["B", "T"]),
            helper.make_tensor_value_info("best_p", TensorProto.FLOAT, ["B", "T"]),
        ]
    )


def constants_to_initializers(m: onnx.ModelProto) -> None:
    """Large Constant nodes become initializers (the runtime does so too when it loads a model): the v5
    recognisers keep their weights in Constant nodes, which external data does not reach."""
    g = m.graph
    kept = []
    for n in g.node:
        value = n.attribute[0] if n.op_type == "Constant" and len(n.attribute) == 1 else None
        if value is not None and value.name == "value" and numpy_helper.to_array(value.t).nbytes >= EXTERNAL_FROM:
            t = onnx.TensorProto()
            t.CopyFrom(value.t)
            t.name = n.output[0]
            g.initializer.append(t)
        else:
            kept.append(n)
    if len(kept) < len(g.node) and m.ir_version < 4:
        # initializers that are not graph inputs came with IR version 4 (the v5 recognisers are IR 3)
        m.ir_version = 4
    del g.node[:]
    g.node.extend(kept)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--ppocr", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    for model in sorted(os.listdir(a.ppocr)):
        src = os.path.join(a.ppocr, model)
        if not os.path.isdir(src):
            continue
        dst = os.path.join(a.out, model)
        os.makedirs(dst, exist_ok=True)
        for name in sorted(os.listdir(src)):
            if name != "inference.onnx":
                shutil.copyfile(os.path.join(src, name), os.path.join(dst, name))
                continue
            key = f"{model}/{name}"
            with open(os.path.join(src, name), "rb") as f:
                if hashlib.sha256(f.read()).hexdigest() != ORIGINAL.get(key):
                    raise SystemExit(f"{key}: SHA-256 differs from the pinned one")
            m = onnx.load(os.path.join(src, name))
            if model.endswith("_det"):
                eight_bit_input(m)
                weights = "det.data"
            elif model.endswith("_rec"):
                best_characters(m)
                weights = "rec.data"
            else:
                raise SystemExit(f"{key}: neither a detector nor a recogniser")
            constants_to_initializers(m)
            onnx.checker.check_model(m)
            # the writer appends to a weights file already there
            if os.path.exists(os.path.join(dst, weights)):
                os.remove(os.path.join(dst, weights))
            onnx.save(
                m,
                os.path.join(dst, name),
                save_as_external_data=True,
                all_tensors_to_one_file=True,
                location=weights,
                size_threshold=EXTERNAL_FROM,
            )
            print(f"{model}/{name} + {weights}")


if __name__ == "__main__":
    main()
