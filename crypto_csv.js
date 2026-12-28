/**
 * Pure local CSV/TSV parser and WebCrypto PBKDF2 + AES-256-GCM encrypted vault helpers.
 */
(function (root) {
  const DEFAULT_KDF_ITERATIONS = 600000;
  const LEGACY_KDF_ITERATIONS = 120000;
  const MIN_PASSPHRASE_LENGTH = 8;

  const HEADER_ALIASES = {
    email: 'email', 'e-mail': 'email', mail: 'email', username: 'email', user: 'email',
    account: 'email', login: 'email', '账号': 'email', '用户名': 'email', 'fb账号': 'email', '登录账号': 'email',
    password: 'password', pass: 'password', pwd: 'password', '密码': 'password', 'fb密码': 'password', '登录密码': 'password',
    fb_name: 'fb_name', 'fb名字': 'fb_name', '名称': 'fb_name', '名字': 'fb_name', '姓名': 'fb_name',
    group: 'group', '分组': 'group', flow: 'group',
    website: 'website', domain: 'website', '网址': 'website', '网站': 'website',
    mail_email: 'mail_email', '邮箱账号': 'mail_email', '邮箱登录账号': 'mail_email',
  };

  function decodeTextBuffer(buf) {
    for (const enc of ['utf-8', 'gb18030']) {
      try {
        const dec = new TextDecoder(enc, { fatal: true });
        let text = dec.decode(buf);
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
        return text;
      } catch { /* fallback */ }
    }
    return new TextDecoder('utf-8').decode(buf);
  }

  function detectDelimiter(firstLine) {
    const tabs = (firstLine.match(/\t/g) || []).length;
    const commas = (firstLine.match(/,/g) || []).length;
    return tabs > commas ? '\t' : ',';
  }

  function parseTableRows(text) {
    const clean = String(text || '').replace(/^\uFEFF/, '');
    const firstLine = clean.split(/\r?\n/, 1)[0] || '';
    const sep = detectDelimiter(firstLine);
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"' && clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === sep) {
        row.push(cell);
        cell = '';
      } else if (ch === '\r') {
        /* skip */
      } else if (ch === '\n') {
        row.push(cell);
        if (row.some((c) => c.trim() !== '')) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
    }
    return rows;
  }

  function looksLikeEmail(s) {
    const v = String(s || '').trim();
    if (!v || /\s/.test(v) || /^https?:\/\//i.test(v)) return false;
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
  }

  function parseAccountsFromText(text) {
    const rows = parseTableRows(text);
    if (!rows.length) throw new Error('未检测到有效数据行');

    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const colMap = {};
    for (let i = 0; i < headers.length; i++) {
      const canonical = HEADER_ALIASES[headers[i]];
      if (canonical && !Object.values(colMap).includes(canonical)) {
        colMap[i] = canonical;
      }
    }

    const hasHeader = Object.values(colMap).includes('email') && Object.values(colMap).includes('password');
    const parsed = [];

    if (hasHeader) {
      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        const mapped = {};
        for (const [idx, key] of Object.entries(colMap)) {
          mapped[key] = (row[Number(idx)] || '').trim();
        }
        const email = mapped.email || mapped.mail_email || '';
        const password = mapped.password || '';
        if (!email || !password) continue;
        parsed.push({
          email,
          password,
          fb_name: mapped.fb_name || email,
          group: mapped.group || '已导入',
          website: mapped.website || '',
          has_password: true,
        });
      }
    } else {
      const startIdx = Object.keys(colMap).length >= 2 ? 1 : 0;
      for (let r = startIdx; r < rows.length; r++) {
        let cells = rows[r].map((c) => c.trim());
        if (cells.length === 1 && (cells[0].includes(',') || cells[0].includes('\t'))) {
          cells = cells[0].split(cells[0].includes('\t') ? '\t' : ',').map((c) => c.trim());
        }
        const nonEmpty = cells.filter(Boolean);
        if (nonEmpty.length < 2) continue;

        let email = '';
        let password = '';
        let fb_name = '';

        if (cells.length === 2) {
          [email, password] = nonEmpty;
          fb_name = email;
        } else if (cells.length === 3) {
          if (looksLikeEmail(cells[1])) {
            fb_name = cells[0] || cells[1];
            email = cells[1];
            password = cells[2];
          } else {
            email = cells[0];
            password = cells[1];
            fb_name = cells[2] || email;
          }
        } else {
          const emailIdx = cells.findIndex((c) => looksLikeEmail(c));
          if (emailIdx >= 0 && emailIdx + 1 < cells.length && cells[emailIdx + 1]) {
            email = cells[emailIdx];
            password = cells[emailIdx + 1];
            const prev = emailIdx > 0 ? cells[emailIdx - 1] : '';
            fb_name = prev && !/^https?:\/\//i.test(prev) ? prev : email;
          }
        }

        if (!email || !password) continue;
        parsed.push({ email, password, fb_name: fb_name || email, group: '粘贴导入', website: '', has_password: true });
      }
    }

    if (!parsed.length) {
      throw new Error('未能识别出有效的“账号 + 密码”列，请检查是否包含账号与密码');
    }
    return parsed;
  }

  function sanitizeVaultItems(rawList) {
    if (!Array.isArray(rawList)) return [];
    const clean = [];
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const email = String(item.email || '').trim();
      if (!email) continue;
      clean.push({
        email,
        password: String(item.password || ''),
        fb_name: String(item.fb_name || email).trim() || email,
        group: String(item.group || '已导入').trim() || '已导入',
        website: String(item.website || '').trim(),
        has_password: item.has_password !== false,
      });
    }
    return clean;
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function getWebCrypto() {
    const c = root.crypto || globalThis.crypto;
    if (!c || !c.subtle) throw new Error('当前环境不支持 WebCrypto 加密');
    return c;
  }

  async function deriveKey(passphrase, saltBytes, iterations = DEFAULT_KDF_ITERATIONS) {
    const c = getWebCrypto();
    const iter = Math.max(100000, Math.min(Number(iterations) || DEFAULT_KDF_ITERATIONS, 2000000));
    const enc = new TextEncoder();
    const keyMat = await c.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    return c.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: iter, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  function isSupportedVaultFormat(fmt) {
    return fmt === 'credential-vault-v1' || fmt === 'muse-vault-v1';
  }

  async function encryptVaultItems(items, passphrase) {
    if (!passphrase || passphrase.length < MIN_PASSPHRASE_LENGTH) {
      throw new Error(`为防止暴力破解，请设置至少 ${MIN_PASSPHRASE_LENGTH} 位的解锁口令`);
    }
    const safeItems = sanitizeVaultItems(items);
    const c = getWebCrypto();
    const salt = c.getRandomValues(new Uint8Array(16));
    const iv = c.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(passphrase, salt, DEFAULT_KDF_ITERATIONS);
    const plain = new TextEncoder().encode(JSON.stringify(safeItems));
    const cipherBuf = await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
    return {
      format: 'credential-vault-v1',
      iter: DEFAULT_KDF_ITERATIONS,
      count: safeItems.length,
      updated_at: new Date().toISOString(),
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      data: bytesToBase64(new Uint8Array(cipherBuf)),
    };
  }

  async function decryptVaultPayload(payload, passphrase) {
    if (!payload || !isSupportedVaultFormat(payload.format) || !payload.salt || !payload.iv || !payload.data) {
      throw new Error('不是有效的 .cvault / .musevault 加密同步包');
    }
    if (!passphrase) throw new Error('请输入解锁口令');
    const c = getWebCrypto();
    const iterations = Number(payload.iter) || LEGACY_KDF_ITERATIONS;
    const key = await deriveKey(passphrase, base64ToBytes(payload.salt), iterations);
    try {
      const plainBuf = await c.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(payload.iv) },
        key,
        base64ToBytes(payload.data)
      );
      const parsed = JSON.parse(new TextDecoder().decode(plainBuf));
      if (!Array.isArray(parsed)) throw new Error('加密包格式异常');
      return sanitizeVaultItems(parsed);
    } catch (e) {
      if (e && e.name === 'OperationError') throw new Error('解锁口令不正确，请重新输入');
      throw e;
    }
  }

  const api = {
    MIN_PASSPHRASE_LENGTH,
    isSupportedVaultFormat,
    decodeTextBuffer,
    parseAccountsFromText,
    sanitizeVaultItems,
    encryptVaultItems,
    decryptVaultPayload,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CredentialVaultCrypto = api;
})(typeof window !== 'undefined' ? window : globalThis);
