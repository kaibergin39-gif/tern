## Tern 3.1 · Apple silicon preview

### Dark mode

Tern follows your Mac by default. Choose **View → Appearance → Dark** while writing, or use **Settings → Appearance**. The change takes effect immediately and is remembered across launches. Your document colours, images and exported files stay unchanged.

### Get future updates inside Tern

Install this version from the Mac ZIP. Next time, choose **Tern → Check for Updates…** or **Settings → App updates**. Tern contacts GitHub only on request. It sends no writing or model data.

If a newer version is available, choose **Download update**. Tern checks the full ZIP against GitHub’s SHA-256 digest and can reuse a verified download. Click **Show in Finder**, quit Tern, open the ZIP and drag Tern.app into Applications to replace the old app. Back up the library before updating. Keep the old app if you use a model bundled inside it.

**Download Tern-3.1-Mac.zip** for the application, START-HERE.txt and the optional Prepare Training.command helper. Back up your existing Tern library before upgrading. Keep the old app if it contains your writing model.

- Writing requires an Apple silicon Mac with macOS 13.3 or later and a supported GGUF model.
- Training requires macOS 14 or later and at least 16 GB of memory. Try 1.7B first. The helper downloads a separate verified runtime and MLX model, or reads staged files for offline installation. The app has no hosted inference.
- Model weights are separate. No writing samples from users or trained weights are distributed.

**Experimental preview.** This ad hoc signed build has no Apple notarisation or Developer ID signing. macOS may block it. Keep security features enabled. The app, installer and 4-bit training path still need testing on a physical Mac. See the verification notes in the repository for the Linux tests and their limits.

Use Tern-3.1-Checksums.txt from this release to check these downloads. Independent builds can have different timestamps, signatures and hashes.
