"""One private job per process. The parent verifies every pack file before launch.

Run with Python -I -B. The input, including the writing, arrives through a pipe.
Only the winning LoRA weights and a fixed, text-free configuration go to disk.
"""
import ctypes
import json
import math
import os
from pathlib import Path
import random
import sys
import unicodedata

MAX_REQUEST = 8 * 1024 * 1024
PAIR_LIMIT = 512
CONTEXT = 8192
CONFIG = {
    "fine_tune_type": "lora",
    "num_layers": 4,
    "lora_parameters": {"rank": 8, "scale": 8.0, "dropout": 0.0},
}
WEIGHTS = "adapters.safetensors"
SETTINGS = "adapter_config.json"
BAD_INPUT = "Tern could not use this request. Check the selected passages and try again."
BAD_PACK = "The local training pack is incomplete or incompatible. Check the pack and try again."
BAD_ADAPTER = "This version does not match the model. Select another version or train again."
LOW_MEMORY = "Memory is running low. Close other apps or use the smaller model and try again."


class JobError(Exception):
    """Only these curated errors are safe to display."""


def require(ok, message=BAD_INPUT):
    if not ok:
        raise JobError(message)


def send(**fields):
    print(json.dumps(fields, allow_nan=False, separators=(",", ":")), flush=True)


def isolated_event(event, args):
    # Defence in depth for Python dependencies. Native MLX is used only on
    # already verified local files, with no distributed or hub operations.
    if event.startswith("socket.") and event not in {"socket.__new__"}:
        raise PermissionError("Network access disabled")


def integer(number, low, high):
    require(type(number) is int and low <= number <= high)
    return number


def entries(value, limit):
    require(isinstance(value, list) and 1 <= len(value) <= limit)
    require(all(isinstance(row, dict) for row in value))
    return value


def content(text, limit):
    require(isinstance(text, str) and len(text) <= limit and text.strip())
    require(not any(marker in text for marker in (
        "<|", "<think>", "</think>", "<tool_call>", "</tool_call>",
        "<tool_response>", "</tool_response>", "\x00",
    )), "Remove reserved model tags from the passage or brief before continuing.")
    return text


def folder(name, error):
    require(isinstance(name, str) and name and "\x00" not in name, error)
    path = Path(name)
    require(path.is_absolute() and ".." not in path.parts, error)
    require(path.is_dir() and not path.is_symlink(), error)
    require(all(not f.is_symlink() and f.is_file() for f in path.iterdir()), error)
    return path


def read_config(path, message):
    require(path.is_file() and path.stat().st_size <= 256 * 1024, message)
    obj = json.loads(path.read_bytes())
    require(isinstance(obj, dict), message)
    return obj


def check_pack(path):
    # MLX enumerates weight files using glob. Disallow patterns in its root.
    require(not any(c in str(path) for c in "*?["), BAD_PACK)
    weights = list(path.glob("model*.safetensors"))
    require(weights == [path / "model.safetensors"], BAD_PACK)
    require((path / "tokenizer.json").is_file(), BAD_PACK)
    config = read_config(path / "config.json", BAD_PACK)
    require(config.get("model_type") == "qwen3" and not config.get("model_file"), BAD_PACK)
    require(config.get("quantization", {}).get("bits") == 4, BAD_PACK)
    require(config.get("num_hidden_layers", 0) >= CONFIG["num_layers"], BAD_PACK)
    return config


class Chat:
    """Fixed, tool-free Qwen3 ChatML. Never execute templates from a model.

    The original Qwen3 tokenizer requires the empty no-thinking prefix.
    Instruct 2507 ends its generation prompt immediately after 'assistant'.
    Both paths train against exactly the prefix used for generation.
    """

    def __init__(self, path, config):
        from tokenizers import Tokenizer
        self.tokenizer = Tokenizer.from_file(str(path / "tokenizer.json"))
        self.tokenizer.no_padding()
        self.tokenizer.no_truncation()
        meta = read_config(path / "tokenizer_config.json", BAD_PACK)
        self.suffix = "<|im_start|>assistant\n"
        if "enable_thinking" in meta.get("chat_template", ""):
            self.suffix += "<think>\n\n</think>\n\n"
        self.end = self.tokenizer.token_to_id("<|im_end|>")
        self.stop = {self.end, self.tokenizer.token_to_id("<|endoftext|>"),
                     self.tokenizer.token_to_id("<|im_start|>")}
        require(None not in self.stop and self.end == config.get("eos_token_id"), BAD_PACK)
        require(self.tokenizer.get_vocab_size() <= config["vocab_size"], BAD_PACK)

    def ids(self, text):
        return self.tokenizer.encode(text, add_special_tokens=False).ids

    def prompt(self, messages):
        parts = []
        for i, item in enumerate(entries(messages, 32)):
            role = item.get("role")
            require(role in ("user", "assistant") or (i == 0 and role == "system"))
            text = content(item.get("content"), 65536)
            parts.append(f"<|im_start|>{role}\n{text}<|im_end|>\n")
        require(messages[-1].get("role") == "user")
        return self.ids("".join(parts) + self.suffix)

    def example(self, pair, kind, index):
        brief = content(pair.get("brief"), 8192)
        text = content(pair.get("text"), 8192)
        prefix = self.prompt([{"role": "user", "content": brief}])
        # Tokenise the pieces separately so that a BPE merge at the boundary
        # can never mask out the first authored word or train on the brief.
        target = self.ids(text)
        require(target and not self.stop.intersection(target))
        ids = prefix + target + [self.end]
        require(len(ids) <= PAIR_LIMIT,
                f"{kind} example {index} exceeds 512 tokens. Shorten its brief or leave it out.")
        return ids, len(prefix)

    def generation(self, job):
        prompt = self.prompt(job.get("messages"))
        count = integer(job.get("maxTokens", 360), 1, 2048)
        require(len(prompt) + count + 32 <= CONTEXT,
                "This request leaves too little room for a reply. Shorten the passage or instructions.")
        temp = job.get("temperature", 0.7)
        require(type(temp) in (float, int) and 0 <= temp <= 2)
        seed = integer(job.get("seed", 42), 0, (1 << 53) - 1)
        return prompt, count, float(temp), seed


class Budget:
    """Check OS pressure separately from MLX's advisory allocation limit."""

    def __init__(self, mx):
        self.mx = mx
        self.sysctl = None
        self.limit = 9 * 1024**3
        if sys.platform == "darwin":
            require(mx.metal.is_available(), "The training pack needs Apple silicon with Metal.")
            device = mx.device_info()
            self.limit = min(self.limit, int(device["max_recommended_working_set_size"] * 0.9))
            self.sysctl = ctypes.CDLL("/usr/lib/libSystem.B.dylib").sysctlbyname
        mx.set_memory_limit(self.limit)
        mx.set_cache_limit(256 * 1024**2)
        self.check()

    def check(self, *_):
        require(self.mx.get_peak_memory() < self.limit, LOW_MEMORY)
        if self.sysctl:
            pressure = ctypes.c_int()
            size = ctypes.c_size_t(ctypes.sizeof(pressure))
            status = self.sysctl(b"kern.memorystatus_vm_pressure_level", ctypes.byref(pressure),
                                 ctypes.byref(size), None, 0)
            if status == 0:
                require(pressure.value <= 1, LOW_MEMORY)


def prepare(model, adapter=None):
    """Only LoRA parameters can change, even when reloading an existing version."""
    import mlx.core as mx
    from mlx.utils import tree_flatten
    from mlx_lm.tuner.utils import linear_to_lora_layers
    model.freeze()
    linear_to_lora_layers(model, CONFIG["num_layers"], CONFIG["lora_parameters"])
    params = dict(tree_flatten(model.trainable_parameters()))
    require(params and all(k.endswith((".lora_a", ".lora_b")) for k in params), BAD_PACK)
    if adapter:
        require(read_config(adapter / SETTINGS, BAD_ADAPTER) == CONFIG, BAD_ADAPTER)
        file = adapter / WEIGHTS
        require(file.is_file() and 0 < file.stat().st_size <= 64 * 1024**2, BAD_ADAPTER)
        values = mx.load(str(file))
        require(values.keys() == params.keys(), BAD_ADAPTER)
        for key, target in params.items():
            require(values[key].shape == target.shape and values[key].dtype == target.dtype,
                    BAD_ADAPTER)
        model.load_weights(list(values.items()), strict=False)
    mx.eval(model.trainable_parameters())


def train(model, adapter, training, validation, steps, budget):
    import mlx.core as mx
    import mlx.nn as nn
    import mlx.optimizers as optim
    from mlx.utils import tree_flatten
    from mlx_lm.tuner.trainer import grad_checkpoint

    def loss(net, ids, boundary):
        # Predict only the passage and its closing turn. The first target
        # token is predicted from the final position of the prompt.
        batch = mx.array([ids], dtype=mx.int32)
        logits = net(batch[:, :-1])[:, boundary - 1:, :]
        return nn.losses.cross_entropy(logits, batch[:, boundary:]).astype(mx.float32).mean()

    def checked(value):
        scalar = value.item()
        require(math.isfinite(scalar), "Training was unstable. Try another selection of passages.")
        budget.check()
        return scalar

    def validation_loss():
        model.eval()
        total, tokens = 0.0, 0
        for ids, start in validation:
            n = len(ids) - start
            total += checked(loss(model, ids, start)) * n
            tokens += n
        model.train()
        return total / tokens

    mx.random.seed(42)
    prepare(model)
    grad_checkpoint(model.layers[0])
    model.train()
    optimizer = optim.Adam(learning_rate=1e-5)
    gradient = nn.value_and_grad(model, loss)
    send(progress=6, phase="Checking memory on the longest passage")
    probe, grad = gradient(model, *max(training, key=lambda x: len(x[0])))
    mx.eval(probe, grad)
    checked(probe)
    del probe, grad
    mx.clear_cache()
    rng = random.Random(42)
    schedule = []
    best = math.inf
    interval = math.ceil(steps / 3)
    for step in range(1, steps + 1):
        if not schedule:
            schedule = training.copy()
            rng.shuffle(schedule)
        value, grad = gradient(model, *schedule.pop())
        optimizer.update(model, grad)
        mx.eval(value, model.trainable_parameters(), optimizer.state)
        score = checked(value)
        progress = 8 + int(88 * step / steps)
        send(progress=progress, phase=f"Training · {step} of {steps}", loss=score)
        if step % interval == 0 or step == steps:
            send(progress=progress, phase="Checking reserved writing")
            score = validation_loss()
            if score < best:
                # The adapter directory is private staging until the parent
                # verifies completion. A failed run cannot replace a voice.
                weights = dict(tree_flatten(model.trainable_parameters()))
                mx.save_safetensors(str(adapter / WEIGHTS), weights)
                best, best_at = score, step
    (adapter / SETTINGS).write_text(json.dumps(CONFIG), encoding="utf-8")
    send(progress=100, phase="Training complete")
    return {"done": True, "loss": best, "bestStep": best_at, "peakBytes": mx.get_peak_memory()}


def generate(model, chat, plan, budget):
    import mlx.core as mx
    from mlx_lm.generate import generate_step
    from mlx_lm.sample_utils import make_sampler, make_logits_processors
    prompt, count, temp, seed = plan
    mx.random.seed(seed)
    answer = []
    for token, _ in generate_step(
        mx.array(prompt, dtype=mx.int32), model, max_tokens=count, prefill_step_size=256,
        sampler=make_sampler(temp=temp, top_p=0.8, top_k=20),
        logits_processors=make_logits_processors(repetition_penalty=1.04),
        prompt_progress_callback=budget.check,
    ):
        if token in chat.stop:
            break
        answer.append(token)
        if len(answer) % 32 == 0:
            budget.check()
    budget.check()
    text = chat.tokenizer.decode(answer, skip_special_tokens=True).strip()
    require(text, "The model returned no writing. Try a more specific request.")
    return text, len(answer) == count


def run(mode, request):
    require(mode in ("train", "generate") and isinstance(request, dict))
    path = folder(request.get("model"), BAD_PACK)
    config = check_pack(path)
    adapter = None
    if mode == "train" or request.get("adapter") is not None:
        adapter = folder(request.get("adapter"), BAD_ADAPTER)
    if mode == "train":
        require(not any(adapter.iterdir()), BAD_ADAPTER)
        train_rows = entries(request.get("train"), 512)
        valid_rows = entries(request.get("valid"), 128)
        steps = integer(request.get("steps"), len(train_rows), 1024)
        seen = set()
        for row in train_rows + valid_rows:
            text = content(row.get("text"), 8192)
            key = " ".join(unicodedata.normalize("NFKC", text).casefold().split())
            require(key not in seen, "These examples contain a duplicate passage. Leave one copy out.")
            seen.add(key)
        send(progress=1, phase="Checking approved examples")
    chat = Chat(path, config)
    if mode == "train":
        # Reject unusable comparison prompts before spending time training.
        if "comparison" in request:
            for job in entries(request["comparison"], 3):
                chat.generation(job)
        training = [chat.example(r, "Training", i) for i, r in enumerate(train_rows, 1)]
        validation = [chat.example(r, "Check", i) for i, r in enumerate(valid_rows, 1)]
        send(progress=3, phase="Opening the local model")
    else:
        plans = [chat.generation(job) for job in entries(request.get("batch", [request]), 12)]

    import mlx.core as mx
    from mlx_lm.utils import load_model
    budget = Budget(mx)
    model, _ = load_model(path, trust_remote_code=False)
    budget.check()
    if mode == "train":
        return train(model, adapter, training, validation, steps, budget)
    if adapter:
        prepare(model, adapter)
    model.eval()
    responses = [generate(model, chat, plan, budget) for plan in plans]
    if "batch" in request:
        return {"texts": [r[0] for r in responses], "clipped": [r[1] for r in responses]}
    text, clipped = responses[0]
    return {"text": text, "clipped": clipped}


def main():
    os.umask(0o077)
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
                      HF_HUB_DISABLE_TELEMETRY="1", TOKENIZERS_PARALLELISM="false")
    sys.addaudithook(isolated_event)
    try:
        require(len(sys.argv) == 2)
        raw = sys.stdin.buffer.read(MAX_REQUEST + 1)
        require(len(raw) <= MAX_REQUEST)
        job = json.loads(raw)
        send(**run(sys.argv[1], job))
        return 0
    except JobError as exc:
        send(error=str(exc))
    except MemoryError:
        send(error=LOW_MEMORY)
    except ImportError:
        send(error="The local training runtime is incomplete. Reinstall the training pack.")
    except Exception:
        # Never pass exception text, paths, prompts, samples or tracebacks to IPC.
        send(error="Tern could not complete this job. Check the training pack and available memory.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
