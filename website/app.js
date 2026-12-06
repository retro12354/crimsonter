const registryGrid = document.getElementById('registryGrid');
const registryCount = document.getElementById('registryCount');
const registrySearch = document.getElementById('registrySearch');
const refreshRegistryBtn = document.getElementById('refreshRegistryBtn');
const heroServerStatus = document.getElementById('heroServerStatus');

const dropzone = document.getElementById('dropzone');
const modFileInput = document.getElementById('modFileInput');
const dropzoneLabel = document.getElementById('dropzoneLabel');
const uploadForm = document.getElementById('uploadForm');
const uploadSubmitBtn = document.getElementById('uploadSubmitBtn');
const uploadFeedback = document.getElementById('uploadFeedback');

let activeFormat = 'all';
let selectedFile = null;

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadRegistry() {
  const params = new URLSearchParams();
  const q = registrySearch.value.trim();
  if (q) params.set('q', q);
  if (activeFormat !== 'all') params.set('format', activeFormat);

  try {
    const res = await fetch('/api/mods?' + params.toString());
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    heroServerStatus.textContent = `ONLINE · ${data.count} MOD${data.count === 1 ? '' : 'S'}`;
    registryCount.textContent = `${data.count} mod${data.count === 1 ? '' : 's'} on server`;
    renderRegistry(data.mods || []);
  } catch (err) {
    heroServerStatus.textContent = 'SERVER OFFLINE';
    registryGrid.innerHTML = `
      <div class="empty-state">
        <h4>Crimsonter Server not reachable</h4>
        <p>Start the server with <code>node server/index.js</code> to browse and upload mods.</p>
      </div>
    `;
  }
}

function renderRegistry(mods) {
  if (!mods.length) {
    registryGrid.innerHTML = `
      <div class="empty-state">
        <h4>No mods uploaded yet</h4>
        <p>Crimsonter does not include Geode's mod index. Upload your first <code>.crim</code> or <code>.geode</code> mod below and it will appear here and in the Crimsonter Launcher immediately.</p>
        <a href="#upload" class="btn btn-primary btn-sm">Upload First Mod</a>
      </div>
    `;
    return;
  }

  registryGrid.innerHTML = mods.map((m) => `
    <article class="registry-card">
      <div class="registry-card-top">
        <div>
          <h3>${escapeHtml(m.name)}</h3>
          <span class="registry-author">by ${escapeHtml(m.author)} · <code>${escapeHtml(m.id)}</code></span>
        </div>
        <span class="fmt-badge fmt-${escapeHtml(m.format)}">.${escapeHtml(m.format)}</span>
      </div>
      <p class="registry-desc">${escapeHtml(m.description)}</p>
      <div class="registry-card-foot">
        <div class="registry-tags">
          <span class="tag">v${escapeHtml(m.version)}</span>
          <span class="tag">GD ${escapeHtml(m.gdVersion)}</span>
          <span class="tag">${formatBytes(m.size)}</span>
          <span class="tag">${m.downloads || 0} dl</span>
        </div>
        <a href="${escapeHtml(m.downloadUrl)}" class="btn btn-primary btn-sm" download>Download</a>
      </div>
    </article>
  `).join('');
}

// Format filters
document.querySelectorAll('.format-filter .toggle-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.format-filter .toggle-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    activeFormat = btn.dataset.format;
    loadRegistry();
  });
});

let searchTimer = null;
registrySearch.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadRegistry, 180);
});
refreshRegistryBtn.addEventListener('click', loadRegistry);

// Drag-and-drop & file picker
function setSelectedFile(file) {
  if (!file) return;
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.crim') && !lower.endsWith('.geode')) {
    uploadFeedback.textContent = 'Only .crim or .geode files are supported.';
    uploadFeedback.className = 'upload-feedback error';
    return;
  }
  selectedFile = file;
  dropzone.classList.add('has-file');
  dropzoneLabel.innerHTML = `Selected: <strong>${escapeHtml(file.name)}</strong> (${formatBytes(file.size)})`;

  const nameField = document.getElementById('modName');
  if (!nameField.value.trim()) {
    nameField.value = file.name.replace(/\.(crim|geode)$/i, '').replace(/[-_]+/g, ' ');
  }
  uploadFeedback.textContent = '';
}

dropzone.addEventListener('click', () => modFileInput.click());
modFileInput.addEventListener('change', (e) => {
  if (e.target.files && e.target.files[0]) setSelectedFile(e.target.files[0]);
});
dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragover');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  if (e.dataTransfer.files && e.dataTransfer.files[0]) {
    setSelectedFile(e.dataTransfer.files[0]);
  }
});

// Upload submission
uploadForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!selectedFile) {
    uploadFeedback.textContent = 'Please select a .crim or .geode file first.';
    uploadFeedback.className = 'upload-feedback error';
    return;
  }

  const fd = new FormData();
  fd.append('file', selectedFile);
  fd.append('name', document.getElementById('modName').value.trim());
  fd.append('author', document.getElementById('modAuthor').value.trim() || 'Community Dev');
  fd.append('id', document.getElementById('modId').value.trim());
  fd.append('version', document.getElementById('modVersion').value.trim() || '1.0.0');
  fd.append('gdVersion', document.getElementById('modGdVersion').value.trim() || '2.2091');
  fd.append('description', document.getElementById('modDesc').value.trim());

  uploadSubmitBtn.disabled = true;
  uploadFeedback.textContent = 'Uploading to Crimsonter Server...';
  uploadFeedback.className = 'upload-feedback';

  try {
    const res = await fetch('/api/mods/upload', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Upload failed');

    uploadFeedback.textContent = `Published "${data.mod.name}" (.${data.mod.format})! Everyone can now install it in the Crimsonter Launcher.`;
    uploadFeedback.className = 'upload-feedback success';
    uploadForm.reset();
    document.getElementById('modVersion').value = '1.0.0';
    document.getElementById('modGdVersion').value = '2.2091';
    selectedFile = null;
    dropzone.classList.remove('has-file');
    dropzoneLabel.innerHTML = 'Drag &amp; drop a <code>.crim</code> or <code>.geode</code> file, or click to browse';
    await loadRegistry();
  } catch (err) {
    uploadFeedback.textContent = err.message;
    uploadFeedback.className = 'upload-feedback error';
  } finally {
    uploadSubmitBtn.disabled = false;
  }
});

loadRegistry();

// =============================================================================
// .geode <-> .crim Instant Converter (Client-side, zero upload needed)
// =============================================================================
const convDropzone = document.getElementById('convDropzone');
const convFileInput = document.getElementById('convFileInput');
const convDropLabel = document.getElementById('convDropLabel');
const convInfo = document.getElementById('convInfo');
const convDownloadBtn = document.getElementById('convDownloadBtn');
const convSendUploadBtn = document.getElementById('convSendUploadBtn');

let convSourceFile = null;
let convTargetExt = null;
let convTargetName = null;

function selectConverterFile(file) {
  if (!file) return;
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.geode') && !lower.endsWith('.crim')) {
    convInfo.textContent = 'Please select a .geode or .crim file.';
    convDownloadBtn.disabled = true;
    convSendUploadBtn.disabled = true;
    return;
  }

  convSourceFile = file;
  if (lower.endsWith('.geode')) {
    convTargetExt = '.crim';
    convTargetName = file.name.slice(0, -6) + '.crim';
  } else {
    convTargetExt = '.geode';
    convTargetName = file.name.slice(0, -5) + '.geode';
  }

  convDropzone.classList.add('has-file');
  convDropLabel.innerHTML = `Ready: <strong>${escapeHtml(file.name)}</strong> &rarr; <strong>${escapeHtml(convTargetName)}</strong>`;
  convInfo.textContent = `${formatBytes(file.size)} · Output: ${convTargetName}`;
  convDownloadBtn.textContent = `Convert to ${convTargetExt} & Download`;
  convDownloadBtn.disabled = false;
  convSendUploadBtn.disabled = false;
}

if (convDropzone) {
  convDropzone.addEventListener('click', () => convFileInput.click());
  convFileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) selectConverterFile(e.target.files[0]);
  });
  convDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    convDropzone.classList.add('dragover');
  });
  convDropzone.addEventListener('dragleave', () => convDropzone.classList.remove('dragover'));
  convDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    convDropzone.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) selectConverterFile(e.dataTransfer.files[0]);
  });

  convDownloadBtn.addEventListener('click', () => {
    if (!convSourceFile || !convTargetName) return;
    const blob = new Blob([convSourceFile], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = convTargetName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    convInfo.textContent = `Converted & downloaded ${convTargetName}!`;
  });

  convSendUploadBtn.addEventListener('click', () => {
    if (!convSourceFile || !convTargetName) return;
    const convertedFile = new File([convSourceFile], convTargetName, { type: 'application/octet-stream' });
    setSelectedFile(convertedFile);
    document.getElementById('upload').scrollIntoView({ behavior: 'smooth' });
  });
}
