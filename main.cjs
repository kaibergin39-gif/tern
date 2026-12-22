'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { Harness, starters, craftStarters } = require('./lib/harness.cjs');
const { Training } = require('./lib/training.cjs');
const { Store } = require('./lib/store.cjs');
const { VoiceSetup } = require('./lib/setup.cjs');
const { ModelFiles, catalog } = require('./lib/model.cjs');
const { Writer } = require('./lib/engine.cjs');
const { extensions, readDocument } = require('./lib/import.cjs');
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
  const onboarding = new VoiceSetup(store, harness);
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
    if ((writing || extracting || settingUp()) && !['status', 'stop', 'pause'].includes(input?.op))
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
    harness.load(state);
    return {
      state,
      trained: training.activeMap(state),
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
  handle('sources', (input) => buildPrompt(harness.input(input)));
  handle('write', async (input) => {
    const state = store.read();
    const voice = input.voice && state?.voices.find((p) => p.id === input.voiceId);
    const modelId = voice ? voice.modelId || 'qwen4' : state?.modelId;
    if (writing || extracting || settingUp() || training.busy) throw Error('Finish the current task first.');
    const item = voice && training.current(voice);
    const request = harness.input(input);
    return item ? training.write(voice, item, request) : generate(modelId, request);
  });
  handle('import', async () => {
    if (opening) return [];
    opening = true;
    try {
      const { filePaths, canceled } = await dialog.showOpenDialog(win, {
        title: 'Add your writing',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Writing', extensions }],
      });
      if (canceled) return [];
      if (filePaths.length > 30) throw new Error('Choose up to 30 documents at a time.');
      const results = [];
      for (const file of filePaths) {
        try {
          results.push(await readDocument(file));
        } catch (error) {
          results.push({ title: path.basename(file), error: error.message });
        }
      }
      return results;
    } finally {
      opening = false;
    }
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
    backgroundColor: '#fcfbf7',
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
    store = new Store(data);
    wire();
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: 'Tern',
          submenu: [
            { role: 'about' },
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
            {
              label: 'Export draft…',
              accelerator: 'CmdOrCtrl+Shift+S',
              click: () => emit({ menu: 'export' }),
            },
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
          ],
        },
        {
          label: 'View',
          submenu: [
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
