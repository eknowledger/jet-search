"""Tests of scripts/packs/adapt-models.py's half-precision copies, on small models made here.

    python3 test/scripts/packs/adapt_models_test.py

Needs the versions the script pins (onnx 1.23.2, onnxconverter-common 1.16.0, numpy).
"""

import importlib.util
import os
import sys
import unittest

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper
from onnx.reference import ReferenceEvaluator

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", "..", "..", "scripts", "packs", "adapt-models.py")
# no __pycache__ left beside the script
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("adapt_models", SCRIPT)
adapt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapt)

# A variance over the converter's default clamp (1e4) but under float16's largest (65504), as in the v5
# detector's BatchNorm (exact in float16).
LARGE = 34816.0


def detector() -> onnx.ModelProto:
    """A detector as PaddleOCR gives it: float pixels in, a map out, a weight over 1e4 and a Resize."""
    w = numpy_helper.from_array(np.array([[[[1.0]], [[0.5]], [[0.25]]]], np.float32), "w")
    big = numpy_helper.from_array(np.array([LARGE], np.float32), "big")
    root = numpy_helper.from_array(np.array([np.sqrt(LARGE)], np.float32), "root")
    roi = numpy_helper.from_array(np.array([], np.float32), "roi")
    scales = numpy_helper.from_array(np.array([1, 1, 2, 2], np.float32), "scales")
    nodes = [
        helper.make_node("Conv", ["x", "w"], ["c"]),
        # divided by the variance's root and multiplied back: a clamped variance changes the output
        helper.make_node("Sqrt", ["big"], ["sd"]),
        helper.make_node("Div", ["c", "sd"], ["d"]),
        helper.make_node("Mul", ["d", "root"], ["s"]),
        helper.make_node("Resize", ["s", "roi", "scales"], ["r"], mode="nearest"),
        helper.make_node("Sigmoid", ["r"], ["y"]),
    ]
    g = helper.make_graph(
        nodes,
        "det",
        [helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, 3, 4, 4])],
        [helper.make_tensor_value_info("y", TensorProto.FLOAT, [1, 1, 8, 8])],
        [w, big, root, roi, scales],
    )
    return helper.make_model(g, opset_imports=[helper.make_opsetid("", 17)])


def recogniser() -> onnx.ModelProto:
    """A recogniser as PaddleOCR gives it: features in, each step's probabilities over the dictionary out."""
    rng = np.random.default_rng(1)
    w = numpy_helper.from_array(rng.standard_normal((8, 6)).astype(np.float32), "w")
    nodes = [
        helper.make_node("MatMul", ["x", "w"], ["logits"]),
        helper.make_node("Softmax", ["logits"], ["y"], axis=-1),
    ]
    g = helper.make_graph(
        nodes,
        "rec",
        [helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, 5, 8])],
        [helper.make_tensor_value_info("y", TensorProto.FLOAT, [1, 5, 6])],
        [w],
    )
    return helper.make_model(g, opset_imports=[helper.make_opsetid("", 17)])


def elem(m: onnx.ModelProto, name: str) -> int:
    for v in list(m.graph.input) + list(m.graph.output):
        if v.name == name:
            return v.type.tensor_type.elem_type
    raise KeyError(name)


def initializer(m: onnx.ModelProto, name: str) -> onnx.TensorProto:
    return next(t for t in m.graph.initializer if t.name == name)


def producer(m: onnx.ModelProto, tensor: str) -> onnx.NodeProto:
    return next(n for n in m.graph.node if tensor in n.output)


def cast_to(n: onnx.NodeProto) -> int:
    return next(a.i for a in n.attribute if a.name == "to")


class HalfDetector(unittest.TestCase):
    def setUp(self) -> None:
        self.full = detector()
        adapt.eight_bit_input(self.full)
        self.half = adapt.half_precision(self.full, recogniser=False)

    def test_keeps_the_inputs_and_outputs_types(self) -> None:
        self.assertEqual(elem(self.half, "x"), TensorProto.UINT8)
        self.assertEqual(elem(self.half, "y"), TensorProto.FLOAT)

    def test_casts_the_pixels_straight_to_float16(self) -> None:
        first = self.half.graph.node[0]
        self.assertEqual((first.op_type, list(first.input)), ("Cast", ["x"]))
        self.assertEqual(cast_to(first), TensorProto.FLOAT16)

    def test_holds_float16_weights_without_clamping_them_under_float16s_largest(self) -> None:
        big = initializer(self.half, "big")
        self.assertEqual(big.data_type, TensorProto.FLOAT16)
        self.assertEqual(float(numpy_helper.to_array(big)[0]), LARGE)

    def test_resizes_in_float16(self) -> None:
        typed = onnx.shape_inference.infer_shapes(self.half)
        types = {v.name: v.type.tensor_type.elem_type for v in typed.graph.value_info}
        resize = next(n for n in typed.graph.node if n.op_type == "Resize")
        self.assertEqual(types[resize.input[0]], TensorProto.FLOAT16)
        self.assertEqual(types[resize.output[0]], TensorProto.FLOAT16)
        self.assertNotEqual(producer(typed, resize.input[0]).op_type, "Cast")

    def test_keeps_resizes_scales_float32(self) -> None:
        resize = next(n for n in self.half.graph.node if n.op_type == "Resize")
        for name in resize.input[1:3]:
            self.assertEqual(initializer(self.half, name).data_type, TensorProto.FLOAT)

    def test_reads_as_the_full_precision_model(self) -> None:
        x = np.arange(48, dtype=np.uint8).reshape(1, 3, 4, 4) * 5
        want = ReferenceEvaluator(self.full).run(None, {"x": x})[0]
        got = ReferenceEvaluator(self.half).run(None, {"x": x})[0]
        self.assertEqual(got.dtype, np.float32)
        np.testing.assert_allclose(got, want, atol=2e-3)

    def test_leaves_the_full_precision_model_as_it_was(self) -> None:
        again = detector()
        adapt.eight_bit_input(again)
        self.assertEqual(self.full.SerializeToString(), again.SerializeToString())


class HalfRecogniser(unittest.TestCase):
    def setUp(self) -> None:
        self.full = recogniser()
        adapt.best_characters(self.full)
        self.half = adapt.half_precision(self.full, recogniser=True)

    def test_keeps_the_outputs_types(self) -> None:
        self.assertEqual(elem(self.half, "x"), TensorProto.FLOAT)
        self.assertEqual(elem(self.half, "best"), TensorProto.INT32)
        self.assertEqual(elem(self.half, "best_p"), TensorProto.FLOAT)

    def test_holds_float16_weights(self) -> None:
        self.assertEqual(initializer(self.half, "w").data_type, TensorProto.FLOAT16)

    def test_keeps_the_last_softmax_argmax_and_reducemax_float32(self) -> None:
        nodes = self.half.graph.node
        softmax = [n for n in nodes if n.op_type == "Softmax"][-1]
        into = producer(self.half, softmax.input[0])
        self.assertEqual(into.op_type, "Cast")
        self.assertEqual(cast_to(into), TensorProto.FLOAT)
        for op in ("ArgMax", "ReduceMax"):
            n = next(n for n in nodes if n.op_type == op)
            self.assertEqual(n.input[0], softmax.output[0], op)

    def test_reads_as_the_full_precision_model(self) -> None:
        x = np.random.default_rng(2).standard_normal((1, 5, 8)).astype(np.float32)
        best, p = ReferenceEvaluator(self.full).run(None, {"x": x})
        best16, p16 = ReferenceEvaluator(self.half).run(None, {"x": x})
        np.testing.assert_array_equal(best16, best)
        self.assertEqual(p16.dtype, np.float32)
        np.testing.assert_allclose(p16, p, atol=5e-3)


if __name__ == "__main__":
    unittest.main()
