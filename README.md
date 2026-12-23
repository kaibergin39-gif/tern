# Tern

An offline writing studio for Apple silicon. **Tern 3.1** adds dark mode and a way to check for updates inside the app. Write and edit Word and Markdown documents with or without a local model. Build your own instructions, optionally train a local model and choose either or both for each draft.

**Release status** — This is an ad hoc signed test build. Native Mac launch, the optional installer and Metal performance on a 16 GB Air still need device verification. No Apple notarisation or Developer ID signing is included. See [getting started](START-HERE.txt) and [verification notes](docs/verification.md).

[Download options](https://github.com/kaibergin39-gif/tern/releases) · [First-run instructions](START-HERE.txt) · [Training and test results](docs/verification.md)

## Choose your appearance

Tern follows your Mac by default. Choose **View → Appearance → Dark** to switch while writing, or choose **System**, **Light** or **Dark** in **Settings → Appearance**. The choice applies to every project and survives a restart. Changing themes keeps the current draft, selection and undo history in place. Tern lightens dark text colours in imported Word documents on screen. Original image colours and document exports stay the same.

![Tern in dark mode with an illustrated Word document, writing panel and formatting toolbar](docs/dark-mode.png)

## Update Tern

Install this preview once from [GitHub Releases](https://github.com/kaibergin39-gif/tern/releases). For later updates use **Tern → Check for Updates…** or **Settings → App updates → Check for updates**. [See the controls in Settings](docs/appearance-and-updates.png).

1. Choose **Download update** if a newer Mac preview is available. Tern checks its size and SHA-256 against the publisher’s release on GitHub. It can reuse a matching verified ZIP already in Downloads.
2. Choose **Show in Finder**. Quit Tern, open the ZIP and drag Tern.app into Applications. Choose **Replace** when ready. Keep macOS security checks enabled.
3. Reopen Tern. Your projects, writing, settings and separately installed models stay in the local library. Back up the entire data folder before upgrading. Keep the old app if your only copy of a model lives inside it.

The updater contacts GitHub only on request. The check sends no writing, library data or model information. An update downloads a full application ZIP and leaves installation to you. Checksums check the downloaded bytes against the release. They provide no independent verification of the publisher. This preview uses ad hoc signing and has no Apple notarisation.

## Start a writing project

Open Tern and choose **Create project**. On your next launch, **Continue** reopens the last draft. **View project** takes you to its files. You can also start a new project or reopen another one. Click the project name in the sidebar to switch at any time.

![Tern's project chooser with two fictional projects](docs/project-chooser.png)

- **Project files** holds the drafts and attached documents for the current project. Use **New draft** or **Attach files**. The **…** menus let you rename, move, export or remove an item. The project menu offers rename and delete. Deleting a project removes its drafts, comments, revisions and attached copies. Check your backups first.
- **Use as reference** lets you select a passage from a file for an existing draft. You can also use **Add reference** in the editor. Select text, choose **Add selection** and save the reference. Each draft can hold up to 2,200 characters of reference text.
- **Your originals stay untouched.** File changes in Finder do not sync. Moving or removing a file leaves excerpts already copied to drafts intact. Attachments never automatically become model context, instruction samples or training data.

[See the project dashboard](docs/project-files.png)

## Edit an existing document

1. In **Project files**, choose **Attach files** and select a Word (.docx) or Markdown (.md or .markdown) document.
2. Click the attached file to [preview it](docs/import-preview.png). **Open in Write** creates a separate draft. You can edit, proofread and comment on it immediately, even without a model.
3. Reopen the draft directly, or click the attachment and choose **Continue in Write**. **New copy** starts another draft from the original attachment. Moving the file or draft to another project breaks the shortcut. Each copy remains in its own project.
4. For a Word document, press **⇧⌘S** and save a new **Word (.docx)** copy. Check it in Word before replacing your original. Press **⌘S** to update the chosen copy.

**Upgrading from 2.9 or earlier** — Attach the original .docx again and open that new attachment in Write. Earlier imports lack the full Word file, so existing drafts keep their previous formatting and edits. Tern can recover Markdown formatting from older source attachments.

![A Word document in Write with a picture, footnote, timetable and multilevel checklist](docs/word-editing.png)

| In a Word draft | How to edit |
| --- | --- |
| Pictures | Click a supported image and set its width. Tern keeps the proportions and original resolution. |
| Tables | Click a cell and edit its text. Tab and Shift-Tab move between cells. |
| Footnotes | Click the small reference number, change the note and choose **Apply changes**. **Document details** also lists notes and pictures. |
| Nested lists | Edit text in place or press Return for another item at the same depth. Word retains its numbering definitions and list styles. |

**How Word saves work** — Tern stores a private snapshot of the whole .docx. Saving an untouched draft reproduces its original bytes. For an edited copy, Tern updates the affected Word XML and checks the resulting text, notes and object positions before writing. Untouched parts such as page settings, styles, headers, footers, pictures and relationships stay in the document. Save As keeps the source separate unless you explicitly choose to replace it.

**Before sharing** — The resulting .docx can still contain original Word comments, tracked changes, hidden content, uncropped pictures, external links and author metadata. Use Word’s document inspection tools if you need to remove sensitive information. Comments and review notes you add in Tern stay in the library.

**What to check in Word** — The editor approximates page layout, table styling, list markers and floating picture positions. Missing fonts use a local fallback. Embedded PNG, JPEG, GIF and WebP previews have size limits. Tern never downloads linked images. Unsupported, cropped or hidden pictures can appear as placeholders. Word retains their original data. Use Word for adding or moving objects, restructuring tables, complex fields and precise pagination. Some edits that would break protected content are blocked. Undo the structural change and edit a smaller passage. Verify complex documents in Word before relying on the result.

### Other supported formatting

| Source | What you can edit |
| --- | --- |
| Word | Six heading levels, bold, italics, underline, strikethrough, quotes, numbered and bulleted lists. Tern reads paragraph and character styles and common explicit font, size, colour, alignment, first-line indent and spacing settings. |
| Markdown | Six heading levels, setext headings, emphasis, strikethrough, simple inline emphasis tags, block quotes and lists. Markdown syntax and paragraph separators can change on save. |
| Plain text or PDF | Extracted text and line breaks. You can apply styles in Write. |

## Format your writing

![Tern's Write view with chapter headings, emphasis, a quote and two lists](docs/writing.png)

- **Headings** — Place the cursor on a line and choose a heading level from the paragraph menu (⌥⌘1–6). Choose Paragraph (⌥⌘0) to return to body text.
- **Emphasis** — Select a phrase and press ⌘B for bold, ⌘I for italics or ⌘U for underline. Use the toolbar for strikethrough. You can also switch a style on before you type. Press the same shortcut again to switch it off.
- **Lists and quotes** — Select several lines to turn them into a bulleted list, a numbered list or a block quote. In a list, press Return for another item. Press Return on an empty item to finish the list.
- **Clear formatting** — Select a passage and click the last button in the bar. Without a selection, this clears the current paragraph. Use ⌘Z to undo.

Tern autosaves the formatting with your draft. The local model and proofreader receive the underlying words without added markup. You can comment on styled text and restore both the text and its formatting after an AI revision.

## Proofread and save

You can write, check your text and save a document without downloading an AI model.

1. In **Write**, click **Proofread** or press **⌘;**. Highlight a passage first to check only that selection. Otherwise Tern checks the whole draft.
2. Review each spelling, grammar or punctuation suggestion in context. Pick an alternative if offered. Choose **Apply change** or **Skip**. Close the window whenever you like. Use **⌘Z** to undo an applied correction.
3. Choose **Save** (⌘S) and pick a format and location. Subsequent saves update that file. **Save As** (⇧⌘S or the arrow beside Save) chooses a new file for this draft. Each draft remembers its own choice across restarts.

| Format | Saved result |
| --- | --- |
| Word (.docx) | Updates the original Word package for new .docx imports. Other drafts export with editable headings, emphasis, lists and quotes. |
| Markdown (.md) | Headings, emphasis, simple lists and quotes. Word tables become text. Pictures and footnotes are omitted. |
| Plain text (.txt) | UTF-8 text and line breaks only |
| PDF (.pdf) | Tern’s A4 layout, supported pictures, simplified tables, nested lists and notes at the end |

![Review a suggested correction without changing the rest of the draft](docs/proofread.png)

[See the Save As menu](docs/save-as.png)

**Library and files.** Tern keeps autosaving in its private library. A small amber dot on Save marks edits since the last file save. Hover over Save to see the filename. Only explicit saves write to that file. If it moved or changed externally, Tern asks you to choose again. Edits made in other apps do not sync back. Deleting a draft forgets its destination and leaves the saved file on disk.

**What goes into the file.** All four formats contain the current draft body, including pending edits. The draft title suggests the filename. Include it in the body if it should appear on the page. Tern comments, added references, instructions and review history stay in the app. Imported Word metadata and annotations stay in Word copies. For PDF, split drafts with more than 20,000 line breaks. Choose an on-device folder if you want to avoid cloud sync.

**Existing Markdown drafts.** A draft with no toolbar formatting saves to Markdown exactly as typed. Once you apply styles, Tern generates Markdown from them and escapes literal Markdown characters to preserve what you see. Underline, strikethrough and overlapping emphasis may use inline HTML. Word-specific fonts and spacing are omitted. Word and PDF keep typed Markdown characters literal.

**Language.** The offline English checker uses [Harper](https://github.com/Automattic/harper) and a few local rules. Choose UK (default), US, Australian or Canadian spelling. Tern remembers the choice. A pass returns up to 100 suggestions. Select shorter passages for longer lists. Unbroken tokens of 40 or more characters are skipped. The checker can miss errors or flag deliberate dialogue, so you decide what to change.

## Choose what helps you write

You can start writing immediately. For local generation, open **Settings → Manage writing models** to import or download a supported GGUF and set the default for new projects. Installed models are reusable.

| Workspace | What you do there | What you can reuse |
| --- | --- | --- |
| **Instructions** | Choose **New set**, then **Generate instructions** from samples or **Edit Markdown** by hand. Review changes and approve the rules. | A named set of six editable Markdown files with optional example passages. |
| **Fine-tuning** | Start a separate training collection or select the samples of an existing instruction set. Review examples, train locally and compare results. | A named version of a model. Saving it leaves all drafts unchanged. |
| **Write** | Under **Ask Tern**, pick a **Writing model** and **Saved instructions** independently. Choose **None** for no personal rules. | Both selections stay with that draft. A new blank draft in the same project starts with the current draft’s choices. |

For example, use the same fiction instructions with Qwen3 1.7B on one draft and a fine-tuned version on another. Changing the model on one draft leaves the other alone. Saved sets and trained versions are available across projects. An approved edit to a shared set affects future requests in every draft using it. To keep rules independent, create a separate set.

## The AI architecture

![How Tern learns a voice, assembles prompts, trains optional adapters and returns edits to the writer](docs/tern-architecture.png)

**Voice setup** reads your documents separately from the writing loop. Tern measures patterns, asks the model for evidence, checks proposed rules against the source, then offers six Markdown files for approval. Shared craft, personal voice and the current creative direction form the drafting context.

**Writing and training** follow different paths. The loops are bounded by the app. A model can propose a rule or replacement. The host checks evidence and edit ranges. Only the writer can publish an instruction change, select a trained version for a draft or keep the proposed prose. A draft never enters a training run automatically. [Open the scalable diagram](docs/tern-architecture.svg) · [Diagram source](docs/architecture.py)

## Optional voice training

Use Apple silicon with **macOS 14 or newer and at least 16 GB of memory**. Writing without training supports macOS 13.3 or newer. The archive includes the local inference engine and installer. Model weights are acquired separately.

1. For a first experiment use Qwen3 1.7B. You can train without first creating instructions. Back up your work before testing a new version.
2. Quit Tern and run **Prepare Training.command** from the verified ZIP. Choose 1 for the 1.7B MLX pack or 2 for 4B Instruct 2507. The helper installs pinned Python, MLX and a compatible 4-bit checkpoint in your user account without administrator privileges. Allow around 5 GB free for preparation and training. A GGUF writing file cannot be used directly for MLX training.
3. Reopen Tern and choose **Fine-tuning**. Create a training collection and add your documents, or choose existing voice samples. Use finished writing you own. Assign a complete work to **Check only**. Tern detects some duplicate versions. Check related works yourself and leave out revisions, sensitive details, quotations and generated text.
4. Review the exact targets and editable practice briefs. A preceding passage may appear as context. Remove any unwanted text from the brief too. Approve 3–120 examples and 1–40 separate check examples. These are software limits. A handful of examples can overfit and may give no benefit.
5. Connect power, close memory-heavy apps and start. Pausing keeps the live session in memory. Stopping discards unfinished weights. The app closes the ordinary writing engine before running MLX. No cloud fallback is available.
6. Vote on three anonymous pairs and mark missed constraints separately. Both sides use the same MLX model revision, instructions, brief and sampling seed. Retrieval and editorial review stay off. One side uses the trial adapter. **Compare with base setup** runs an additional test with craft and editorial review. A voice sample source also supplies its instructions and enabled examples. The engines may differ in this second comparison.
7. Choose **Save version** and name it. Select it in **Write → Writing model** for the draft you want. Choose a base model there to switch back. **Fine-tuning → Versions** lets you inspect and remove saved versions. Switch any drafts using a version to a different model before deleting it.

**What is trained.** The app freezes a 4-bit Qwen3 checkpoint and learns rank-eight updates on the last four layers. Only the target passage and its closing turn contribute to the supervised loss. The worker checks the full 512-token pair limit, rehearses the longest pair, uses a batch size of one with gradient checkpointing, makes two passes over the training set and saves the best checkpoint by token-weighted validation loss. The check set helps choose the checkpoint. It does not measure general writing quality. The 1.7B and 4B packs have about 0.97 and 2.26 GB of weights respectively. These sizes do not predict peak memory.

**Safety and retention.** The host reads approved targets by content ID. The worker receives jobs through pipes in an isolated Python environment. It uses pinned model files and disallows remote model code. A 12-word match with a training passage in a tuned comparison can block saving. This heuristic can miss copied text. Read the results yourself. The adapter can encode private information. Store it as carefully as the original documents. Removing or disabling a source makes the version unavailable while the source differs. Delete affected versions and retrain to remove that source's influence. Local storage and backups are not encrypted by Tern.

**Offline installation.** For the base writer, transfer one of the GGUF files listed below. On another connected machine with Python 3.11+ and this repository, run the following command and transfer the entire resulting directory to the Mac. Open its helper next to the populated Training Assets folder. If that folder exists the helper reads only those files. Choose the same model on the Mac. Replace qwen17 with qwen4 or both as needed.

```sh
python3 scripts/stage-training.py qwen17 /path/to/transfer
```

Training files live under `~/Library/Application Support/Tern/Training Packs`. Learned versions are stored separately under `voice-adapters`. An interrupted trial is cleaned up on the next launch. Deleting a version removes the local weights, except for copies in system or user backups.

## Moving from 2.5 or earlier

Quit Tern and make a backup of the entire data folder shown in Settings, normally `~/Library/Application Support/Tern`. The app ID and library location stay the same. Avoid alternating between versions. For a rollback, quit Tern, save a copy of the newer library separately, restore your backup and open the older app. The first project migration preserves the previous studio.json as studio-v2.json. V1 upgrades also preserve studio-v1.json. These snapshots cover the library file only. Keep the full folder backup for your instructions, models and trained versions.

Existing drafts go into **My writing** with their comments, open reviews and last active draft. Tern copies the model and any active trained version associated with each voice into the corresponding drafts. Future selections are independent.

Keep your previous app if it contains an embedded GGUF. You can import the file from its Contents/Resources folder. If you previously installed the same model into the library using the file chooser or download, the small edition can reuse that copy.

Tern carries over existing enabled voice notes into the appropriate Markdown files once. Files with no corresponding notes start empty. This preserves existing preferences. Choose **Use starter text** in an empty file to propose a starting point. The setup process for a new voice begins with an empty set. When you revisit setup for an existing voice, the current files remain active while you work.

Tern enables craft and editorial review by default, including on existing drafts. Your saved prose and voice files stay in place. If you previously imported the **Tern Craft Foundation** into a personal voice, choose **None** for craft alone or turn off the shared craft switch to avoid repeating the same rules. A pending setup preview from an earlier version needs a new sample and approval.

## Write in three layers

The **Ask Tern** panel lets you control three layers alongside your choice of model. To start with craft alone, choose **None** under **Saved instructions** and leave creative direction blank.

1. **Writing craft** starts with 27 instructions for narrative prose from the six files in lib/craft. Click the label to see the Markdown. Edits to this layer apply to all drafts with craft on. Use the switch to omit it from just this draft. In File options, **Restore default craft file** proposes the packaged version for review.
2. **Saved instructions** selects one saved voice with its own six files and optional examples. The book button opens that set. Voice setup and rules suggested from editing affect personal files only. **None** keeps your creative direction and the craft switch available.
3. **Creative direction** stores the point of view, tense, tone and scene goals or constraints for just this draft. Leave any field blank. Use **Add reference** for names and facts. A one-off rewrite direction stays separate. The bookmark action lets you deliberately propose a personal rule from that request.

The current task and brief take priority, then the saved creative direction, personal instructions, shared craft and finally any examples. Facts, the requested editing scope and prose-only format apply throughout. For a live view of the first writing request use the eye beside the prompt. Turn off craft, select None under Saved instructions, clear the direction and switch off review for a plain one-pass comparison. Clear any unwanted reference text as well.

## Editorial review

This optional second local call runs after **New draft**, **Continue**, **Rewrite** and **Shorten**. Tern uses the same loaded model. No second set of weights is loaded. Expect extra time. Turn the switch off for a faster pass. Setup samples and the voice comparison intentionally use the first pass only.

The reviewer sees the writing request, relevant editing rules and the generated passage. It can propose up to four local replacements, limited to one on a very short suggestion. Tern checks each match on the first pass for a unique location, protects numeric details, rejects overlap and limits the total change. These checks are partial. Read the result for meaning, factual accuracy, tense, scope and voice.

- **Compare** shows the first pass and reviewed text when they differ. Try either version before **Keep changes**. The first pass is the initial model suggestion. **Restore original** returns to the manuscript and comments from before the open review began.
- The switch between versions covers the latest suggestion. If you edit inside the suggestion, Tern turns switching off to protect your words. Undo the manual edit to switch again. The open review and your current choice survive a restart. Closing the review ends that comparison.
- A clean result can have no changes. When the request cannot fit, model output is malformed or suggested edits cannot be safely used, the first pass is kept with a notice. **Stop** cancels the entire operation and leaves the existing text intact.

## Set up a voice in four steps

Open **Instructions** in the sidebar, choose or create a set and click **Generate instructions**. For an unfinished set, **Resume setup** returns you to that step. Click step names to move between available steps. The model you use to test the set is independent of the model on an existing draft.

1. **Set up.** Choose **Qwen3 4B Instruct** for detailed preferences on a 16 GB Apple silicon Mac or the smaller **Qwen3 1.7B**. Click **Check model** to verify its local file. With the smaller application package you can choose the exact file or download it once. A model change requires another voice test.
2. **Add writing.** Import documents or paste text. Start with a few finished pieces in the voice you want. Include complete openings and endings so Tern can see how you build an argument or close a scene. Select the pieces to use, choose **Deep reading** or **Quick scan**, then click **Analyse**.
3. **Review instructions.** Open a section and click a suggested rule to see the passages behind it. Keep, refine or switch off each suggestion. Use **Add rule** for a preference Tern missed. You can also edit the Markdown directly. Decide whether to include example passages in the writing prompt.
4. **Review voice.** Give Tern a new topic, generate a sample and check how it handles the opening, rhythm and point of view. Go back to refine a rule or change the selected pieces. Generate another sample after changes, or choose **Try again** for another take. **Approve voice** accepts this sample. **Save instructions** publishes all six files and your sample selection. Choose the saved set in Write. To continue the approved opening, tick **Start my draft with this sample** and choose **Save instructions & write**.

Click a step name to return to it. Moving between steps keeps the current sample and approval. Changing the model, writing, files, example setting or brief requires a fresh sample and approval. Switching models keeps the working instructions so you can test the same rules on both. If you have pending file edits, review them in Instructions before continuing.

### How Tern reads your writing

**Deep reading** is the default for new setups. It combines local measurements with a close reading by your chosen Qwen model. Tern splits the full text of the selected pieces into numbered passages and reads them in groups that fit the model. Each group gets three passes.

| Pass | What the model looks for |
| --- | --- |
| Language and rhythm | Diction, verbs, imagery, sentence shape, cadence, emphasis and point of view |
| Structure and pacing | How a piece opens, sequences events or ideas, turns, connects paragraphs, changes pace, echoes an earlier detail and ends |
| Voice, punctuation and editing | Register, emotional distance, pauses, sentence endings, speech and attribution, what to preserve and what to cut |

When several long pieces are selected, Tern also compares passages across pairs or trios of pieces. Qwen links each proposed rule to one or two passages. In a separate editorial check, Qwen compares shortlisted suggestions for each feature against the cited text. It can narrow a rule, choose a better supported one or reject it. Tern checks that citations point to real text, filters near duplicates and groups the surviving suggestions into the six files. A real passage can still be misinterpreted. Check that the advice fits your writing beyond that example.

**Long documents can take minutes or hours.** Keep Tern open. The progress screen shows the current pass, elapsed time and number of possible rules. Use **Pause after this pass** to release the model from memory, then **Resume reading** to continue. Closing Tern or cancelling a reading discards its unfinished work. Your previous approved voice stays active. To try the workflow first, start with a short piece or use **Quick scan**. This option uses local measurements alone to find patterns such as sentence length, changes in paragraph pace, punctuation, opening cues and dialogue marks. It samples several areas of long documents. You can still refine the rules and generate a sample with Qwen.

The analysis is designed for **English prose**. Generated rules are in English. A number of cues depend on English words, punctuation and sentence boundaries. Check the results especially carefully for other languages, verse or unusual formatting.

### Review the evidence and refine a rule

1. In **Rules**, click a suggestion and read the quoted lines alongside the explanation. Some findings come from counts, others from Qwen’s reading. A section can be empty when Tern finds no supporting evidence. For example, a set of essays without speech may leave `dialogue.md` blank.
2. Use **Refine** to make a suggestion more useful. For example, change “End with a short sentence” to “When a scene turns, end on a short physical action and leave the reaction unstated.” Switch off a rule to leave it out, or add one of your own. Some alternatives start switched off. You can also disable a whole file.
3. **Markdown** shows the actual wording for the model. Only the included rules go into the generated Markdown. Counts, labels and citations stay in setup. **Preview** renders the file. **Changes** compares it with a previously saved, nonempty version. The reset arrow lets you restore the generated text or a saved version.
4. To test the effect of the instructions alone, turn off the option to include example passages. Keep the same brief when comparing revisions. The sample tests drafting, so `editing.md` takes effect later when you rewrite, shorten or run editorial review. At least one enabled file needs to contain instructions before you can test the voice.

When you change the selected documents and run the analysis again, Tern refreshes the evidence and unedited rules. It carries forward your refinements, added rules and switches where possible. If a refined rule loses its source, Tern keeps it as your instruction. If you edited a file directly in **Markdown**, Tern preserves that text. New suggestions stay off until you include them. In a manually edited file, rule controls recognise a whole matching line. Text you rewrote by hand stays in the file even when you switch off the original suggestion.

Tern saves unfinished setup progress locally in studio.json, including a working copy of the samples. Ordinary drafting uses only the saved voice. On the final save Tern checks that the current settings and result match the preview, checks all six file versions and records the set in a single approval record. The local library and approval record are separate files. If disk space runs out after approval, free up space and reopen setup before resuming. Keep the full data folder together in backups.

## Make the writing instructions your own

1. Open **Instructions**, choose a set and click **Edit Markdown**. Each voice has its own files. Changing one affects future requests across all drafts using that voice. Existing prose stays as written.
2. Open **style.md** and try adding a line like `- Let a small gesture carry the emotion.` You can type plain sentences or use the formatting buttons. **Preview** reads basic Markdown. **Changes** highlights what you added or removed. Try the **…** menu to import a Markdown file or replace the content with a template.
3. **Command S** saves a local proposal. Pausing while you type does the same. **Review changes** shows the approved and proposed versions, the source of the suggestion, and the voice. Choose **Edit first**, **Decline** or **Approve update**. Enabling or disabling a file also needs approval.
4. **Inspect prompt** shows the exact system and user messages assembled for the active request, including the file versions, task, available context and any example passages. Without an active request for that voice, Tern labels and shows an example. In the draft, use the eye icon next to your direction. A fixed part of the prompt sets the task boundaries, factual constraints and response format. The inspector lists each active layer and reports whether a second pass is enabled. The model may still make mistakes.
5. Under **History**, expand an earlier version and choose **Propose this version**. Restoring it requires approval. Tern retains the ten most recent earlier approved versions of each file, including its enabled setting.

| File | What to put in it |
| --- | --- |
| style.md | Diction, imagery, sentence rhythm and recurring devices |
| tone.md | Narrator, point of view, warmth and formality |
| punctuation.md | Dashes, quotation marks, commas and pauses |
| structure.md | Openings, paragraph length, pacing and endings |
| dialogue.md | Speech, speaker changes and attribution |
| editing.md | Constraints on rewriting and shortening, such as preserving deliberate repetition |

An enabled file applies to drafting, continuing, rewriting and shortening, except **editing.md**, which applies during rewrites, cuts and the editorial pass. Empty and disabled files are skipped. **None** skips the personal files and examples.

Craft has a separate **5,000-byte** allowance. The enabled files for a personal voice can total **8,000 UTF-8 bytes**. Creative direction has 1,600 UTF-8 bytes per draft. Each individual file can contain up to 12,000 bytes. Newly generated rules leave some room for your edits. A complete writing request, including the task, examples and draft context, can use up to 21,000 bytes for the first pass with craft or creative direction, or 16,000 without either. The engine also checks that the prompt and reply fit the model’s 8,192-token context window. If a request is too large, shorten the passage, reference or brief, or switch off a rule or file.

### Let the editor suggest a rule

Try replacing the middle of “Ada looked up — it was late.” with a full stop, producing “Ada looked up. It was late.” Pause for a moment. A gold bar offers a punctuation rule. Review it in the draft. Declining a rule leaves your text edit alone. A green message confirms an approved change when the queue is empty.

Suggestions use a small set of English patterns on this device. They can come from typing or from keeping a requested rewrite. They use general rules without copying passages into a file. Tern skips duplicates and leaves a file with an existing proposal alone. Switch off **Settings → Suggest instructions from my edits** if you prefer to propose rules yourself.

To propose a rule yourself, use **Propose as instruction** in a comment’s menu, the bookmark button beside a direction, or **Propose** on an observation in Instructions. The form can contain the text you chose. Remove any details specific to that draft and choose the target file before reviewing.

### Work with files in Finder

Choose **Open folder** in Instructions. Edit the existing six UTF-8 files in place. Tern checks for outside changes on focus, periodically in the active workspace, and before using a voice. A changed file remains pending while the last approved text is used. **Declining an outside edit restores the earlier approved file on disk.** Save a separate copy first if you want to keep both. If a file changed during review, review the latest version. Any earlier in-app proposal waits behind the outside edit. Missing files are recreated. Use the switch to disable one.

The shared files live in `Instructions/__craft__/` and personal files in `Instructions/<voice-id>/` in the data folder. The adjacent hidden `Instructions/.tern-<voice-id>.json` records approved snapshots, versions and pending proposals. Back up these files together with studio.json when Tern is closed. Leave the hidden files intact. If Tern reports an unreadable file, restore it as ordinary UTF-8 text or recover the folder from backup. Only the six recognised files can be used as writing instructions. The editor does not run code or follow Markdown links.

## Edit a draft

- **Select** any passage. Type to replace it, click **Shorten** to request a shorter version, or press **Command K** to ask for a specific edit. The inspector identifies the selection and word count. A rewrite without selected text requests confirmation before processing the entire draft.
- **Comment** with Shift Command M. Add a private note to a passage. The checkmark resolves it. Use the filter to reopen a resolved note. Jump between the quote in the sidebar and the numbered marker in the margin. A detached note keeps its quote. To reattach, highlight new text and click **Attach to selection**.
- **Ask Tern** on a saved comment puts the note in the prompt box. Edit the instruction and press Command Return to send it. Comments are never included automatically. The model uses the selected passage with nearby context, your chosen voice and the draft reference. Tern checks byte limits before inference. Shorten long passages or instructions when asked.
- **Review changes** shows original and current text. Generated writing is immediately editable. Continue typing, comment or refine again. Tern autosaves the working copy and the original text and comments. The comparison for long drafts may group several edits into a single block. **Keep changes** closes the review. **Restore original** restores all text and comments from its start. The title, voice, brief and reference stay as set. To undo just the last change, use Command Z. Shift Command Z redoes it. Session history is bounded and clears at exit. Open reviews survive restart.
- **Focus mode** hides both panels (Shift Command F). Use **Save** or **Save As** in the toolbar or the File menu. [See file formats and proofreading](#proofread-and-save).

## Use the Mac app

1. Download **Tern-3.1-Mac.zip**, verify its SHA-256 checksum and read START-HERE.txt.
2. Expand the ZIP and move Tern.app to Applications. This personal build is ad hoc signed and has no Apple notarization. If macOS blocks an unverified developer, first check that the file is the expected download. Use Apple's instructions for opening a trusted app under System Settings → Privacy & Security. Leave system security features enabled. A managed Mac may require an administrator. A warning about damage or malware is different. Stop and check the download in that case.
3. Create a project or continue one. Set up a model under Settings when you want generation. Confirm the results on your own writing. A smaller model can miss a request for length, perspective or tone. The 4B model is recommended on a 16 GB Mac.

## What stays on the computer

- Tern stores extracted text and working data in plain text under Application Support. The Word originals folder holds complete, unencrypted copies of attached .docx files. Multiple drafts can share one copy. Removing the last draft and attachment releases it. Back up the entire library. The separate draft-files.json stores file locations and change detection information for saved drafts. The exact folder appears in Settings. It saves snapshots by writing a temporary file before renaming it. Use FileVault and review backup settings for sensitive work.
- An excerpt search ranks passages locally. In regular writing, up to three passages and approved Markdown instructions are passed to Qwen. The dedicated setup test uses the working copy only for your requested preview. Training is a separate, optional action. Tern has no account requirement, cloud inference or built-in sync.
- Voice notes describe measurable features including sentence rhythm, point of view and punctuation. Tern samples sections of long works for these notes. Split long editing requests into passages. The model can generate up to 1,000 tokens per writing suggestion and 360 tokens per setup preview.
- TXT, MD, Markdown, DOCX and text PDF are supported. The importer does not read Pages files, old binary DOC files or scanned text. Word annotations stay in the original package. Tern rejects known macros, active controls and embedded programs. Export from Pages as Word or plain text. Maximums are 30 files per import, 20 MiB and 400,000 characters per document, 250 PDF pages, and 8 million total characters across samples, training collections, project files and drafts with some space reserved for drafting.
- The original writing model runs through llama.cpp on a private Unix socket, with one active request and no TCP listener. The app denies renderer network requests. There is no remote inference or fallback. The optional model download and separate training installer use HTTPS during setup. Update checks and downloads also use HTTPS when requested. Appearance is stored separately in appearance.json. Cloud-backed folders and system backups operate separately from Tern. Choose on-disk files and a local export folder when using it offline.
- **Settings → Erase local writing** clears saved file locations, adapters, projects, attached copies, drafts, comments, review history, notes, managed instruction files, proposals, version history and the V1 and V2 upgrade snapshots. The model, original source files, other backups, prior exports and previously stored disk blocks remain. Close the app before manually backing up or removing its data directory.
- Versions share a local library. If switching versions, back up your work before replacing the app.

## Build from source

Use Node 24, npm, Python 3.11+, curl, unzip, and either macOS or Linux x86-64. macOS uses the platform codesign tool. Linux uses a hash-verified copy of rcodesign for ad hoc signatures. The build downloads pinned public third-party components. The checked-in scripts verify the archives. The resulting app is self-contained.

```sh
npm ci --omit=optional --ignore-scripts
npm test
python3 scripts/engine.py
python3 scripts/package.py
```

The editor uses [ProseMirror](https://prosemirror.net/) with a local browser bundle. The commands `npm start`, `npm test` and the packaging script build it automatically from pinned dependencies. To run individual Electron checks from a fresh install, run `npm run build:editor` first.

By default the ZIP is placed one directory above this project. Build the offline edition with the two pinned models below.

```sh
python3 scripts/package.py --model /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf --small /path/to/Qwen3-1.7B-Q4_K_M.gguf
```

[Qwen3 4B Instruct 2507, Unsloth Q4_K_M GGUF, 2,497,281,120 bytes](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_K_M.gguf)

Expected SHA-256 `3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597`.

[Qwen3 1.7B, Unsloth Q4_K_M GGUF, 1,107,409,472 bytes](https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/d7f544eead698dbd1f15126ef60b45a1e1933222/Qwen3-1.7B-Q4_K_M.gguf)

Expected SHA-256 `b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897`. Licence and third-party information are in notices. The model weights, build caches and binary dependencies are excluded from this source ZIP.

## Development and verification

For local development use an Electron 45.8.2 executable. With Electron available on PATH, run `npm start`. Place the model in the engine directory for a development run or choose its location in the app. On Linux use `python3 scripts/engine.py linux-x64` to stage the matching CPU runner. These tests use fictional passages.

```sh
node --test --test-isolation=none test/*.test.cjs
electron scripts/appearance-test.cjs
electron scripts/update-desktop-test.cjs
electron scripts/word-roundtrip-test.cjs
electron scripts/import-edit-test.cjs
electron scripts/formatting-test.cjs
electron scripts/draft-tools-test.cjs
electron scripts/pdf-desktop-test.cjs
electron scripts/project-desktop-test.cjs
electron scripts/training-desktop-test.cjs
node scripts/layers-test.cjs /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
node scripts/review-probe.cjs /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
electron scripts/layer-desktop-test.cjs /path/to/Qwen3-1.7B-Q4_K_M.gguf
node scripts/smoke.cjs /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
TERN_SMALL_MODEL=/path/to/Qwen3-1.7B-Q4_K_M.gguf electron scripts/setup-test.cjs /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
electron scripts/desktop-test.cjs /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
electron scripts/revision-test.cjs /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
electron scripts/instruction-test.cjs /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
```

The layer desktop test checks the craft-only start, per-draft controls, approval, persistence and review. For a UI-only run set TERN_UI_ONLY=1. Model output varies, including on the fixed sentence probe. The desktop test creates a separate test-run directory and stubs the native file chooser paths. The parser, storage, renderer and writing engine are real. Set TERN_TEST_FILE=1 to test copying the model instead of linking a fixture. The test can leave a model copy in the test directory. It does not modify the ordinary user library.

The desktop test exercises Quick scan, inspecting evidence, toggling and refining a rule, Markdown edits and publishing a voice. The setup test exercises Deep reading, citations, model switching and reopening a saved setup. These checks can run on Linux. Tern 3.0 has not been tested on native macOS. Gatekeeper, native dialogs, Metal, thermal behaviour and memory on the target Mac still need on-device verification. Test once with Wi-Fi off, relaunch after saving and check Activity Monitor before using this build on sensitive work.

## Diagram credits

The original architecture illustration uses the [Itim](https://github.com/google/fonts/tree/main/ofl/itim) typeface under the [SIL Open Font License](docs/Itim-OFL.txt) and [Lucide](notices/lucide-LICENSE.txt) icons. Regeneration instructions are in the diagram source.

## Project map

- lib/appearance.cjs stores the native theme preference before the window opens. ui/style.css supplies shared colours for the editor and all workspaces.
- ui/app-updates.js and lib/updates.cjs handle manual GitHub release checks, download verification and the Finder handoff.
- ui/draft-tools.js handles checking a selection or draft and saving files. lib/proofread.cjs starts a dedicated local worker in lib/proofreader.mjs on demand. The worker releases its dictionary after 45 seconds of inactivity.
- lib/word-sources.cjs manages private originals. lib/import-word.cjs and lib/word-structure.cjs read styled text and objects. ui/word-state.js keeps references aligned through edits, and ui/word-view.js displays them. lib/word-roundtrip.cjs updates the original XML in a worker and verifies the result.
- lib/draft-files.cjs remembers native file choices and checks for external changes before replacement. lib/document-formats.cjs builds the four formats and lib/print.html provides the PDF layout in an isolated printing view.

- ui/projects.js manages startup, projects, drafts, file copies and reference selection. ui/project-state.js migrates older libraries. lib/store.cjs validates project ownership and saves snapshots.
- ui/workspaces.js manages model installation and selection. ui/training.js manages collections, example approval, blind comparison and saved versions.
- lib/training-data.cjs prepares examples in a background worker. lib/training.cjs owns training, evaluation and tuned writing. lib/adapters.cjs tracks version integrity and provenance.
- lib/pack.cjs verifies the pinned runtime and model packs. lib/training-process.cjs owns the local worker lifecycle. training/worker.py runs QLoRA and inference.


- main.cjs and preload.cjs own desktop integration, permissions, native dialogs and the renderer bridge.
- ui contains the local interface, original artwork, icons and typefaces. editor.js and editor.css implement the editing workspace. edits.js maps comments and compares revisions. The draft stays plain text, with a matching layout layer behind it for marks and pins.
- lib/import.cjs reads documents with resource-limited workers for PDF and Word.
- ui/instructions.js manages editing, proposals, comparisons, prompt inspection and approvals. ui/signals.js recognises a limited set of edits and directions.
- ui/flow.js manages the four-step setup session. ui/review.js presents reading options, evidence and rule controls. ui/rule-state.js keeps rule choices and working Markdown in sync across edits and repeated readings.
- lib/extraction.cjs coordinates the reading. lib/evidence.cjs measures patterns, lib/deep.cjs plans the three passes and checks citations, and lib/critique.cjs asks Qwen to check proposals against the evidence. lib/findings.cjs groups the results and generates the six Markdown files.
- lib/setup.cjs isolates the test prompt and checks the approved result before publication. lib/context.cjs verifies that larger requests and their replies fit the local model.
- lib/harness.cjs chooses the approved files and migrates older libraries. lib/instructions.cjs handles disk changes and version history. lib/defaults contains the six starter files.
- lib/voice.cjs measures patterns, selects passages and creates model prompts.
- lib/model.cjs validates model files and handles optional interruptible setup.
- ui/direction.js and lib/direction.cjs handle draft direction. lib/editorial.cjs creates the editorial request and checks proposed edits.
- lib/engine.cjs manages the inference process, streaming, cancellation and the idle timer.
- lib/store.cjs handles local snapshots. scripts/package.py assembles, signs and verifies the Mac application.
