#!/bin/bash -p
# One-time, per-user preparation for Tern. No administrator privileges.
# This standalone helper can be shipped next to Tern.app. Never run it in Tern.
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
fail() { printf '\n%s\n' "$*" >&2; exit 1; }
[[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] || fail 'Use an Apple silicon Mac without Rosetta.'
os_version="$(sw_vers -productVersion)"
[[ "${os_version%%.*}" -ge 14 ]] || fail 'Training requires macOS 14 or newer.'
[[ "$EUID" != 0 && -d "$HOME/Library" ]] || fail 'Open this as the account that runs Tern.'
assets="$(cd -P -- "$(dirname -- "$0")" && pwd)/Training Assets"
printf '\nTern · Prepare a training model\n\nPlease quit Tern first. This installs a private copy of Python, MLX and a model.\n'
if [[ -e "$assets" || -L "$assets" ]]; then
  [[ -d "$assets" && ! -L "$assets" ]] || fail 'Training Assets must be a normal folder.'
  echo 'Offline mode. Reading the adjacent Training Assets folder only.'
else
  assets=''
  echo 'Downloads come from GitHub, PyPI and Hugging Face. No writing is sent.'
fi
printf '\n  1   Qwen3 1.7B · try first on 16 GB · about 1.09 GB\n  2   Qwen3 4B Instruct 2507 · about 2.38 GB\n\n'
read -r -p 'Choose 1 or 2, or press Return to cancel. ' selection
case "$selection" in
  1) model=qwen17 ;;
  2) model=qwen4 ;;
  *) echo 'Cancelled.'; exit 0 ;;
esac
root="$HOME"
for name in 'Library' 'Application Support' 'Tern' 'Training Packs' 'mlx-0322-v1'; do
  root="$root/$name"
  [[ ! -L "$root" ]] || fail 'Tern needs a local folder without symbolic links.'
  if [[ ! -d "$root" ]]; then mkdir "$root"; fi
  [[ -O "$root" ]] || fail 'The training folder must belong to your account.'
done
stage="$(mktemp -d "$root/.prepare.XXXXXXXX")"
trap 'if [[ -d "$stage" && ! -L "$stage" ]]; then /bin/rm -rf -- "$stage"; fi' EXIT
trap 'exit 1' HUP INT TERM
cd "$stage"
echo 'Preparing the Python runtime…'
archive='cpython-3.12.16+20261215-aarch64-apple-darwin-install_only_stripped.tar.gz'
if [[ -n "$assets" ]]; then
  [[ -f "$assets/$archive" && ! -L "$assets/$archive" ]] || fail "Missing $archive in Training Assets."
  /bin/cp "$assets/$archive" python.tar.gz
else
  /usr/bin/env -i PATH="$PATH" /usr/bin/curl -q -fsSL --retry 3 --connect-timeout 20 --max-time 600 \
    --proto '=https' --proto-redir '=https' --max-filesize 30000000 --output python.tar.gz \
    'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.12.16%2B20261215-aarch64-apple-darwin-install_only_stripped.tar.gz'
fi
expected=608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255
actual="$(/usr/bin/env -i PATH="$PATH" /usr/bin/shasum -a 256 python.tar.gz)"
[[ "${actual%% *}" == "$expected" ]] || fail 'The Python download failed verification. Try again.'
# The verified archive contains a self-contained interpreter. Use it without pip,
# user site packages or environment overrides to unpack only pinned wheels.
/usr/bin/env -i PATH="$PATH" /usr/bin/tar -xzf python.tar.gz
/usr/bin/env -i PATH="$PATH" HOME="$stage" ./python/bin/python3.12 -I -S -B - "$model" "$assets" <<'PYTHON'
import hashlib
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import zipfile

# These deployment pins must match the independent trust root in lib/pack.json.
PACK = {
  "version": "mlx-0322-v1",
  "runtime": "a95895d71d63f156250a22d34f51399c84b5482c8b1e3c81604cc94db6947bc1",
  "models": {
    "qwen17": {
      "url": "https://huggingface.co/mlx-community/Qwen3-1.7B-4bit/resolve/3b1b1768f8f8cf8351c712464f906e86c2b8269e/",
      "files": {
        "added_tokens.json": {
          "digest": "c0284b582e14987fbd3d5a2cb2bd139084371ed9acbae488829a1c900833c680",
          "size": 707
        },
        "config.json": {
          "digest": "507a6701220524eb8b283425bf0856a9ae4f21f4052e563896ddd668994b1dc7",
          "size": 937
        },
        "merges.txt": {
          "digest": "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5",
          "size": 1671853
        },
        "model.safetensors": {
          "digest": "0e86d9677e519323849eac1bc272caae88567a481ff188c431f70be543d9995f",
          "size": 968080210
        },
        "model.safetensors.index.json": {
          "digest": "1e3058d4ba4b04e4de35b74467725cbef90ff022198404218e48f21adc9cfa15",
          "size": 49731
        },
        "special_tokens_map.json": {
          "digest": "76862e765266b85aa9459767e33cbaf13970f327a0e88d1c65846c2ddd3a1ecd",
          "size": 613
        },
        "tokenizer.json": {
          "digest": "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4",
          "size": 11422654
        },
        "tokenizer_config.json": {
          "digest": "253153d0738ceb4c668d2eff957714dd2bea0b56de772a9fdccd96cbf517e6a0",
          "size": 9706
        },
        "vocab.json": {
          "digest": "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910",
          "size": 2776833
        }
      }
    },
    "qwen4": {
      "url": "https://huggingface.co/mlx-community/Qwen3-4B-Instruct-2507-4bit/resolve/50d427756c6b1b2fe0c0a10f67fbda1fc8e82c1b/",
      "files": {
        "added_tokens.json": {
          "digest": "c0284b582e14987fbd3d5a2cb2bd139084371ed9acbae488829a1c900833c680",
          "size": 707
        },
        "chat_template.jinja": {
          "digest": "40c21f34cf67d8c760ef72f8ad3ae5afad514299d4b06e91dd9a8d705af7b541",
          "size": 4040
        },
        "config.json": {
          "digest": "574349e5a343236546fda55e4744a76e181f534182d7dc60ff1bad7e7a502849",
          "size": 938
        },
        "generation_config.json": {
          "digest": "835fffe355c9438e7a25be099b3fccaa98350b83451f9fd2d99512e74f1ade48",
          "size": 238
        },
        "merges.txt": {
          "digest": "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5",
          "size": 1671853
        },
        "model.safetensors": {
          "digest": "2a73c6c248601ab904e035548abd8e6abb65ea27dcb5f342fb0a8910eb44173f",
          "size": 2263022417
        },
        "model.safetensors.index.json": {
          "digest": "388d811b8b7c2608dd04cce1bcb04a8bf715d19b42790894e6d3427ff429a777",
          "size": 63964
        },
        "special_tokens_map.json": {
          "digest": "76862e765266b85aa9459767e33cbaf13970f327a0e88d1c65846c2ddd3a1ecd",
          "size": 613
        },
        "tokenizer.json": {
          "digest": "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4",
          "size": 11422654
        },
        "tokenizer_config.json": {
          "digest": "4397cc477eb6d79715ccd2000accd6b3531928f30029665832fa1b255f24d2b9",
          "size": 5440
        },
        "vocab.json": {
          "digest": "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910",
          "size": 2776833
        }
      }
    }
  }
}
WHEELS = [
  {
    "url": "https://files.pythonhosted.org/packages/5e/b1/9530d6bee606979d54501adcc767d958a38929827f11a524b0d93429d2ad/annotated_doc-0.0.7-py3-none-any.whl",
    "digest": "6bc31bbbec6dfaaedc1676dbc11dbda96fe22a2b5c400e9ebad113fec44a9dc6",
    "size": 5286
  },
  {
    "url": "https://files.pythonhosted.org/packages/99/91/8acff4f5e50511b911bbccb72b8628a49c68ce14148cd9f6431094859a90/annotated_types-0.8.0-py3-none-any.whl",
    "digest": "f072f4d804ea359e4eaf198b1af7a8b0943881a87f31bb764f8bf219bb9419e0",
    "size": 13427
  },
  {
    "url": "https://files.pythonhosted.org/packages/a9/16/7757fb84c819accc7d7e9af5291b261e4abb8627ee040f99e7d35ef2457a/anyio-4.16.0-py3-none-any.whl",
    "digest": "c66ae634e0b8228396b801741beb3294326d4b6102f7bba4041c0dfb58c29026",
    "size": 134521
  },
  {
    "url": "https://files.pythonhosted.org/packages/31/7d/164b7ffc8624fe9efb4221bf9af485d5c1e41b9ae118045d2b6dc5457d8b/click-8.5.1-py3-none-any.whl",
    "digest": "8bb5376d2006950386f8c6427613334a2acadc5f559cb80e638d00b4df957e37",
    "size": 126163
  },
  {
    "url": "https://files.pythonhosted.org/packages/98/67/9a25620cfe8714d1cbc824dfa137726f51c3f96907d03481d59dc4b9a826/filelock-4.7.0-py3-none-any.whl",
    "digest": "4683ff145006a0a568ae9ebcacedab5b7c36974ff1852beb8d24eb543b68769b",
    "size": 250968
  },
  {
    "url": "https://files.pythonhosted.org/packages/6c/c0/a98505f18594f1bce828bb159cec0fcf9860562f1a2c85913409fc8f3d9e/fsspec-2026.9.0-py3-none-any.whl",
    "digest": "8dd6e646e99ea382bd85f97a45e6b526a442d79423a7dc673f1e2756d05fcb5f",
    "size": 221738
  },
  {
    "url": "https://files.pythonhosted.org/packages/04/4b/29cac41a4d98d144bf5f6d33995617b185d14b22401f75ca86f384e87ff1/h11-0.16.0-py3-none-any.whl",
    "digest": "63cf8bbe7522de3bf65932fda1d9c2772064ffb3dae62d55932da54b31cb6c86",
    "size": 37515
  },
  {
    "url": "https://files.pythonhosted.org/packages/9a/81/e58d9a7790b05d6a8cbcc542780ebef1683595b67a7be077454693d609e8/hf_xet-1.8.2-cp38-abi3-macosx_11_0_arm64.whl",
    "digest": "64917f32e5e92494afec745d5cdaddf0cd9a3dbb7939eeb1b223c5a5e108457e",
    "size": 3721200
  },
  {
    "url": "https://files.pythonhosted.org/packages/3a/99/f09b0debe5548a1c72bda118309d664b281d463670d7afc54094e21784ab/httpcore2-2.18.1-py3-none-any.whl",
    "digest": "7efa2a2bb6ee1c499859276252e65083b7ac434f9781a96c9a6d7178b9eec252",
    "size": 87299
  },
  {
    "url": "https://files.pythonhosted.org/packages/ec/bc/be583006efe6a5bd50d64d3bbbea90d2bd42a5541868eda4d13359e17d18/httpx2-2.18.1-py3-none-any.whl",
    "digest": "72412b3d2491b60287ed0d261b197e3b1b884212a2054925cc486a8f3d878372",
    "size": 99428
  },
  {
    "url": "https://files.pythonhosted.org/packages/3f/46/7eaf352186f0255785a32016ea418f1f8a835b660a91c2cf14af70474ed5/huggingface_hub-2.8.0-py3-none-any.whl",
    "digest": "e70940e7dda7b2c49d5bfe521d380501322ba9b96c33745318ffd902793c5ad6",
    "size": 874943
  },
  {
    "url": "https://files.pythonhosted.org/packages/30/a7/caf58945e4b58d65a2e1600a58874c054186ed409c4ea39de423a0862dcb/idna-3.22-py3-none-any.whl",
    "digest": "31a31af1332d71003834bba75d6ace36b5c68932a27e803d745d3fb0e78988e4",
    "size": 70668
  },
  {
    "url": "https://files.pythonhosted.org/packages/62/a1/3d680cbfd5f4b8f15abc1d571870c5fc3e594bb582bc3b64ea099db13e56/jinja2-3.1.6-py3-none-any.whl",
    "digest": "85ece4451f492d0c13c5dd7c13a64681a86afae63a5f347908daf103ce6d2f67",
    "size": 134899
  },
  {
    "url": "https://files.pythonhosted.org/packages/28/7c/0dde179082c3e9ebb5b6fb12bdf2542686477859c0fb8614c40edbe97cd6/kernels-0.19.3-cp310-abi3-macosx_11_0_arm64.whl",
    "digest": "8f2bcbc0bae608f8b768fbccf95c5ecdb083c13fc5146a83d3df6f2a08048b38",
    "size": 2283067
  },
  {
    "url": "https://files.pythonhosted.org/packages/18/9e/fe8e0e95757f448e97099819bdfcd0efeea28b85abb4944c13fa9165fe16/markdown_it_py-4.4.0-py3-none-any.whl",
    "digest": "54aabf22be5c222fb6267aa11bed4c616658c7cee1ba0dc9bd87a1e3258395ad",
    "size": 100181
  },
  {
    "url": "https://files.pythonhosted.org/packages/a2/f0/d6613774d86fbf6d145751d43c59875e47a6f9f17daee0aef173bd36d90e/markupsafe-3.0.4-cp312-cp312-macosx_11_0_arm64.whl",
    "digest": "0930db9bdc62d22944e10b066448bb65dc9abe9112880c7cab8da54db4284d5f",
    "size": 12050
  },
  {
    "url": "https://files.pythonhosted.org/packages/b3/38/89ba8ad64ae25be8de66a6d463314cf1eb366222074cfda9ee839c56a4b4/mdurl-0.1.2-py3-none-any.whl",
    "digest": "84008a41e51615a49fc9966191ff91509e3c40b939176e643fd50a5c2196b8f8",
    "size": 9979
  },
  {
    "url": "https://files.pythonhosted.org/packages/38/f7/5664e13821491559c953494e6705c818203d6880d713a0c22e12bead9564/mlx-0.32.2-cp312-cp312-macosx_14_0_arm64.whl",
    "digest": "77217798a2b036bae9f213b851d4cde4581893787c9964458b7d471f86036bd6",
    "size": 619370
  },
  {
    "url": "https://files.pythonhosted.org/packages/d1/4f/000eefdeb41388782b47e7f39904cf2d9e7e49a60df5e172097c358dba8e/mlx_lm-0.32.2-py3-none-any.whl",
    "digest": "5c0991248cfff5872503d74f466d2532dd8cb7fb3670cb9be7a06d7305dadc04",
    "size": 546040
  },
  {
    "url": "https://files.pythonhosted.org/packages/f7/ab/ba1952908c5d2a5070cf1cfbfea0161c4751ea62299e2776819810917483/mlx_metal-0.32.2-py3-none-macosx_14_0_arm64.whl",
    "digest": "3825fff379dbc107dd3413e564a06caeaa24819910ec49c0439e454c06a1b9b8",
    "size": 42516623
  },
  {
    "url": "https://files.pythonhosted.org/packages/8a/92/6de34324a266b73c04ba977db5864b9016500076b26f09078a565f527d34/numpy-2.5.5-cp312-cp312-macosx_14_0_arm64.whl",
    "digest": "a3856a97e48ed8371c680fb04120b99fbcc29f2076ebe6dc3deb34f77947c5ca",
    "size": 5513680
  },
  {
    "url": "https://files.pythonhosted.org/packages/ba/7b/5504f91c9c2733f693d7759e50ede5d27119d4da7e5836c46d3b5ff81d56/packaging-26.4-py3-none-any.whl",
    "digest": "81383611a09c1bc0b08b76e0fd5829d7c6824c65b27a6aee339da133f4233ea2",
    "size": 140049
  },
  {
    "url": "https://files.pythonhosted.org/packages/ec/5e/92e4f253cdc5a3c5ff1ddddef8342294480e75d7fd36cf3b0329ee21fa67/protobuf-7.37.1-cp310-abi3-macosx_10_9_universal2.whl",
    "digest": "e68478a816f168492354ee05fea56fd114ecf3d19014a9e8bd2afb15ecb82713",
    "size": 486514
  },
  {
    "url": "https://files.pythonhosted.org/packages/8a/8c/824a686c4ba815ddb0722f9e66272088bccd4e1ae1d2f7015375e4a4fc7f/pydantic-2.14.4-py3-none-any.whl",
    "digest": "653a2ad9f6d8858529c77c72717d0ea991d6c6837fe683246b2f4b2bbfc3fadc",
    "size": 494865
  },
  {
    "url": "https://files.pythonhosted.org/packages/9f/6f/4e172894c2a4ca3bacd6c5f823ea5576df25eafe7593ffeb3576895b92aa/pydantic_core-2.50.5-cp312-cp312-macosx_11_0_arm64.whl",
    "digest": "a9bcf23628860d5a90cacdc188ee3b7d0547a38eb985214f03e7002a6ca0e558",
    "size": 2111013
  },
  {
    "url": "https://files.pythonhosted.org/packages/1e/69/7571ad1e4f4bc84a53d917d18e4cf0b75c2c71b2ee5baeb44637a91c47f6/pygments-2.21.1-py3-none-any.whl",
    "digest": "25abec17e464ad42ce80606a0f2f9d9097c59868e168ec41f28620c1d74f15e6",
    "size": 1256096
  },
  {
    "url": "https://files.pythonhosted.org/packages/b1/7a/7f92e1d4288a0b20e2657a2438b3d1df8a07bc3c65dc16eed469a0e7bf7e/pyyaml-6.0.5-cp312-cp312-macosx_11_0_arm64.whl",
    "digest": "33484b3c959ab405a3b120f664b0d8eb6aeae302b4e3fe3eab0e558d9eac7b5c",
    "size": 180072
  },
  {
    "url": "https://files.pythonhosted.org/packages/3e/f5/ca5e1e422df2972f95df363dd073fa1a2548fa015a8c4ea39b9fd1b134b7/regex-2026.12.19-cp312-cp312-macosx_11_0_arm64.whl",
    "digest": "8720ddeef8f3565e3d65b56f02c4d880d561160c3af0e33ca4d0243cf4170365",
    "size": 301145
  },
  {
    "url": "https://files.pythonhosted.org/packages/82/3b/64d4899d73f91ba49a8c18a8ff3f0ea8f1c1d75481760df8c68ef5235bf5/rich-15.0.0-py3-none-any.whl",
    "digest": "33bd4ef74232fb73fe9279a257718407f169c09b78a87ad3d296f548e27de0bb",
    "size": 310654
  },
  {
    "url": "https://files.pythonhosted.org/packages/f5/b1/fa7c600e7dceae12e9606c7578cbc9ff1e1ed55844883ee5c92205e86226/safetensors-0.8.0-cp310-abi3-macosx_11_0_arm64.whl",
    "digest": "c80201d22cbf405b80647a60ada77bba06c8fba2da2743ba1e89cdcc39a81f25",
    "size": 484562
  },
  {
    "url": "https://files.pythonhosted.org/packages/f8/a9/8dbb891f51a80f1f47afa3d5336b165e269c4fa87f47b7fba6fc34a4a6a0/sentencepiece-0.2.3-cp312-cp312-macosx_11_0_arm64.whl",
    "digest": "9b39b16b889c9d3be4f00f1a0a4283ee81ad8af745d48023e5ab18c724019c08",
    "size": 1426879
  },
  {
    "url": "https://files.pythonhosted.org/packages/e0/f9/0595336914c5619e5f28a1fb793285925a8cd4b432c9da0a987836c7f822/shellingham-1.5.4-py2.py3-none-any.whl",
    "digest": "7ecfff8f2fd72616f7481040475a65b2bf8af90a56c89140852d1120324e8686",
    "size": 9755
  },
  {
    "url": "https://files.pythonhosted.org/packages/b2/72/01e49f032bb346e5aaf06c10c74fe8aeec847173adbadd66eb7c53054bf2/tokenizers-0.23.3-cp310-abi3-macosx_11_0_arm64.whl",
    "digest": "68649e97d5b43c44c031d8d848874a6eecae8f8fe40ea989aa777a5a83aca716",
    "size": 3101381
  },
  {
    "url": "https://files.pythonhosted.org/packages/c3/49/6b0a22e69c844c0b18cb66c206bdd791693d0cf845badc5f84e6448f2192/tomlkit-0.15.3-py3-none-any.whl",
    "digest": "a83ce6de3b648e68dd9b50aabadad749ba823eb58b1d026f3c0a283c4767a9c1",
    "size": 55467
  },
  {
    "url": "https://files.pythonhosted.org/packages/62/3b/1be88874b4a3ba59026e1eb28bf3a1e9b56641162e86cbfd38baeb3282d9/tqdm-4.70.2-py3-none-any.whl",
    "digest": "5420da0446299e28e4ffacbf567e78f76c304202c830ce2d8333284137ec592e",
    "size": 80326
  },
  {
    "url": "https://files.pythonhosted.org/packages/07/b3/ddfec4c96dec0665e71b5d3df9137959e934888d392fa491532b90e8ba12/transformers-5.27.1-py3-none-any.whl",
    "digest": "fa82934c056b7cbec8f5db14b2a9ed6ea80ca9e61594f35e434ce208ed5f3ca8",
    "size": 14024846
  },
  {
    "url": "https://files.pythonhosted.org/packages/51/e9/3a7820be2bb0fe53b6bc9c3be26d3d1158004e4c3ab953aa6840b955b1e9/truststore-0.10.5-py3-none-any.whl",
    "digest": "9aaaedaefaf06d8b206278cf8b5012bc897f485a874503501e12d776df78951c",
    "size": 19017
  },
  {
    "url": "https://files.pythonhosted.org/packages/0b/83/931bcfca2b987c78713060d24dcd017f39584588d0a6e0caafff037a4089/typer-0.29.5-py3-none-any.whl",
    "digest": "4faa8363dddaf3637e17aa3c172ae6d8e036da07cf8956d405e9acaff78d737b",
    "size": 124255
  },
  {
    "url": "https://files.pythonhosted.org/packages/49/d3/b8441a820a491ddfc024b0b0cf0393375b75ea13866d9c66727e54c2fc80/typing_extensions-4.16.0-py3-none-any.whl",
    "digest": "481caa481374e813c1b176ada14e97f1f67a4539ce9cfeb3f350d78d6370c2e8",
    "size": 45571
  },
  {
    "url": "https://files.pythonhosted.org/packages/de/0c/ea2544850a7c135e15033a5c7a8e7211136184b7ae63e2239d557c2b3019/typing_inspection-0.4.5-py3-none-any.whl",
    "digest": "bc210535442b39e1bf2805e0c7a17dfd6a4ace760c84c7f7d16245d23a6b1c39",
    "size": 14874
  }
]

STAGE = Path.cwd()
DEST = STAGE.parent
MODEL = sys.argv[1]
ASSETS = Path(sys.argv[2]) if sys.argv[2] else None
RUNTIME = STAGE / "runtime"


def check(ok, message):
    if not ok:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def acquire(url, relative, size, expected):
    target = STAGE / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    check(not target.exists() and not target.is_symlink(), "Unexpected duplicate file.")
    if ASSETS:
        original = ASSETS / relative
        check(not original.parent.is_symlink() and not original.is_symlink()
              and original.is_file() and original.stat().st_size == size,
              f"Missing or incomplete file in Training Assets — {relative}")
        shutil.copyfile(original, target)
    else:
        subprocess.run(["/usr/bin/curl", "-q", "-fSL", "-#" if size > 1e8 else "-s",
                        "--proto", "=https", "--proto-redir", "=https", "--retry", "3",
                        "--connect-timeout", "20", "--max-time", "7200",
                        "--max-filesize", str(size), "--output", str(target), url], check=True)
    check(target.stat().st_size == size and digest(target) == expected,
          f"Verification failed for {target.name}. Check the source and try again.")
    return target


def unpack_runtime():
    print("Installing the verified runtime…", flush=True)
    # Omit pip and cached bytecode. Keep the CPython licence and standard library.
    original = STAGE / "python"
    for src in [original / "bin/python3.12", original / "lib/libpython3.12.dylib",
                *(original / "lib/python3.12").rglob("*")]:
        rel = src.relative_to(original)
        if "site-packages" in rel.parts or src.suffix == ".pyc" or src.is_dir():
            continue
        check(src.is_file() and not src.is_symlink(), "Unsafe interpreter archive.")
        target = RUNTIME / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, target)
        target.chmod(0o700 if src.stat().st_mode & 0o111 else 0o600)
    packages = RUNTIME / "lib/python3.12/site-packages"
    for i, wheel in enumerate(WHEELS, 1):
        name = wheel["url"].rsplit("/", 1)[1]
        print(f"Component {i} of {len(WHEELS)} · {name.split('-')[0]}", flush=True)
        archive = acquire(wheel["url"], name, wheel["size"], wheel["digest"])
        with zipfile.ZipFile(archive) as z:
            for entry in z.infolist():
                rel = Path(entry.filename)
                mode = entry.external_attr >> 16
                check(not rel.is_absolute() and ".." not in rel.parts and not stat.S_ISLNK(mode)
                      and not rel.name.endswith(".pth") and ".data/" not in entry.filename,
                      "Unsafe or unsupported wheel.")
                if entry.is_dir():
                    continue
                target = packages / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                with z.open(entry) as src, target.open("xb") as out:
                    shutil.copyfileobj(src, out, length=1024 * 1024)
                target.chmod(0o700 if mode & 0o111 else 0o600)
        archive.unlink()
    tree = hashlib.sha256()
    for path in sorted(RUNTIME.rglob("*"), key=lambda p: p.as_posix()):
        if path.is_file():
            tree.update(f"{digest(path)}  {path.relative_to(RUNTIME)}\n".encode("ascii"))
    check(tree.hexdigest() == PACK["runtime"], "Unexpected files in the training runtime.")


def activate(name):
    target = DEST / name
    check(not target.is_symlink() and (not target.exists() or target.is_dir()),
          "The existing training folder is unsafe. Move it aside and try again.")
    previous = STAGE / ("previous-" + name)
    if target.exists():
        target.rename(previous)
    try:
        (STAGE / name).rename(target)
    except BaseException:
        if previous.exists():
            previous.rename(target)
        raise


def install():
    check(DEST.name == PACK["version"] and MODEL in PACK["models"], "Unexpected training pack.")
    for p in (DEST, DEST.parent):
        check(p.owner() == STAGE.owner() and not p.stat().st_mode & 0o022,
              "The training folder must be private to your account.")
    model = PACK["models"][MODEL]
    minimum = 2_000_000_000 if MODEL == "qwen17" else 3_500_000_000
    check(shutil.disk_usage(STAGE).free > minimum, f"Free {minimum/1e9:g} GB before setup.")
    unpack_runtime()
    print("Checking Python and MLX on this Mac…", flush=True)
    env = dict(PATH="/usr/bin:/bin", HOME=str(STAGE), HF_HUB_OFFLINE="1",
               HF_HUB_DISABLE_TELEMETRY="1", TRANSFORMERS_OFFLINE="1")
    subprocess.run([str(RUNTIME / "bin/python3.12"), "-I", "-B", "-c",
                    "import mlx.core as mx, mlx_lm, mlx_lm.tuner.trainer; mx.eval(mx.ones((1,)))"],
                   env=env, check=True, timeout=180)
    for name, info in model["files"].items():
        print(f"Preparing {name}…", flush=True)
        acquire(model["url"] + name, f"{MODEL}/{name}", info["size"], info["digest"])
    activate("runtime")
    activate(MODEL)
    print("Ready. Reopen Tern and select this model under Fine-tuning.")


try:
    install()
except (OSError, ValueError, zipfile.BadZipFile, subprocess.SubprocessError) as exc:
    sys.exit(f"Setup stopped — {exc}\nCheck the connection and available space, then try again.")
PYTHON
