const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT ? Number(process.env.PORT) : 4173;
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');

// Owner authentication (set OWNER_PASSWORD in Render Environment Variables to customize)
const OWNER_EMAIL = 'itamarkushnir@gmail.com';
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || 'crimsonter-owner';
const TOKEN_SECRET = process.env.OWNER_TOKEN_SECRET || crypto.createHash('sha256').update(`crimsonter:${OWNER_EMAIL}:${OWNER_PASSWORD}`).digest('hex');

function createOwnerToken(email) {
  const exp = Date.now() + 30 * 24 * 60 * 60 * 1000; // 30 days
  const payload = Buffer.from(JSON.stringify({ email, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyOwnerRequest(req) {
  const auth = req.headers['authorization'] || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const parts = m[1].trim().split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || data.email !== OWNER_EMAIL || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function readJsonBody(req, maxBytes = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

const ROOT_DIR = path.resolve(__dirname, '..');
const WEBSITE_DIR = path.join(ROOT_DIR, 'website');
const DEFAULT_LOGO_PNG = fs.existsSync(path.join(WEBSITE_DIR, 'assets', 'crimsonter-logo.png'))
  ? path.join(WEBSITE_DIR, 'assets', 'crimsonter-logo.png')
  : path.join(ROOT_DIR, 'crimsonter-loader', 'loader', 'resources', 'logos', 'geode-logo-color.png');
const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'mods.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

if (!fs.existsSync(DB_FILE)) {
  fs.writeFileSync(DB_FILE, JSON.stringify([], null, 2), 'utf8');
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.exe': 'application/octet-stream',
  '.apk': 'application/vnd.android.package-archive',
  '.crim': 'application/octet-stream',
  '.geode': 'application/octet-stream',
};

function readDb() {
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Only expose mods whose package file actually exists on disk (prevents 404 downloads)
    return parsed.filter((m) => m && m.fileName && fs.existsSync(path.join(UPLOADS_DIR, m.fileName)));
  } catch {
    return [];
  }
}

function writeDb(mods) {
  fs.writeFileSync(DB_FILE, JSON.stringify(mods, null, 2), 'utf8');
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Mod-Name, X-Mod-Id, X-Mod-Version, X-Mod-Author, X-Mod-Gd-Version, X-Mod-Description, X-File-Name',
  });
  res.end(body);
}

// Ensure mod ID is valid for in-game ModMetadata::validateID (lowercase a-z0-9._- with at least one dot)
function sanitizeModId(rawId, author, baseName) {
  let s = String(rawId || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
  if (!s || !s.includes('.')) {
    const a = String(author || 'crimsonter').toLowerCase().replace(/[^a-z0-9_-]+/g, '') || 'crimsonter';
    const b = String(baseName || 'mod').toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || ('mod-' + crypto.randomBytes(3).toString('hex'));
    s = `${a}.${b}`;
  }
  return s.replace(/^\.+|\.+$/g, '').slice(0, 64);
}

function normalizeSemver(v) {
  const cleaned = String(v || '1.0.0').trim().replace(/^v/i, '');
  const parts = cleaned.split('.');
  const maj = parseInt(parts[0], 10);
  const min = parseInt(parts[1], 10);
  const pat = parseInt(parts[2], 10);
  return `${isNaN(maj) ? 1 : maj}.${isNaN(min) ? 0 : min}.${isNaN(pat) ? 0 : pat}`;
}

function formatIsoNoMs(isoStr) {
  try {
    return new Date(isoStr || Date.now()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  } catch {
    return '2026-12-06T00:00:00Z';
  }
}

// Convert a Crimsonter mod record into exact in-game ServerModVersion schema
function toInGameVersion(mod, baseUrl) {
  const ver = normalizeSemver(mod.version);
  return {
    name: mod.name,
    description: mod.description || '',
    version: ver,
    download_link: `${baseUrl}/v1/mods/${encodeURIComponent(mod.id)}/versions/${encodeURIComponent(ver)}/download`,
    hash: mod.sha256,
    geode: '6.1.0',
    early_load: false,
    api: false,
    mod_id: mod.id,
    gd: {
      win: mod.gdVersion || '2.2091',
      android32: '*',
      android64: '*',
      mac: '*',
      'mac-arm': '*',
      'mac-intel': '*',
      ios: '*',
    },
    download_count: mod.downloads || 0,
    dependencies: [],
    incompatibilities: [],
  };
}

// Convert a Crimsonter mod record into exact in-game ServerModMetadata schema
function toInGameMod(mod, baseUrl) {
  const ts = formatIsoNoMs(mod.uploadedAt);
  const devName = mod.author || 'Community Dev';
  const devUser = devName.toLowerCase().replace(/[^a-z0-9_-]+/g, '') || 'crimsonter';
  return {
    id: mod.id,
    repository: null,
    featured: true,
    download_count: mod.downloads || 0,
    about: mod.description || 'Uploaded to the Crimsonter Mod Registry.',
    changelog: `Uploaded as .${mod.format} for Geometry Dash ${mod.gdVersion || '2.2091'}.`,
    created_at: ts,
    updated_at: ts,
    developers: [
      {
        id: 1,
        username: devUser,
        display_name: devName,
        is_owner: true,
      },
    ],
    tags: [],
    links: {
      community: null,
      homepage: baseUrl,
      source: null,
    },
    versions: [toInGameVersion(mod, baseUrl)],
  };
}

function parseMultipart(buffer, boundary) {
  const fields = {};
  let file = null;
  const delim = Buffer.from('--' + boundary);
  let pos = buffer.indexOf(delim);
  if (pos === -1) return { fields, file };

  while (pos !== -1) {
    pos += delim.length;
    if (buffer[pos] === 45 && buffer[pos + 1] === 45) break;
    if (buffer[pos] === 13 && buffer[pos + 1] === 10) pos += 2;

    const headerEnd = buffer.indexOf(Buffer.from('\r\n\r\n'), pos);
    if (headerEnd === -1) break;
    const headerText = buffer.slice(pos, headerEnd).toString('utf8');
    const bodyStart = headerEnd + 4;
    const nextDelim = buffer.indexOf(delim, bodyStart);
    if (nextDelim === -1) break;
    let bodyEnd = nextDelim;
    if (buffer[bodyEnd - 2] === 13 && buffer[bodyEnd - 1] === 10) bodyEnd -= 2;

    const bodyBuf = buffer.slice(bodyStart, bodyEnd);
    const nameMatch = headerText.match(/name="([^"]+)"/i);
    const fileMatch = headerText.match(/filename="([^"]*)"/i);

    if (nameMatch) {
      if (fileMatch && fileMatch[1]) {
        file = {
          fieldName: nameMatch[1],
          fileName: path.basename(fileMatch[1]),
          data: bodyBuf,
        };
      } else {
        fields[nameMatch[1]] = bodyBuf.toString('utf8').trim();
      }
    }
    pos = nextDelim;
  }
  return { fields, file };
}

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

function streamModDownload(res, mod) {
  const filePath = path.join(UPLOADS_DIR, mod.fileName);
  if (!fs.existsSync(filePath)) {
    sendJson(res, 404, { error: 'Mod package file missing on server.', payload: '' });
    return;
  }
  const mods = readDb();
  const idx = mods.findIndex((m) => m.id === mod.id);
  if (idx >= 0) {
    mods[idx].downloads = (mods[idx].downloads || 0) + 1;
    writeDb(mods);
  }
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': stat.size,
    'Content-Disposition': `attachment; filename="${mod.fileName}"`,
    'Access-Control-Allow-Origin': '*',
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Mod-Name, X-Mod-Id, X-Mod-Version, X-Mod-Author, X-Mod-Gd-Version, X-Mod-Description, X-File-Name',
    });
    res.end();
    return;
  }

  const hostHeader = req.headers.host || `${HOST}:${PORT}`;
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const baseUrl = `${proto}://${hostHeader}`;
  const urlObj = new URL(req.url, baseUrl);
  const pathname = decodeURIComponent(urlObj.pathname);

  // =========================================================================
  // IN-GAME CRIMSONTER INDEX API (/v1/*) — serves ONLY Crimsonter-uploaded mods
  // =========================================================================
  if (req.method === 'GET' && pathname === '/v1/mods') {
    const query = (urlObj.searchParams.get('query') || '').trim().toLowerCase();
    const page = Math.max(1, parseInt(urlObj.searchParams.get('page') || '1', 10) || 1);
    const perPage = Math.max(1, Math.min(100, parseInt(urlObj.searchParams.get('per_page') || '10', 10) || 10));

    let mods = readDb();
    if (query) {
      mods = mods.filter((m) =>
        (m.name || '').toLowerCase().includes(query) ||
        (m.id || '').toLowerCase().includes(query) ||
        (m.author || '').toLowerCase().includes(query) ||
        (m.description || '').toLowerCase().includes(query)
      );
    }

    const total = mods.length;
    const start = (page - 1) * perPage;
    const paged = mods.slice(start, start + perPage).map((m) => toInGameMod(m, baseUrl));

    sendJson(res, 200, {
      error: '',
      payload: {
        data: paged,
        count: total,
      },
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/v1/mods/updates') {
    sendJson(res, 200, {
      error: '',
      payload: {
        updates: [],
        deprecations: [],
      },
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/v1/tags') {
    sendJson(res, 200, {
      error: '',
      payload: [],
    });
    return;
  }

  if (req.method === 'GET' && pathname.startsWith('/v1/loader/versions/')) {
    sendJson(res, 200, {
      error: '',
      payload: {
        version: '6.1.0',
        tag: 'v6.1.0',
        commit_hash: 'crimsonter',
        gd: {
          win: '2.2091',
          mac: '2.2091',
          'mac-arm': '2.2091',
          'mac-intel': '2.2091',
          android32: '2.2091',
          android64: '2.2091',
          ios: '2.2091',
        },
        downloads: {
          win: { url: `${baseUrl}/downloads/Crimsonter-Installer.exe`, hash: null },
          mac: { url: `${baseUrl}/downloads/Crimsonter-Installer.exe`, hash: null },
          android32: { url: `${baseUrl}/downloads/Crimsonter-Installer.exe`, hash: null },
          android64: { url: `${baseUrl}/downloads/Crimsonter-Installer.exe`, hash: null },
          ios: { url: `${baseUrl}/downloads/Crimsonter-Installer.exe`, hash: null },
          resources: { url: `${baseUrl}/downloads/Crimsonter-Installer.exe`, hash: null },
        },
      },
    });
    return;
  }

  const v1LogoMatch = pathname.match(/^\/v1\/mods\/([^/]+)\/logo$/);
  if (req.method === 'GET' && v1LogoMatch) {
    if (fs.existsSync(DEFAULT_LOGO_PNG)) {
      const buf = fs.readFileSync(DEFAULT_LOGO_PNG);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length });
      res.end(buf);
    } else {
      res.writeHead(404);
      res.end();
    }
    return;
  }

  const v1VerDlMatch = pathname.match(/^\/v1\/mods\/([^/]+)\/versions\/([^/]+)\/download$/);
  if (req.method === 'GET' && v1VerDlMatch) {
    const id = decodeURIComponent(v1VerDlMatch[1]);
    const mod = readDb().find((m) => m.id === id);
    if (!mod) {
      sendJson(res, 404, { error: 'Mod not found.', payload: '' });
      return;
    }
    streamModDownload(res, mod);
    return;
  }

  const v1VerMatch = pathname.match(/^\/v1\/mods\/([^/]+)\/versions\/([^/]+)$/);
  if (req.method === 'GET' && v1VerMatch) {
    const id = decodeURIComponent(v1VerMatch[1]);
    const mod = readDb().find((m) => m.id === id);
    if (!mod) {
      sendJson(res, 404, { error: 'Mod not found.', payload: '' });
      return;
    }
    sendJson(res, 200, { error: '', payload: toInGameVersion(mod, baseUrl) });
    return;
  }

  const v1ModMatch = pathname.match(/^\/v1\/mods\/([^/]+)$/);
  if (req.method === 'GET' && v1ModMatch) {
    const id = decodeURIComponent(v1ModMatch[1]);
    const mod = readDb().find((m) => m.id === id);
    if (!mod) {
      sendJson(res, 404, { error: 'Mod not found.', payload: '' });
      return;
    }
    sendJson(res, 200, { error: '', payload: toInGameMod(mod, baseUrl) });
    return;
  }

  // =========================================================================
  // OWNER AUTH & MOD DELETION API (/api/owner/*, DELETE /api/mods/:id)
  // =========================================================================
  if (req.method === 'POST' && pathname === '/api/owner/login') {
    readJsonBody(req)
      .then((body) => {
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        const passA = Buffer.from(password);
        const passB = Buffer.from(OWNER_PASSWORD);
        const passOk = passA.length === passB.length && crypto.timingSafeEqual(passA, passB);

        if (email !== OWNER_EMAIL || !passOk) {
          sendJson(res, 401, { error: 'Invalid owner email or passkey.' });
          return;
        }
        const token = createOwnerToken(OWNER_EMAIL);
        sendJson(res, 200, { ok: true, email: OWNER_EMAIL, token });
      })
      .catch((err) => sendJson(res, 400, { error: err.message }));
    return;
  }

  if (req.method === 'GET' && pathname === '/api/owner/me') {
    const owner = verifyOwnerRequest(req);
    if (!owner) {
      sendJson(res, 401, { isOwner: false });
      return;
    }
    sendJson(res, 200, { isOwner: true, email: owner.email });
    return;
  }

  const delMatch = pathname.match(/^\/api\/mods\/([^/]+)$/);
  if (req.method === 'DELETE' && delMatch) {
    const owner = verifyOwnerRequest(req);
    if (!owner) {
      sendJson(res, 401, { error: 'Owner sign-in required to delete mods.' });
      return;
    }
    const id = decodeURIComponent(delMatch[1]);
    const mods = readDb();
    const idx = mods.findIndex((m) => m.id === id);
    if (idx === -1) {
      sendJson(res, 404, { error: 'Mod not found.' });
      return;
    }
    const [removed] = mods.splice(idx, 1);
    writeDb(mods);
    const filePath = path.join(UPLOADS_DIR, removed.fileName);
    if (fs.existsSync(filePath)) {
      try { fs.unlinkSync(filePath); } catch {}
    }
    sendJson(res, 200, { ok: true, deletedId: id, name: removed.name });
    return;
  }

  // =========================================================================
  // WEBSITE REGISTRY & UPLOAD API (/api/mods/*)
  // =========================================================================
  if (req.method === 'GET' && pathname === '/api/mods') {
    const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
    const format = (urlObj.searchParams.get('format') || '').trim().toLowerCase();
    let mods = readDb();

    if (format === 'crim' || format === 'geode') {
      mods = mods.filter((m) => m.format === format);
    }
    if (q) {
      mods = mods.filter((m) =>
        (m.name || '').toLowerCase().includes(q) ||
        (m.id || '').toLowerCase().includes(q) ||
        (m.author || '').toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q)
      );
    }

    mods.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
    sendJson(res, 200, {
      server: 'Crimsonter In-Game Mod Registry',
      gdVersion: '2.2091',
      count: mods.length,
      mods,
    });
    return;
  }

  // Self-updater metadata for in-game Crimsonter UI (both Windows PC & Android)
  if (req.method === 'GET' && pathname === '/api/crimsonter/latest') {
    const coreFile = path.join(WEBSITE_DIR, 'downloads', 'crimsonter.core.geode');
    const available = fs.existsSync(coreFile);
    sendJson(res, 200, {
      version: '1.1.0',
      changelog: 'Fixed level-open crash on mobile & PC + added 1-click automatic in-game updates!',
      downloadUrl: '/downloads/crimsonter.core.geode',
      available,
      universal: true,
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/mods/upload') {
    const chunks = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_UPLOAD_BYTES) {
        aborted = true;
        sendJson(res, 413, { error: 'File too large (max 50 MB).' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      try {
        const rawBuf = Buffer.concat(chunks);
        const contentType = req.headers['content-type'] || '';
        let fields = {};
        let file = null;

        if (contentType.includes('multipart/form-data')) {
          const bMatch = contentType.match(/boundary=([^;\s]+)/i);
          if (!bMatch) {
            sendJson(res, 400, { error: 'Missing multipart boundary.' });
            return;
          }
          const parsed = parseMultipart(rawBuf, bMatch[1].replace(/^"|"$/g, ''));
          fields = parsed.fields;
          file = parsed.file;
        } else {
          file = {
            fileName: path.basename(req.headers['x-file-name'] || 'mod.crim'),
            data: rawBuf,
          };
          fields = {
            name: req.headers['x-mod-name'] || '',
            id: req.headers['x-mod-id'] || '',
            version: req.headers['x-mod-version'] || '1.0.0',
            author: req.headers['x-mod-author'] || 'Community Dev',
            gdVersion: req.headers['x-mod-gd-version'] || '2.2091',
            description: req.headers['x-mod-description'] || '',
          };
        }

        if (!file || !file.data || file.data.length === 0) {
          sendJson(res, 400, { error: 'Please attach a .crim or .geode mod file.' });
          return;
        }

        const ext = path.extname(file.fileName).toLowerCase();
        if (ext !== '.crim' && ext !== '.geode') {
          sendJson(res, 400, { error: 'Only .crim and .geode mod files are accepted.' });
          return;
        }

        const baseName = path.basename(file.fileName, ext);
        const name = (fields.name || baseName).slice(0, 80);
        const author = (fields.author || 'Community Dev').slice(0, 60);
        const modId = sanitizeModId(fields.id, author, baseName);
        const version = normalizeSemver(fields.version || '1.0.0');
        const gdVersion = (fields.gdVersion || '2.2091').slice(0, 20);
        const description = (fields.description || 'Uploaded to the Crimsonter Mod Registry.').slice(0, 320);

        const storedFileName = `${modId}-${version}${ext}`;
        const storedPath = path.join(UPLOADS_DIR, storedFileName);
        fs.writeFileSync(storedPath, file.data);

        const sha256 = crypto.createHash('sha256').update(file.data).digest('hex');
        const mods = readDb();
        const existingIdx = mods.findIndex((m) => m.id === modId);
        const prevDownloads = existingIdx >= 0 ? (mods[existingIdx].downloads || 0) : 0;

        const record = {
          id: modId,
          name,
          author,
          version,
          gdVersion,
          description,
          format: ext.slice(1),
          fileName: storedFileName,
          originalFileName: file.fileName,
          size: file.data.length,
          sha256,
          downloads: prevDownloads,
          uploadedAt: new Date().toISOString(),
          downloadUrl: `/api/mods/${encodeURIComponent(modId)}/download`,
        };

        if (existingIdx >= 0) {
          mods[existingIdx] = record;
        } else {
          mods.unshift(record);
        }
        writeDb(mods);

        sendJson(res, 201, { ok: true, mod: record });
      } catch (err) {
        sendJson(res, 500, { error: 'Upload failed: ' + err.message });
      }
    });
    return;
  }

  const dlMatch = pathname.match(/^\/api\/mods\/([^/]+)\/download$/);
  if (req.method === 'GET' && dlMatch) {
    const id = decodeURIComponent(dlMatch[1]);
    const mod = readDb().find((m) => m.id === id);
    if (!mod) {
      sendJson(res, 404, { error: 'Mod not found.' });
      return;
    }
    streamModDownload(res, mod);
    return;
  }

  // Static website files
  let relPath = pathname === '/' ? '/index.html' : pathname;
  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(WEBSITE_DIR, safePath);

  if (!fullPath.startsWith(WEBSITE_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(fullPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const headers = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
    };
    if (ext === '.exe' || ext === '.apk') {
      headers['Content-Disposition'] = `attachment; filename="${path.basename(fullPath)}"`;
    }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(fullPath).pipe(res);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Crimsonter In-Game Mod Server & Website running at http://${HOST}:${PORT}`);
});
