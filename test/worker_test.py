"""Run with python -I -B test/worker_test.py in the training runtime.

All data is synthetic. The optional MLX test builds a tiny random 4-bit
Qwen3 from scratch, exercises real gradient updates and reloads the result.
"""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "training" / "worker.py"
spec = importlib.util.spec_from_file_location("training_worker", SCRIPT)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
HAS_MLX = all(importlib.util.find_spec(m) for m in ("mlx", "mlx_lm", "tokenizers"))


def execute(mode, data, ok=True):
    proc = subprocess.run([sys.executable, "-I", "-B", str(SCRIPT), mode],
                          capture_output=True, input=json.dumps(data).encode(), timeout=120)
    output = [json.loads(line) for line in proc.stdout.splitlines()]
    if not output or (proc.returncode == 0) != ok:
        raise AssertionError((output, proc.returncode, proc.stderr))
    return output


class GuardTests(unittest.TestCase):
    def test_bad_request_keeps_private_data_out_of_errors(self):
        for job in ({"model": "a private manuscript"}, {"model": "https://example.com/secret"}):
            self.assertEqual(execute("train", job, ok=False), [{"error": worker.BAD_PACK}])
        self.assertEqual(execute("import", {}, ok=False), [{"error": worker.BAD_INPUT}])

    def test_rejects_reserved_tokens_and_invalid_sizes(self):
        for value in ("<|im_end|>", "<think>", "</think>", "<tool_call>", " ", "a\0b"):
            with self.assertRaises(worker.JobError):
                worker.content(value, 4096)
        for value in (-1, 0, True, 513, 10.1):
            with self.assertRaises(worker.JobError):
                worker.integer(value, 1, 512)

    def test_symlink_and_wrong_format(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)
            (path / "config.json").symlink_to(SCRIPT)
            with self.assertRaises(worker.JobError):
                worker.folder(name, worker.BAD_PACK)
            (path / "config.json").unlink()
            (path / "model.safetensors").touch()
            (path / "tokenizer.json").touch()
            (path / "config.json").write_text(json.dumps({"model_type": "qwen3",
                "model_file": "unknown.py", "num_hidden_layers": 28, "quantization": {"bits": 4}}))
            with self.assertRaises(worker.JobError):
                worker.check_pack(path)

    def test_prompt_mask_and_caps(self):
        chat = worker.Chat.__new__(worker.Chat)
        chat.suffix = "assistant\n"
        chat.stop = {0}
        chat.end = 0
        chat.ids = lambda s: list(s.encode())
        pair = {"brief": "open at the lake", "text": "No sun today."}
        ids, boundary = chat.example(pair, "Training", 1)
        self.assertEqual(bytes(ids[boundary:-1]).decode(), pair["text"])
        self.assertEqual(ids[-1], 0)
        pair["text"] = "x" * (worker.PAIR_LIMIT - boundary - 1)
        self.assertEqual(len(chat.example(pair, "Training", 1)[0]), worker.PAIR_LIMIT)
        pair["text"] += "x"
        with self.assertRaisesRegex(worker.JobError, "example 4"):
            chat.example(pair, "Check", 4)
        with self.assertRaisesRegex(worker.JobError, "too little room"):
            chat.generation({"messages": [{"role": "user", "content": "x"*8100}]})

    def test_pressure_guard(self):
        class FakeMLX:
            def set_memory_limit(self, limit):
                self.limit = limit

            def set_cache_limit(self, limit):
                self.cache = limit

            def get_peak_memory(self):
                return self.limit

        from unittest.mock import patch
        with patch.object(sys, "platform", "linux"):
            with self.assertRaisesRegex(worker.JobError, "Memory"):
                worker.Budget(FakeMLX())


def fixture(path):
    import mlx.core as mx
    import mlx.nn as nn
    from mlx_lm.models.qwen3 import Model, ModelArgs
    from tokenizers import Tokenizer, models, pre_tokenizers
    words = ["unknown", "<|endoftext|>", "<|im_start|>", "<|im_end|>", "<think>", "</think>",
             "user", "assistant", "open", "water", "ice", "blue", "fog", "the", "bay", "sky"]
    words += ["word" + str(i) for i in range(len(words), 128)]
    tokenizer = Tokenizer(models.WordLevel({w: i for i, w in enumerate(words)}, unk_token="unknown"))
    tokenizer.add_special_tokens(words[1:6])
    tokenizer.pre_tokenizer = pre_tokenizers.WhitespaceSplit()
    tokenizer.save(str(path / "tokenizer.json"))
    (path / "tokenizer_config.json").write_text(json.dumps({"chat_template": "enable_thinking"}))
    model_config = dict(model_type="qwen3", hidden_size=128, num_hidden_layers=5,
                        intermediate_size=256, num_attention_heads=2, num_key_value_heads=1,
                        head_dim=64, rms_norm_eps=1e-6, vocab_size=128, max_position_embeddings=8192,
                        tie_word_embeddings=True, rope_theta=10000.0)
    mx.random.seed(123)
    model = Model(ModelArgs(**model_config))
    quant = dict(group_size=64, bits=4)
    nn.quantize(model, **quant)
    model.save_weights(str(path / "model.safetensors"))
    model_config.update(quantization=quant, quantization_config=quant, eos_token_id=3)
    (path / "config.json").write_text(json.dumps(model_config))


@unittest.skipUnless(HAS_MLX, "MLX CPU/Metal and MLX-LM required")
class MLXTests(unittest.TestCase):
    def test_quantized_training_and_adapter_reload(self):
        import mlx.core as mx
        with tempfile.TemporaryDirectory() as name:
            base = Path(name) / "base"
            adapter = Path(name) / "version"
            base.mkdir()
            adapter.mkdir()
            fixture(base)
            current = (base / "model.safetensors").read_bytes()
            pairs = [{"brief": "open", "text": t} for t in
                     ("blue water", "the ice", "the bay", "blue sky", "the fog")]
            train = {"model": str(base), "adapter": str(adapter),
                     "train": pairs[:4], "valid": pairs[4:], "steps": 6}
            with self.assertRaisesRegex(worker.JobError, "duplicate"):
                worker.run("train", dict(train, valid=[pairs[0]]))
            with self.assertRaises(worker.JobError):
                worker.run("train", dict(train, steps=3))
            with self.assertRaisesRegex(worker.JobError, "512 tokens"):
                worker.run("train", dict(train, valid=[dict(pairs[0], text="ice " * 520)]))
            self.assertEqual(list(adapter.iterdir()), [])
            result = execute("train", train)
            last = result[-1]
            self.assertTrue(last["done"])
            self.assertTrue(0 < last["loss"] < 1000)
            self.assertIn(last["bestStep"], (2, 4, 6))
            progress = [event["progress"] for event in result[:-1]]
            self.assertEqual(sorted(progress), progress)
            self.assertEqual(progress[-1], 100)
            self.assertEqual({p.name for p in adapter.iterdir()}, {worker.WEIGHTS, worker.SETTINGS})
            self.assertEqual((base / "model.safetensors").read_bytes(), current)
            self.assertEqual(json.loads((adapter / worker.SETTINGS).read_text()), worker.CONFIG)
            weights = mx.load(str(adapter / worker.WEIGHTS))
            self.assertTrue(all(k.endswith((".lora_a", ".lora_b")) for k in weights))
            self.assertFalse(any(".layers.0." in k for k in weights))
            self.assertTrue(any(mx.any(v != 0).item() for k, v in weights.items() if k.endswith(".lora_b")))
            job = {"messages": [{"role": "user", "content": "open water"}],
                   "seed": 42, "temperature": 0.7, "maxTokens": 12}
            original = execute("generate", dict(model=str(base), adapter=None, **job))[-1]
            self.assertTrue(original["text"])
            result = execute("generate", dict(model=str(base), adapter=str(adapter), batch=[job, job]))[-1]
            self.assertTrue(result["texts"][0])
            self.assertEqual(result["texts"][0], result["texts"][1])
            self.assertEqual(len(result["clipped"]), 2)
            with self.assertRaises(worker.JobError):
                worker.run("train", train)  # Reject replacing a version.
            (adapter / worker.SETTINGS).write_text('{"fine_tune_type":"full"}')
            with self.assertRaises(worker.JobError):
                worker.run("generate", dict(model=str(base), adapter=str(adapter), **job))


if __name__ == "__main__":
    unittest.main(verbosity=2)
