# Tern 3.1 verification

**Status — Apple silicon preview.** The app was assembled and tested on Linux x86-64. It has ad hoc code signatures. No Apple Developer ID signing or notarisation was performed. A native device test is required before calling this a production release.

## Results

| Check | Result | What was exercised |
| --- | --- | --- |
| Node 24 test suite | 301 passed, 0 skipped | Project imports, formatting, style range updates, proofreading, document generation, file destinations, project migration and ownership, import limits, backups, sample isolation, editorial safety, instructions, storage, per-draft adapter selection, held-out works, integrity and rollback |
| Python worker tests | 6 passed, 0 skipped | Mask boundaries, example size and input checks, pressure guard, restricted paths, real 4-bit MLX updates and adapter reload on a small synthetic Qwen3 |
| Appearance | Passed | Linux Electron with System, Light and Dark. Checked Settings, View menu, four cold starts, project chooser, editing and caret persistence, Word text contrast, tables, notes, images and an identical unchanged Word save. Nine PDF pages rendered identically in light and dark. Also inspected setup, instruction editing, review and training. |
| Update checks | Passed | Queried GitHub on demand from a simulated 2.9 installation, downloaded the real 3.0 ZIP, verified the checksum, compared all bytes and reused the saved ZIP. Synthetic tests cover release ordering, approved hosts, size caps, digest errors, failure cleanup, conflicting filenames and cancellation. The packaged Electron interface was checked at 960 × 620 with stubbed HTTPS and Finder, including cancellation, corrupt-file recovery, retry and draft preservation. The macOS quarantine step and Finder handoff need a native device test. |
| Offline English proofreading | Passed | Linux Electron with the bundled Harper worker. Checked selected text and a complete draft, all three suggestion categories, spelling preference, applying or skipping edits, comment anchors, undo and redo. Worker tests also covered Unicode spans, long documents, cancellation and all four dialects. |
| Word document preservation | Passed | A synthetic illustrated .docx kept its exact bytes on an untouched save. Edited a footnote, prose, nested item and table cell, resized the image and compared the uncompressed parts. Checked undo, redo, moving the source, external conflicts, relaunch, attachment removal and cleanup. LibreOffice, python-docx and Pandoc independently opened the edited document. |
| Word safeguards | Passed | Corrupt snapshot recovery, link refusal, active content rejection, cropped and hidden picture placeholders, ambiguous edits, signed packages, original image bytes, note positions and multi-paragraph notes with line breaks. |
| Editable document imports | Passed | Linux Electron with native file dialogs stubbed. Imported Word and Markdown into the same project, previewed, edited and reopened the same drafts. Checked separate copies, all four save formats, plain references, prompt isolation, removing a linked draft, legacy attachments and unchanged original bytes. Verified the preview and editor computed font, size, colour, alignment, indentation and spacing against independent Word XML. |
| Rich text editing | Passed | Linux Electron with native file choices stubbed. Checked typing, inline emphasis, six heading levels, quotes, list continuation and exit, clearing, undo and redo, proofreading styled words and reopening the draft. Verified a format-only change updates the Save indicator, Markdown syntax, Word styles, numbering and PDF list markers. |
| Save and Save As | Passed | Linux Electron with native file choices stubbed. Opened all four real formats in Tern’s importer. Verified the current draft body, exclusion of comments, cancellation, per-draft destinations across reload, repeat saves, external changes and a 960 × 620 window. Node tests cover links, errors, changed files, cleanup and concurrent access. |
| PDF printing | Passed | Separate Electron printing view. Checked images, table content, nested lists, notes at the end, remote image rejection, page boundaries, markup handling, two different files in succession, cleanup and absence of file paths in the document. |
| Project workspace | Passed | Linux Electron with the native file chooser stubbed. Created two projects, imported a Markdown file, checked duplicate handling, attached an excerpt, checked prompt isolation and saved model and instruction choices after reload. Moved files and drafts, renamed and deleted projects, checked original file contents and separate training documents. |
| Desktop writing and revisions | Passed | Real Qwen3 4B GGUF on Linux. Upgraded a V1 library, rewrote the second occurrence of a bold passage, checked anchored comments and emphasis, reloaded and saved the draft to plain text. The 1.7B generation, editorial review and V2 Markdown upgrade runs were checked in 2.6. |
| Desktop training interface | Passed | Linux Electron, real renderer and host IPC, real persistence, fixture model process. Exercised blind voting, saving a version, selecting it independently of instructions across drafts, reload, review and switching back to a base model. |
| npm audit | No known advisories reported | Checked both the production dependencies alone and the full npm graph including the editor build tools. |
| Mac ZIP | Passed structural checks | Verified 25 arm64 Mach-O ad hoc signatures, signed resources, ZIP integrity, helper permissions, bundle ID and version. Compared 99 packaged files with source. No model or user library is in the archive. |

All tests used synthetic or fictional material. The Linux Electron runs used the headless test runner with OS sandboxing disabled for that process. The build keeps renderer sandboxing, context isolation, no Node bridge beyond the explicit preload methods, a restrictive content security policy, and denied renderer networking. OS isolation still needs verification on macOS. No test establishes absence of security issues.

## Model and efficiency checks

A 399,810-character synthetic manuscript used 1,967 styled paragraphs and 5,146 emphasis ranges. All 70,226 words matched after extraction from Word with python-docx, Markdown with Pandoc CommonMark and 195 PDF pages with pdftotext, excluding generated list markers. The checks included inspecting styles in Word XML and a rendered PDF page. Both the Word and Markdown importers recovered the full text, 1,967 paragraph styles and 5,146 emphasis ranges from these exports. After an insertion, both formats saved and reopened with the same edited text and formatting ranges. Independent python-docx and Pandoc files were also tested. Apple Pages and Microsoft Word still need a native display check.

In a previous Linux test with synthetic prose, the proofreader found a typo near the end of 399,938 characters in about 7.3 seconds. A separate 400,000-character document test recovered the manuscript in Word format using python-docx. All 82,464 words matched pdftotext extraction across 150 PDF pages. These are individual checks on Linux. Results on macOS may differ.

The small numerical test was rerun for 3.1. Full-size worker experiments, runtime inspection and load measurements below were performed during development of 2.5. The training worker and pinned assets are unchanged.

- The installer checks covered the pinned runtime and 40 distribution wheel hashes and reconstructed the Apple silicon runtime files on Linux. Prompt token sequences matched the two pinned Qwen3 templates for three conversation structures each.

- The small 4-bit worker test made actual gradient updates, stored only the adapter configuration and weights, reloaded them and exercised batch inference. The test confirmed the frozen base remained unchanged.
- The full-size pinned Qwen3 1.7B checkpoint was verified. Its 4-bit CPU run was stopped during the first memory rehearsal because the Linux numerical implementation was too slow. A separate Linux test expanded that same checkpoint into floating-point weights and used CPU BLAS. The worker's LoRA routines completed six updates, checked a separate passage, saved a roughly 5 MB adapter, reloaded it and generated new text. The one very short sample differed by one word. This demonstrates the mechanics only. The expanded CPU path is outside the shipped app.
- A background passage-preparation check on 20 generated works totalling 7.9 million characters took about 0.9 seconds in one run. A 50 ms timer fired 17 times while the worker ran. The UI stress check used 4,000 candidate passages. These checks cover text processing, not Apple silicon training speed.
- The application serialises model work and releases the GGUF engine before launching MLX. The MLX worker checks the longest example before updating, watches memory pressure, and limits its allocation budget. Pausing keeps the process resident. For a memory problem, stop the job. The app may still encounter operating-system memory limits.

## Required Mac checks

- On macOS, toggle the system appearance with Tern open. Confirm System tracks changes and fixed Light or Dark stays selected. Check the native title bar and menus and compare a printed PDF.
- Check for updates from both Settings and the Tern menu. Verify the download in Finder, confirm the ZIP has a quarantine attribute, leave it in place and follow normal macOS installation checks.

1. On a clean Apple silicon Mac, verify the ZIP checksum and inspect the app with macOS codesign and Gatekeeper. Try a new library and a backed-up 2.6 library. Confirm My writing contains prior drafts and each draft retains its model and instructions. Quit completely, relaunch and switch projects. Test native file chooser cancellation, replacement prompts and shortcuts. Check the Word document in Pages or Word and the PDF in Preview. Test the checker with Wi-Fi off.
2. On macOS 14 or newer, run the helper as a normal user. Check the online path and a staged offline transfer. Verify that missing or modified files prevent loading.
3. Disconnect the network and train 1.7B on disposable works. Monitor peak unified memory, swap, thermal pressure, battery behaviour, time per step and storage. Verify pause, resume, stop, application exit, restart and cleanup after interruption.
4. Read the anonymous samples, record constraint misses, compare with the base setup and save a version. Choose it on one draft, use a different model on another and verify independent writing, review, rollback and deletion. Check source deletion and the local erase command.
5. Test 4B separately. No full-size 4B training, Mac Metal performance, reliable duration estimate, or quality benefit has been established. Test on varied held-out briefs before using the results for important work.

## Reproduction

Run npm ci with the options in the README and then npm test. With the verified MLX Python environment, run the following from the source directory.

```sh
python3 -I -B test/worker_test.py
electron scripts/import-edit-test.cjs
electron scripts/formatting-test.cjs
electron scripts/draft-tools-test.cjs
electron scripts/pdf-desktop-test.cjs
electron scripts/project-desktop-test.cjs
electron scripts/training-desktop-test.cjs
electron scripts/layer-desktop-test.cjs /path/to/Qwen3-1.7B-Q4_K_M.gguf
electron scripts/instruction-test.cjs /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
electron scripts/revision-test.cjs /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
```

The Python suite explicitly skips the numerical test if its runtime is unavailable. Use a disposable library for device testing. The desktop scripts create temporary libraries under a test-run directory.
