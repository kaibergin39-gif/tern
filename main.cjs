'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { Harness, starters, craftStarters } = require('./lib/harness.cjs');
const { Training } = require('./lib/training.cjs');
const { Appearance, choices } = require('./lib/appearance.cjs');
const { Store } = require('./lib/store.cjs');
const { DraftFiles } = require('./lib/draft-files.cjs');
const { renderDocument } = require('./lib/document-formats.cjs');
const { Proofreader } = require('./lib/proofread.cjs');
const { VoiceSetup } = require('./lib/setup.cjs');
const { ModelFiles, catalog } = require('./lib/model.cjs');
const { Writer } = require('./lib/engine.cjs');
const { extensions, readDocument, parseStoredMarkdown } = require('./lib/import.cjs');
const { analyze, buildPrompt } = require('./lib/voice.cjs');

app.setName('Tern');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('no-pings');
app.commandLine.appendSwitch('disable-breakpad');
app.commandLine.appendSwitch(
  'disable-features',
  'OptimizationHints,MediaRouter,AutofillServerCommunication,Translate',
);
const data = app.getPath('userData');
const appearance = new Appearance(data);
const appVersion = require('./package.json').version;
const windowColor = () => (nativeTheme.shouldUseDarkColors ? '#121d1e' : '#fcfbf7');
function setAppearance(value) {
  try {
    appearance.write(value);
    nativeTheme.themeSource = value;
    emit({ appearance: value });
  } finally {
    // A native radio item can change before its click handler fires. Restore
    // the actual selection even when the preference file could not be saved.
    const selected = Menu.getApplicationMenu()?.getMenuItemById('appearance-' + nativeTheme.themeSource);
    if (selected) selected.checked = true;
  }
}
const bundle = app.isPackaged ? process.resourcesPath : path.join(__dirname, 'engine');
const models = new Map(catalog.map(({ id }) => [id, new ModelFiles(data, bundle, id)]));
function modelFor(id = 'qwen4') {
  if (!models.has(id)) throw Error('Select a supported writing model.');
  return models.get(id);
}
function cancelModels() {
  for (const m of models.values()) m.cancel();
}
function settingUp() {
  return [...models.values()].some((m) => m.operation);
}

const writer = new Writer(
  path.join(bundle, app.isPackaged ? 'engine' : process.platform + '-' + process.arch, 'llama-server'),
);
const start = pathToFileURL(path.join(__dirname, 'ui', 'index.html')).href;
const harness = new Harness(data);
let training,
  win,
  store,
  opening = false;
function emit(data) {
  if (win && !win.isDestroyed()) win.webContents.send('status', data);
}
function trusted(e) {
  return e.sender === win?.webContents && e.senderFrame === e.sender.mainFrame && e.senderFrame.url === start;
}
function handle(name, fn) {
  ipcMain.handle(name, async (e, arg) => {
    if (!trusted(e)) return { error: 'Unknown window.' };
    try {
      return { value: await fn(arg) };
    } catch (error) {
      return {
        error: error.code
          ? 'Could not access a local file. Check permissions and free space.'
          : error.message,
      };
    }
  });
}
function wire() {
  handle('setAppearance', setAppearance);
  let updates, downloaded;
  handle('appUpdate', async (action) => {
    if (action === 'check') {
      updates ??= new (require('./lib/updates.cjs').Updates)({
        version: appVersion,
        downloads: app.getPath('downloads'),
        onProgress: (updateProgress) => emit({ updateProgress }),
      });
      return updates.check();
    }
    if (action === 'cancel') return updates?.cancel();
    if (action === 'download' && updates) {
      downloaded = await updates.download();
      return { name: path.basename(downloaded) };
    }
    if (action === 'show' && downloaded && fs.existsSync(downloaded)) {
      shell.showItemInFolder(downloaded);
      return;
    }
    throw Error('Check for updates again before downloading.');
  });
  app.on('will-quit', () => updates?.cancel());
  const onboarding = new VoiceSetup(store, harness);
  const documents = new DraftFiles(data);
  const originals = new (require('./lib/word-sources.cjs').WordSources)(data);
  const checker = new Proofreader();
  app.on('will-quit', () => checker.cancel());
  const currentDraft = (id) => {
    const state = store.read();
    const draft = state?.drafts.find((item) => item.id === id);
    if (!draft || state.active !== id || draft.projectId !== state.project)
      throw Error('Reopen the draft and try again.');
    return draft;
  };
  handle('fileInfo', (id) => documents.info(currentDraft(id)));
  handle('saveDocument', ({ id, format }) => {
    const choose = async ({ format, defaultPath }) => {
      const names = { docx: 'Word document', md: 'Markdown', txt: 'Plain text', pdf: 'PDF document' };
      const { filePath, canceled } = await dialog.showSaveDialog(win, {
        title: 'Save As',
        buttonLabel: 'Save',
        defaultPath,
        filters: [{ name: names[format], extensions: [format] }],
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      });
      return canceled ? null : filePath;
    };
    const draft = currentDraft(id);
    return documents.save(draft, format, choose, async (kind, text, formatting) => {
      if (draft.word && kind === 'docx') return originals.render(draft);
      if (draft.word && kind === 'pdf')
        return renderDocument(kind, text, formatting, draft.word, await originals.images(draft.word));
      return renderDocument(kind, text, formatting);
    });
  });
  handle('wordImages', ({ id, source }) => {
    const state = store.read();
    const project = state?.projects?.find((p) => p.id === state.project);
    const item =
      project?.files.find((f) => f.id === id) ||
      state?.drafts.find((d) => d.id === id && d.id === state.active && d.projectId === project?.id);
    if (!item?.word || item.word.source !== source) throw Error('Open the Word file in its own project.');
    return originals.images(item.word);
  });
  handle('proofread', ({ id, start, end, dialect }) => {
    const draft = currentDraft(id);
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      start >= end ||
      end > draft.text.length
    )
      throw Error('Select the passage again.');
    if (!['British', 'American', 'Canadian', 'Australian'].includes(dialect))
      throw Error('Choose an English spelling preference.');
    return checker.check(draft.text.slice(start, end), dialect);
  });
  handle('stopProofread', () => checker.cancel());
  training = new Training({
    data,
    store,
    harness,
    notify: emit,
    release: () => writer.release(),
    usual: async ({ signal }, voice, request) => {
      const model = modelFor(voice.modelId || 'qwen4');
      const cancel = () => {
        model.cancel();
        writer.cancel();
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        if (!model.location) throw Error('Set up the original writing model to compare it.');
        if (!model.status().ready) await model.setup('verify', null, emit);
        signal.throwIfAborted();
        return await writer.generate(model.location, request);
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },
  });
  let writing = false;
  let extracting = null;
  app.on('will-quit', () => {
    if (extracting) {
      extracting.cancelled = true;
      extracting.resume?.();
    }
  });
  async function generate(id, request, reading = null) {
    const model = modelFor(id);
    if (writing || training.busy || settingUp()) throw Error('Please wait for the current task.');
    writing = true;
    try {
      if (!model.location) throw Error('Open Settings to set up your writing model.');
      if (!model.status().ready) await model.setup('verify', null, emit);
      return reading
        ? await writer.readStyle(model.location, request, reading, emit)
        : await writer.generate(model.location, request, emit);
    } finally {
      writing = false;
    }
  }
  handle('training', (input) => {
    if (
      (writing || extracting || settingUp()) &&
      !['status', 'versions', 'stop', 'pause'].includes(input?.op)
    )
      throw Error('Wait for the current model operation.');
    return training.action(input);
  });
  handle('prepareVoice', async (id) => {
    if (writing || training.busy || settingUp() || extracting)
      throw Error('Please wait for the current task.');
    const { extract } = require('./lib/extraction.cjs');
    const task = { cancelled: false, paused: false };
    extracting = task;
    // Finish the current pass before pausing. Retain the completed passes in
    // this invocation, release the weights and load them again on resume.
    const read = async (id, job, progress) => {
      if (task.paused && !task.cancelled) {
        writer.stop();
        emit({ paused: true, stage: 'Reading paused' });
        await new Promise((resolve) => {
          task.resume = resolve;
        });
        delete task.resume;
      }
      if (task.cancelled) throw Error('Writing stopped. Your draft is unchanged.');
      return generate(id, job, progress);
    };
    try {
      const proposal = onboarding.base(id);
      const s = onboarding.read(id).setup;
      return await extract(proposal, s, read, emit, () => task.cancelled);
    } finally {
      extracting = null;
    }
  });
  handle('testVoice', (id) => onboarding.preview(id, generate));
  handle('finishVoice', (id) => {
    if (writing || training.busy || settingUp()) throw Error('Finish the current task first.');
    const model = modelFor(onboarding.read(id).setup.modelId);
    if (!model.location) throw Error('Check your model in Set up before saving.');
    return onboarding.finish(id);
  });
  handle('initial', () => {
    const state = store.read();
    if (state && !opening) originals.prune(state);
    harness.load(state);
    return {
      state,
      appVersion,
      appearance: nativeTheme.themeSource,
      trained: training.activeMap(state),
      versions: training.versions(state),
      trainingWarning: training.warning,
      starters,
      craftStarters,
      model: modelFor(state?.modelId).status(),
      models: [...models.values()].map((m) => m.status()),
      memory: Math.round(os.totalmem() / 2 ** 30),
      chip: process.arch === 'arm64' ? 'Apple silicon' : 'CPU',
      folder: data,
    };
  });
  ipcMain.on('instructions', (event, arg) => {
    if (!trusted(event)) {
      event.returnValue = { error: 'Unknown window.' };
      return;
    }
    try {
      const data = arg.change ? harness.update(arg.id, arg.change) : harness.get(arg.id);
      event.returnValue = { data };
    } catch (error) {
      event.returnValue = {
        error: error.code
          ? 'Could not access instruction files. Check folder permissions and free space.'
          : error.message,
      };
    }
  });
  handle('showInstructions', async (id) => {
    const error = await shell.openPath(harness.get(id).folder);
    if (error) throw Error('Could not show this folder. Check the path in Settings.');
  });
  handle('importRule', async () => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Import Markdown as a proposed change',
      properties: ['openFile'],
      filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
    });
    if (result.canceled) return null;
    const file = result.filePaths[0];
    const stat = await fs.promises.lstat(file);
    if (!stat.isFile() || stat.size > 12000) throw Error('Choose a Markdown file up to 12,000 bytes.');
    return {
      name: path.basename(file),
      text: new TextDecoder('utf-8', { fatal: true })
        .decode(await fs.promises.readFile(file))
        .replace(/\r\n?/g, '\n'),
    };
  });
  handle('model', (id) => modelFor(id).status());
  handle('setup', async (options) => {
    const method = typeof options === 'string' ? options : options.method;
    const model = modelFor(options.id);
    if (settingUp() || training.busy || extracting) throw Error('Finish the current model check first.');
    if (!['verify', 'download', 'file'].includes(method) || writing)
      throw new Error('Finish writing before setup.');
    let source;
    if (method === 'file') {
      const { filePaths, canceled } = await dialog.showOpenDialog(win, {
        title: 'Choose ' + model.status().file,
        properties: ['openFile'],
        filters: [{ name: model.status().name, extensions: ['gguf'] }],
      });
      if (canceled) return model.status();
      source = filePaths[0];
    }
    writer.stop();
    return model.setup(method, source, emit);
  });
  handle('readingPause', (paused) => {
    if (!extracting) return;
    extracting.paused = paused === true;
    if (!extracting.paused) extracting.resume?.();
  });
  handle('cancel', () => {
    training.stop();
    if (extracting) {
      extracting.cancelled = true;
      extracting.resume?.();
    }
    writer.cancel();
    cancelModels();
  });
  handle('analyze', (samples) => analyze(samples));
  handle('sources', (input) =>
    buildPrompt(input.draftId === undefined ? harness.input(input) : training.route(input).request),
  );
  handle('write', async (input) => {
    if (writing || extracting || settingUp() || training.busy) throw Error('Finish the current task first.');
    const { request, modelId, owner, item } = training.route(input);
    return item ? training.write(owner, item, request) : generate(modelId, request);
  });
  handle('previewMarkdown', async (id) => {
    const state = store.read();
    const file = state?.projects?.find((p) => p.id === state.project)?.files.find((f) => f.id === id);
    if (!file || file.styledImport || !['MD', 'MARKDOWN'].includes(file.type))
      throw Error('Open a Markdown file in the current project.');
    return parseStoredMarkdown(file.text);
  });
  handle('import', async (destination) => {
    const project = destination === 'project';
    if (opening) return [];
    opening = true;
    try {
      const { filePaths, canceled } = await dialog.showOpenDialog(win, {
        title: project ? 'Attach project files' : 'Add your writing',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Writing', extensions }],
      });
      if (canceled) return [];
      if (filePaths.length > 30) throw new Error('Choose up to 30 documents at a time.');
      const results = [];
      for (const file of filePaths) {
        try {
          results.push({
            ...(await readDocument(file, { project, sources: originals })),
            type: path.extname(file).slice(1).toUpperCase(),
          });
        } catch (error) {
          results.push({ title: path.basename(file), error: error.message });
        }
      }
      return results;
    } finally {
      opening = false;
    }
  });
  handle('finishProjectImport', () => {
    const state = store.read();
    if (state && !opening) originals.prune(state);
  });
  handle('export', async ({ title, text }) => {
    if (typeof text !== 'string' || text.length > 400000) throw new Error('Select a shorter draft.');
    const filename =
      (title
        .replace(/[\\/:\x00-\x1f]/g, '-')
        .trim()
        .slice(0, 90) || 'Untitled') + '.txt';
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      title: 'Export a copy',
      defaultPath: filename,
      filters: [{ name: 'Plain text', extensions: ['txt'] }],
    });
    if (canceled) return false;
    await fs.promises.writeFile(filePath, text, { mode: 0o600 });
    return true;
  });
  ipcMain.on('save', (e, state) => {
    if (!trusted(e)) {
      e.returnValue = 'Unknown window.';
      return;
    }
    try {
      const eraseBackup = state.eraseBackup === true;
      store.write({ ...state, harnessVersion: 1 });
      harness.saved({ ...state, eraseBackup });
      training.saved({ ...state, eraseBackup });
      documents.prune({ ...state, eraseBackup });
      if (!opening || eraseBackup) originals.prune(state);
      if (eraseBackup) checker.cancel();
      e.returnValue = '';
    } catch (error) {
      e.returnValue = error.code ? 'Check available storage and file permissions.' : error.message;
    }
  });
}
function create() {
  const local = session.fromPartition('tern-local', { cache: false });
  local.setPermissionCheckHandler(() => false);
  local.setPermissionRequestHandler((_, __, cb) => cb(false));
  local.webRequest.onBeforeRequest((request, cb) => cb({ cancel: !request.url.startsWith('file:') }));
  win = new BrowserWindow({
    title: 'Tern',
    width: 1300,
    height: 850,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: windowColor(),
    show: false,
    webPreferences: {
      session: local,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      webSecurity: true,
      devTools: !app.isPackaged,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  win.webContents.on('will-prevent-unload', (e) => {
    if (
      dialog.showMessageBoxSync(win, {
        type: 'warning',
        message: 'Your latest changes are unsaved.',
        detail: 'Leave and lose those changes?',
        buttons: ['Keep editing', 'Leave without saving'],
        cancelId: 0,
        defaultId: 0,
      }) === 1
    )
      e.preventDefault();
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    training?.close();
    writer.cancel();
    cancelModels();
    win = null;
  });
  win.loadURL(start);
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(() => {
    nativeTheme.themeSource = appearance.read();
    nativeTheme.on('updated', () => {
      if (win && !win.isDestroyed()) win.setBackgroundColor(windowColor());
    });
    store = new Store(data);
    wire();
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: 'Tern',
          submenu: [
            { role: 'about' },
            {
              label: 'Check for Updates…',
              id: 'check-for-updates',
              click: () => emit({ menu: 'checkForUpdates' }),
            },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' },
          ],
        },
        {
          label: 'File',
          submenu: [
            { label: 'New draft', accelerator: 'CmdOrCtrl+N', click: () => emit({ menu: 'new' }) },
            { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => emit({ menu: 'saveDraft' }) },
            { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: () => emit({ menu: 'saveAs' }) },
            { type: 'separator' },
            { role: 'close' },
          ],
        },
        {
          label: 'Edit',
          submenu: [
            { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => emit({ menu: 'undo' }) },
            { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: () => emit({ menu: 'redo' }) },
            { type: 'separator' },
            { role: 'cut' },
            { role: 'copy' },
            { role: 'paste' },
            { role: 'selectAll' },
            { type: 'separator' },
            { label: 'Proofread…', accelerator: 'CmdOrCtrl+;', click: () => emit({ menu: 'proofread' }) },
          ],
        },
        {
          label: 'View',
          submenu: [
            {
              label: 'Appearance',
              submenu: choices.map((value) => ({
                id: 'appearance-' + value,
                type: 'radio',
                label: value[0].toUpperCase() + value.slice(1),
                checked: value === nativeTheme.themeSource,
                click: () => {
                  try {
                    setAppearance(value);
                  } catch {
                    emit({ appearanceError: true });
                  }
                },
              })),
            },
            { type: 'separator' },
            { role: 'resetZoom' },
            { role: 'zoomIn' },
            { role: 'zoomOut' },
            { role: 'togglefullscreen' },
          ],
        },
        { role: 'windowMenu' },
      ]),
    );
    create();
    app.on('activate', () => {
      if (!win) create();
    });
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    training?.close();
    writer.cancel();
    cancelModels();
  });
}
