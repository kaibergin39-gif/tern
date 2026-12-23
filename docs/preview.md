## Tern 2.8 · Apple silicon preview

Use the new toolbar in **Write** for three heading levels, bold (⌘B), italics (⌘I), bulleted and numbered lists, and block quotes. Press Return on an empty list item to finish a list. Select a passage and choose **Clear formatting** to return it to plain paragraphs.

**Word, Markdown and PDF** retain the styles you apply in Tern. Word includes editable headings and lists. Markdown uses heading, list, quote and emphasis syntax. Plain text keeps the words and line breaks. Existing drafts open as before. Imports still bring in the text of a document.

**Save** (⌘S) writes the current draft body to Word (.docx), Markdown (.md), plain text (.txt) or PDF. The first save opens a format and file chooser. After that, Save updates that draft’s chosen file. **Save As** (⇧⌘S) changes the file or format. If the file changed or moved outside Tern, the app asks you to choose again.

Library autosave continues separately. Comments, draft titles, instructions, references and revision history stay out of saved files. Use a local folder if you want to avoid cloud sync. English proofreading starts with UK spelling. US, Canadian and Australian spelling are also available.

**Download Tern-2.8-Mac.zip** for the application, START-HERE.txt and the optional Prepare Training.command helper. Back up your existing Tern library before upgrading. Keep the old app if it contains your writing model.

- Writing requires an Apple silicon Mac with macOS 13.3 or later and a supported GGUF model.
- Training requires macOS 14 or later and at least 16 GB of memory. Try 1.7B first. The helper downloads a separate verified runtime and MLX model, or reads staged files for offline installation. The app has no hosted inference.
- Model weights are separate. No writing samples from users or trained weights are distributed.

**Experimental preview.** This ad hoc signed build has no Apple notarisation or Developer ID signing. macOS may block it. Keep security features enabled. The app, installer and 4-bit training path still need testing on a physical Mac. See the verification notes in the repository for the Linux tests and their limits.

Use Tern-2.8-Checksums.txt from this release to check these downloads. Independent builds can have different timestamps, signatures and hashes.
