# Tern 2.5 verification

**Status — Apple silicon preview.** The app was assembled and tested on Linux x86-64. It has ad hoc code signatures. No Apple Developer ID signing or notarisation was performed. A native device test is required before calling this a production release.

## Results

| Check | Result | What was exercised |
| --- | --- | --- |
| Node 24 test suite | 184 passed, 0 skipped | Import limits, reading, proposals, drafts, editorial safety, instructions, storage, adapter selection, held-out works, integrity and rollback |
| Python worker tests | 6 passed, 0 skipped | Mask boundaries, example size and input checks, pressure guard, restricted paths, real 4-bit MLX updates and adapter reload on a small synthetic Qwen3 |
| Desktop writing | Passed | Linux Electron with local Qwen3 1.7B GGUF generated a draft and ran editorial review. The app reopened the review and restored the original. |
| Desktop training interface | Passed | Linux Electron, real renderer and host IPC, real persistence, fixture model process. Four training steps, blind choices, activation, restart and switch-off. |
| Additional browser checks | Passed | Offline renderer with 39 fixture IPC interactions. Covered pause, stop, everyday comparison, copying warnings, deletion and narrow windows. |
| Installer components | Static and reconstruction checks passed | Verified the hashes of the pinned runtime and 40 distribution wheels. Reconstructed the Apple silicon runtime files on Linux. No macOS execution. |
| Prompt templates | Passed | Token sequences matched the two pinned Qwen3 templates for three conversation structures each. Checked target masking with multilingual passages. |
| npm audit | No known advisories reported after update | Updated fflate to 0.8.4 for GHSA-px8p-9vwx-vf98. This check covers the npm dependency graph only. |
| Mac ZIP | Passed structural checks | Verified 25 arm64 Mach-O ad hoc signatures, signed resources, ZIP integrity, helper permissions, bundle ID and version. Compared 70 packaged files with source. No model or user library is in the archive. |

All tests used synthetic or fictional material. The Linux Electron runs used the headless test runner with OS sandboxing disabled for that process. The build keeps renderer sandboxing, context isolation, no Node bridge beyond the explicit preload methods, a restrictive content security policy, and denied renderer networking. OS isolation still needs verification on macOS. No test establishes absence of security issues.

## Model and efficiency checks

- The small 4-bit worker test made actual gradient updates, stored only the adapter configuration and weights, reloaded them and exercised batch inference. The test confirmed the frozen base remained unchanged.
- The full-size pinned Qwen3 1.7B checkpoint was verified. Its 4-bit CPU run was stopped during the first memory rehearsal because the Linux numerical implementation was too slow. A separate Linux test expanded that same checkpoint into floating-point weights and used CPU BLAS. The worker's LoRA routines completed six updates, checked a separate passage, saved a roughly 5 MB adapter, reloaded it and generated new text. The one very short sample differed by one word. This demonstrates the mechanics only. The expanded CPU path is outside the shipped app.
- A background passage-preparation check on 20 generated works totalling 7.9 million characters took about 0.9 seconds in one run. A 50 ms timer fired 17 times while the worker ran. The UI stress check used 4,000 candidate passages. These checks cover text processing, not Apple silicon training speed.
- The application serialises model work and releases the GGUF engine before launching MLX. The MLX worker checks the longest example before updating, watches memory pressure, and limits its allocation budget. Pausing keeps the process resident. For a memory problem, stop the job. The app may still encounter operating-system memory limits.

## Required Mac checks

1. On a clean Apple silicon Mac, verify the ZIP checksum and inspect the app with macOS codesign and Gatekeeper. Try a new library and a backed-up 2.4 library. Confirm the original writing model is available.
2. On macOS 14 or newer, run the helper as a normal user. Check the online path and a staged offline transfer. Verify that missing or modified files prevent loading.
3. Disconnect the network and train 1.7B on disposable works. Monitor peak unified memory, swap, thermal pressure, battery behaviour, time per step and storage. Verify pause, resume, stop, application exit, restart and cleanup after interruption.
4. Read the anonymous samples, record constraint misses, compare the ordinary configuration and try activation, writing, review, rollback and deletion. Check source deletion and the local erase command.
5. Test 4B separately. No full-size 4B training, Mac Metal performance, reliable duration estimate, or quality benefit has been established. Test on varied held-out briefs before using the results for important work.

## Reproduction

Run npm ci with the options in the README and then npm test. With the verified MLX Python environment, run the following from the source directory.

```sh
python3 -I -B test/worker_test.py
electron scripts/training-desktop-test.cjs
electron scripts/layer-desktop-test.cjs /path/to/Qwen3-1.7B-Q4_K_M.gguf
```

The Python suite explicitly skips the numerical test if its runtime is unavailable. Use a disposable library for device testing. The desktop scripts create temporary libraries under a test-run directory.
