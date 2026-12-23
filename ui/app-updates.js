'use strict';

// Checks only run after an explicit click. Keep the dialog separate from
// model setup and writing so it never needs a draft, selection or prompt.
const appUpdates = (() => {
  let pending = null;

  function panel(title, content) {
    modal(title, content);
    dlg.className = 'app-update';
  }
  function controls(primary, label = 'Close') {
    return '<div class="update-actions">' + btn('close', label, '', 'quiet') + primary + '</div>';
  }
  function cancel() {
    if (!pending) return;
    pending = null;
    api.appUpdate('cancel').catch(() => {});
  }
  document.getElementById('dialog').addEventListener('cancel', cancel);

  function progress({ done, total }) {
    const meter = $('#update-progress');
    if (!meter || !pending || total <= 0) return;
    meter.value = done / total;
    $('#update-count').textContent =
      done === total ? 'Verifying download…' : Math.floor((done / total) * 100) + '% downloaded';
  }

  async function run(action) {
    if (pending) return;
    if (action === 'show') {
      await api.appUpdate('show');
      return;
    }
    const job = {};
    pending = job;
    const download = action === 'download';
    panel(
      download ? 'Downloading Tern' : 'Checking for updates',
      '<p class="muted" role="status" id="update-count">' +
        (download ? 'Starting download…' : 'Looking for a newer Mac preview on GitHub…') +
        '</p>' +
        '<progress id="update-progress" aria-label="Update progress" max="1"></progress>' +
        btn('close', 'Cancel', '', 'quiet full'),
    );
    try {
      const result = await api.appUpdate(action);
      if (job !== pending) return;
      if (download) {
        panel(
          'Your update is ready',
          '<p>' +
            ico('CircleCheck') +
            ' <b>' +
            esc(result.name) +
            '</b></p>' +
            muted('The download matches GitHub’s SHA-256 checksum. Your current app is still installed.') +
            '<ol><li>Quit Tern and open the ZIP in Downloads.</li><li>Drag the new Tern app into Applications and choose Replace.</li><li>Reopen Tern. Your library and separately installed models stay in place.</li></ol>' +
            muted(
              'Keep a backup first, especially if your model came inside the old app. This preview is not notarised. Keep macOS security checks enabled.',
            ) +
            controls(btn('update:show', 'Show in Finder', 'FolderOpen', 'primary')),
        );
      } else if (result.available) {
        panel(
          'Tern ' + esc(result.version) + ' is available',
          '<p><b>' +
            esc(result.tag) +
            '</b> · ' +
            Math.ceil(result.size / 1000000) +
            ' MB</p>' +
            muted(
              'Download this Apple silicon preview from GitHub to your Downloads folder. Tern will verify the file before you install it. Your drafts and models stay on this Mac.',
            ) +
            controls(btn('update:download', 'Download update', 'Download', 'primary'), 'Later'),
        );
      } else {
        panel(
          'Tern is up to date',
          muted('You have the latest available Mac preview (' + esc(device.appVersion) + ').') +
            btn('close', 'Done', 'Check', 'primary full'),
        );
      }
    } catch (error) {
      if (job === pending)
        panel(
          'Update unavailable',
          muted(esc(error.message || 'Check your connection and try again.')) +
            controls(btn('update:check', 'Check again', 'RefreshCw', 'outline')),
        );
    } finally {
      if (pending === job) pending = null;
    }
  }
  return { run, cancel, progress };
})();
