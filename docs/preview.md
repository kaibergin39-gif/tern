## Tern 3.0 · Apple silicon preview

In **Project files**, choose **Attach files**, select a Word (.docx) or Markdown document and click the attachment to preview it. **Open in Write** creates an editable draft. **Continue in Write** resumes it later. **New copy** lets you start again from the attachment.

**Edit existing Word documents** — Click a picture to resize it, a footnote number to edit the note, or a cell to type. Tab and Shift-Tab move between cells. Return continues a nested list at its current depth. Open **Document details** to find pictures and notes.

**Upgrading from 2.9 or earlier** — Attach the original .docx again and open the new attachment in Write. Older drafts keep their existing edits. They lack the full Word package.

**Save As → Word (.docx)** updates a private copy of the original document. An unchanged draft saves byte for byte. Edited copies keep the original styles, media, page settings and other untouched parts. Save to a new filename and check the result in Word before replacing an original. Tern’s preview approximates page layout. Hidden, cropped or unsupported images may appear as placeholders. Use Word for precise page design, inserting objects and changing table structure.

**Before sharing** — Word copies retain original metadata, comments, tracked changes, hidden content, uncropped pictures and links. Review these in Word. PDF uses Tern’s layout and places notes at the end. Markdown and text simplify tables and omit images and footnotes.

**Save** (⌘S) writes the current draft body to Word (.docx), Markdown (.md), plain text (.txt) or PDF. The first save opens a format and file chooser. After that, Save updates that draft’s chosen file. **Save As** (⇧⌘S) changes the file or format. If the file changed or moved outside Tern, the app asks you to choose again.

Library autosave continues separately. Tern comments, draft titles, instructions, added references and Tern revision history stay in the app. Use a local folder if you want to avoid cloud sync. English proofreading starts with UK spelling. US, Canadian and Australian spelling are also available.

**Download Tern-3.0-Mac.zip** for the application, START-HERE.txt and the optional Prepare Training.command helper. Back up your existing Tern library before upgrading. Keep the old app if it contains your writing model.

- Writing requires an Apple silicon Mac with macOS 13.3 or later and a supported GGUF model.
- Training requires macOS 14 or later and at least 16 GB of memory. Try 1.7B first. The helper downloads a separate verified runtime and MLX model, or reads staged files for offline installation. The app has no hosted inference.
- Model weights are separate. No writing samples from users or trained weights are distributed.

**Experimental preview.** This ad hoc signed build has no Apple notarisation or Developer ID signing. macOS may block it. Keep security features enabled. The app, installer and 4-bit training path still need testing on a physical Mac. See the verification notes in the repository for the Linux tests and their limits.

Use Tern-3.0-Checksums.txt from this release to check these downloads. Independent builds can have different timestamps, signatures and hashes.
