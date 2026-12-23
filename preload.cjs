'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const api = {
  instructions: (id, change) => {
    const reply = ipcRenderer.sendSync('instructions', { id, change });
    if (reply.error) throw new Error(reply.error);
    return reply.data;
  },
  save: (state) => ipcRenderer.sendSync('save', state),
  onStatus: (callback) => ipcRenderer.on('status', (_, data) => callback(data)),
};
for (const method of [
  'initial',
  'setAppearance',
  'appUpdate',
  'training',
  'showInstructions',
  'importRule',
  'model',
  'prepareVoice',
  'readingPause',
  'testVoice',
  'finishVoice',
  'setup',
  'cancel',
  'analyze',
  'sources',
  'write',
  'import',
  'finishProjectImport',
  'previewMarkdown',
  'wordImages',
  'export',
  'saveDocument',
  'fileInfo',
  'proofread',
  'stopProofread',
]) {
  api[method] = async (arg) => {
    const { value, error } = await ipcRenderer.invoke(method, arg);
    if (error) throw new Error(error);
    return value;
  };
}
contextBridge.exposeInMainWorld('tern', api);
