## Tern 2.6 · Apple silicon preview

Open the app to continue your last draft, pick another project or start a new one. **Project files** keeps drafts and local text copies of your documents together. Choose excerpts to add to a draft. Attachments stay out of automatic prompt retrieval and training.

**Instructions** creates reusable writing rules. **Fine-tuning** can use a separate collection of finished writing and saves named versions. **Write** lets you choose any available model and saved instruction set independently per draft. Saving a trained version leaves existing drafts unchanged.

Older drafts migrate into **My writing**. Back up the entire Tern data folder first. Avoid opening a migrated library with an older release.

**Download Tern-2.6-Mac.zip** for the application, START-HERE.txt and the optional Prepare Training.command helper. Back up your existing Tern library before upgrading. Keep the old app if it contains your writing model.

- Writing requires an Apple silicon Mac with macOS 13.3 or later and a supported GGUF model.
- Training requires macOS 14 or later and at least 16 GB of memory. Try 1.7B first. The helper downloads a separate verified runtime and MLX model, or reads staged files for offline installation. The app has no hosted inference.
- Model weights are separate. No writing samples from users or trained weights are distributed.

**Experimental preview.** This ad hoc signed build has no Apple notarisation or Developer ID signing. macOS may block it. Keep security features enabled. The app, installer and 4-bit training path still need testing on a physical Mac. See the verification notes in the repository for the Linux tests and their limits.

Use Tern-2.6-Checksums.txt from this release to check these downloads. Independent builds can have different timestamps, signatures and hashes.
