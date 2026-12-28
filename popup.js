const state = {
  items: [],
  selectedEmails: new Set(),
  pendingSyncPayload: null,
};

const isPickerWindow = new URLSearchParams(window.location.search).get('picker') === '1';
const el = (id) => document.getElementById(id);

function showBoxMsg(id, text, kind = '') {
  const box = el(id);
  if (!box) return;
  if (!text) {
    box.className = 'msg';
    box.textContent = '';
    return;
  }
  box.textContent = text;
  box.className = `msg show ${kind}`.trim();
}

function setPoolBadge(text, kind = '') {
  const b = el('poolBadge');
  b.textContent = text;
  b.className = `badge ${kind}`.trim();
}

function updateSelectedCounter() {
  const n = state.selectedEmails.size;
  el('selCount').textContent = `已选 ${n} 个`;
  el('dryRunBtn').disabled = n === 0;
  el('runBatchBtn').disabled = n === 0;
}

async function saveSessionVault(items) {
  try {
    if (chrome?.storage?.session) {
      await chrome.storage.session.set({ vaultItems: items });
    }
  } catch { /* ignore */ }
}

async function savePrefs() {
  try {
    await chrome.storage.local.set({
      websiteInput: el('websiteInput').value.trim() || 'facebook.com',
      nameRule: el('nameRuleSelect').value,
    });
  } catch { /* ignore */ }
}

async function checkEncryptedSavedBox() {
  try {
    const localData = await chrome.storage.local.get(['encryptedVault']);
    const ev = localData.encryptedVault;
    if (ev && window.CredentialVaultCrypto.isSupportedVaultFormat(ev.format)) {
      const cnt = ev.count || 0;
      el('unlockSavedHint').textContent = `🔒 检测到本机已加密保存 ${cnt} 条账密，输入口令点「解锁恢复」（无需重导表格）：`;
      el('unlockSavedBox').style.display = 'block';
      return true;
    }
  } catch { /* ignore */ }
  el('unlockSavedBox').style.display = 'none';
  return false;
}

async function initPopup() {
  try {
    const prefs = await chrome.storage.local.get(['websiteInput', 'nameRule']);
    if (prefs.websiteInput) el('websiteInput').value = prefs.websiteInput;
    if (prefs.nameRule) el('nameRuleSelect').value = prefs.nameRule;
  } catch { /* ignore */ }

  await checkEncryptedSavedBox();

  try {
    if (chrome?.storage?.session) {
      const ses = await chrome.storage.session.get(['vaultItems']);
      if (Array.isArray(ses.vaultItems) && ses.vaultItems.length > 0) {
        state.items = window.CredentialVaultCrypto.sanitizeVaultItems(ses.vaultItems);
        setPoolBadge(`已就绪 ${state.items.length} 条`, 'ok');
        rebuildGroupFilter();
        renderAccountList();
        showBoxMsg('importMsg', `已从当前浏览器会话内存恢复 ${state.items.length} 条账密。`, 'ok');
      }
    }
  } catch { /* ignore */ }
}

function rebuildGroupFilter() {
  const sel = el('groupFilter');
  const prev = sel.value;
  const groups = Array.from(new Set(state.items.map((x) => x.group || '未分组'))).sort();
  sel.innerHTML = '<option value="">全部分组</option>';
  for (const g of groups) {
    const opt = document.createElement('option');
    opt.value = g;
    opt.textContent = g;
    sel.appendChild(opt);
  }
  if (groups.includes(prev)) sel.value = prev;
}

function getFilteredItems() {
  const q = el('searchInput').value.trim().toLowerCase();
  const grp = el('groupFilter').value;
  return state.items.filter((it) => {
    if (grp && (it.group || '未分组') !== grp) return false;
    if (!q) return true;
    return `${it.fb_name || ''} ${it.email || ''} ${it.group || ''}`.toLowerCase().includes(q);
  });
}

function renderAccountList() {
  const container = el('accountList');
  if (!state.items.length) {
    container.innerHTML = '<div style="padding:16px; text-align:center;" class="muted">请先在上方导入表格、粘贴账密或解锁已保存的加密库</div>';
    return;
  }
  const rows = getFilteredItems();
  if (!rows.length) {
    container.innerHTML = '<div style="padding:16px; text-align:center;" class="muted">没有符合条件的账号</div>';
    return;
  }
  const visible = rows.slice(0, 200);
  const frag = document.createDocumentFragment();
  for (const it of visible) {
    const label = document.createElement('label');
    label.className = 'item';

    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = state.selectedEmails.has(it.email);
    chk.addEventListener('change', () => {
      if (chk.checked) state.selectedEmails.add(it.email);
      else state.selectedEmails.delete(it.email);
      updateSelectedCounter();
    });

    const main = document.createElement('div');
    main.className = 'item-main';
    const nameDiv = document.createElement('div');
    nameDiv.className = 'item-name';
    nameDiv.textContent = it.fb_name || it.email;
    const emailDiv = document.createElement('div');
    emailDiv.className = 'item-email';
    emailDiv.textContent = `${it.email} · ${it.group || '未分组'}`;
    main.appendChild(nameDiv);
    main.appendChild(emailDiv);

    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = '已就绪';

    label.appendChild(chk);
    label.appendChild(main);
    label.appendChild(tag);
    frag.appendChild(label);
  }
  container.innerHTML = '';
  container.appendChild(frag);
  if (rows.length > 200) {
    const hint = document.createElement('div');
    hint.className = 'muted';
    hint.style.cssText = 'padding:6px 8px; text-align:center;';
    hint.textContent = `当前匹配 ${rows.length} 条，仅展示前 200 条，请用搜索或上方名字框缩小范围`;
    container.appendChild(hint);
  }
}

async function mergeOfflineItems(newItems, autoSelectAll = false) {
  const byEmail = new Map(state.items.map((it) => [it.email.toLowerCase(), it]));
  let added = 0;
  let updated = 0;
  for (const item of newItems) {
    const k = item.email.toLowerCase();
    if (byEmail.has(k)) updated++;
    else added++;
    byEmail.set(k, item);
    if (autoSelectAll) state.selectedEmails.add(item.email);
  }
  state.items = Array.from(byEmail.values());
  await saveSessionVault(state.items);
  setPoolBadge(`已就绪 ${state.items.length} 条`, 'ok');
  rebuildGroupFilter();
  updateSelectedCounter();
  renderAccountList();
  return { added, updated, total: state.items.length };
}

async function handleFileObject(file) {
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const text = window.CredentialVaultCrypto.decodeTextBuffer(buf);

    if (text.trim().startsWith('{')) {
      let maybePayload = null;
      try { maybePayload = JSON.parse(text); } catch { maybePayload = null; }
      if (maybePayload && window.CredentialVaultCrypto.isSupportedVaultFormat(maybePayload.format)) {
        state.pendingSyncPayload = maybePayload;
        const pass = el('vaultPassInput').value || el('unlockPassInput').value;
        if (pass) {
          const decoded = await window.CredentialVaultCrypto.decryptVaultPayload(maybePayload, pass);
          state.pendingSyncPayload = null;
          await mergeOfflineItems(decoded, false);
          await chrome.storage.local.set({ encryptedVault: maybePayload });
          await checkEncryptedSavedBox();
          showBoxMsg('importMsg', `加密同步包解锁成功！已同步并记住 ${decoded.length} 条账密。`, 'ok');
          return;
        }
        el('unlockSavedHint').textContent = `📦 已读入同步包（含 ${maybePayload.count || '?'} 条），请在下方输入口令后点「解锁恢复」：`;
        el('unlockSavedBox').style.display = 'block';
        el('unlockPassInput').focus();
        showBoxMsg('importMsg', '同步包已读入，请输入创建同步包时的解锁口令后点「解锁恢复」。', 'warn');
        return;
      }
    }

    const parsed = window.CredentialVaultCrypto.parseAccountsFromText(text);
    const autoCheck = parsed.length <= 20;
    const res = await mergeOfflineItems(parsed, autoCheck);
    const msg = isPickerWindow
      ? `导入成功（新增 ${res.added}，更新 ${res.updated}，共 ${res.total} 条）！如需下次免重导，可在下方设至少 8 位口令点「加密保存」，再回网页使用。`
      : `表格导入成功：新增 ${res.added}，更新 ${res.updated}（共 ${res.total} 条）。在下方设至少 8 位口令点「加密保存」后关闭浏览器也不会丢失。`;
    showBoxMsg('importMsg', msg, 'ok');
  } catch (err) {
    showBoxMsg('importMsg', `导入失败：${err.message}`, 'err');
  }
}

async function handleUnlock() {
  const pass = el('unlockPassInput').value;
  if (!pass) {
    showBoxMsg('importMsg', '请先输入解锁口令', 'warn');
    return;
  }
  try {
    let payload = state.pendingSyncPayload;
    if (!payload) {
      const localData = await chrome.storage.local.get(['encryptedVault']);
      payload = localData.encryptedVault;
    }
    if (!payload) {
      showBoxMsg('importMsg', '当前没有待解锁的本地加密库', 'warn');
      return;
    }
    const decoded = await window.CredentialVaultCrypto.decryptVaultPayload(payload, pass);
    if (state.pendingSyncPayload) {
      await chrome.storage.local.set({ encryptedVault: payload });
      state.pendingSyncPayload = null;
    }
    el('vaultPassInput').value = pass;
    el('unlockPassInput').value = '';
    await mergeOfflineItems(decoded, false);
    await checkEncryptedSavedBox();
    showBoxMsg('importMsg', `解锁成功！已恢复 ${decoded.length} 条账密。`, 'ok');
  } catch (err) {
    showBoxMsg('importMsg', err.message, 'err');
  }
}

async function saveEncryptedLocally() {
  if (!state.items.length) {
    showBoxMsg('importMsg', '当前还没有账密可保存，请先导入表格或粘贴账密', 'warn');
    return;
  }
  const pass = el('vaultPassInput').value;
  try {
    const encrypted = await window.CredentialVaultCrypto.encryptVaultItems(state.items, pass);
    await chrome.storage.local.set({ encryptedVault: encrypted });
    await checkEncryptedSavedBox();
    showBoxMsg('importMsg', `已使用 AES-256-GCM 加密保存 ${state.items.length} 条账密，下次重开浏览器输口令解锁即可！`, 'ok');
  } catch (err) {
    showBoxMsg('importMsg', err.message, 'err');
  }
}

async function exportSyncBundle() {
  if (!state.items.length) {
    showBoxMsg('importMsg', '当前还没有账密可导出，请先导入或解锁', 'warn');
    return;
  }
  const pass = el('vaultPassInput').value;
  try {
    const encrypted = await window.CredentialVaultCrypto.encryptVaultItems(state.items, pass);
    const blob = new Blob([JSON.stringify(encrypted)], { type: 'application/json;charset=utf-8' });
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = 'credentials-sync.cvault';
    a.click();
    setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    showBoxMsg('importMsg', `已导出加密同步包（含 ${state.items.length} 条），拖到其他浏览器/电脑输入口令即可还原。`, 'ok');
  } catch (err) {
    showBoxMsg('importMsg', err.message, 'err');
  }
}

function matchPastedNames() {
  if (!state.items.length) {
    showBoxMsg('statusMsg', '请先加载账密列表', 'warn');
    return;
  }
  const raw = el('filterNamesInput').value;
  const queries = raw.split(/[\r\n,，;；\t]+/).map((s) => s.trim()).filter(Boolean);
  if (!queries.length) {
    showBoxMsg('statusMsg', '请先输入或粘贴要勾选的名字或账号', 'warn');
    return;
  }
  let matchedCount = 0;
  const missing = [];
  for (const q of queries) {
    const ql = q.toLowerCase();
    const hit = state.items.find((x) => x.email.toLowerCase() === ql)
      || state.items.find((x) => (x.fb_name || '').trim().toLowerCase() === ql)
      || state.items.find((x) => `${x.fb_name || ''} ${x.email}`.toLowerCase().includes(ql));
    if (hit) {
      state.selectedEmails.add(hit.email);
      matchedCount++;
    } else {
      missing.push(q);
    }
  }
  updateSelectedCounter();
  renderAccountList();
  const msg = missing.length
    ? `匹配并勾选 ${matchedCount} 个；未找到 ${missing.length} 个（${missing.join('、')}）`
    : `匹配并勾选 ${matchedCount} 个`;
  showBoxMsg('statusMsg', msg, missing.length ? 'warn' : 'ok');
}

function buildDisplayName(item, rule) {
  const fb = (item.fb_name || '').trim();
  const em = (item.email || '').trim();
  if (rule === 'email') return em;
  if (rule === 'fb_name_email') return fb && fb !== em ? `${fb} - ${em}` : em;
  return fb || em;
}

async function startFill(dryRun) {
  const selectedRows = state.items.filter((it) => state.selectedEmails.has(it.email) && it.password);
  if (!selectedRows.length) {
    showBoxMsg('statusMsg', '请先勾选至少 1 个带密码的账号', 'warn');
    return;
  }
  if (!dryRun && selectedRows.length > 100) {
    showBoxMsg('statusMsg', '单批最多填入 100 条，请分批勾选', 'warn');
    return;
  }
  await savePrefs();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !/^https?:/i.test(tab.url || '')) {
    showBoxMsg('statusMsg', '请先切换到已经打开目标管理页面的浏览器标签页，再点按钮', 'warn');
    return;
  }

  const websiteDefault = el('websiteInput').value.trim() || 'facebook.com';
  const nameRule = el('nameRuleSelect').value;
  const targetRows = dryRun ? [selectedRows[0]] : selectedRows;
  let fillItems = targetRows.map((m) => ({
    website: websiteDefault,
    name: buildDisplayName(m, nameRule),
    account: m.email,
    password: m.password,
  }));
  const skipExisting = el('skipExisting').checked;

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: runBatchFillInVaultPage,
      args: [{ items: fillItems, dryRun, skipExisting }],
    });
    fillItems.forEach((x) => { x.password = ''; });
    fillItems = [];
    showBoxMsg(
      'statusMsg',
      dryRun ? '已把第 1 条试填进网页，请核对无误后再点「开始批量添加并保存」' : `已启动网页内自动批量添加（共 ${targetRows.length} 条），请看网页右上角进度提示`,
      'ok'
    );
  } catch (err) {
    fillItems.forEach((x) => { x.password = ''; });
    fillItems = [];
    showBoxMsg('statusMsg', `注入当前标签页失败：${err.message}`, 'err');
  }
}

/**
 * Injected into active credential-vault page; validates target UI context before typing any secret.
 */
async function runBatchFillInVaultPage(cfg) {
  if (window.__VAULT_BATCH_FILL_RUNNING__) {
    alert('当前页面正在批量添加中，请先等待完成或点击右上角“停止”。');
    return;
  }
  window.__VAULT_BATCH_FILL_RUNNING__ = true;
  window.__VAULT_BATCH_FILL_STOP__ = false;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isVisible = (node) => {
    if (!node || !node.isConnected) return false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  function createHud() {
    const old = document.getElementById('__vault_batch_hud__');
    if (old) old.remove();
    const hud = document.createElement('div');
    hud.id = '__vault_batch_hud__';
    hud.style.cssText = [
      'position:fixed', 'top:16px', 'right:16px', 'z-index:2147483647',
      'width:320px', 'background:#ffffff', 'color:#111827',
      'border:1px solid #cbd5e1', 'border-radius:12px',
      'box-shadow:0 10px 30px rgba(0,0,0,0.16)', 'padding:12px 14px',
      'font-family:"Microsoft YaHei",system-ui,sans-serif', 'font-size:13px'
    ].join(';');
    hud.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <strong style="font-size:14px;">凭证批量填充</strong>
        <button id="__vault_hud_btn__" style="border:none;border-radius:6px;padding:4px 10px;background:#fee2e2;color:#991b1b;cursor:pointer;font-size:12px;">停止</button>
      </div>
      <div id="__vault_hud_text__" style="color:#374151;line-height:1.5;">准备开始...</div>
    `;
    document.body.appendChild(hud);
    const btn = hud.querySelector('#__vault_hud_btn__');
    const txt = hud.querySelector('#__vault_hud_text__');
    btn.onclick = () => {
      if (window.__VAULT_BATCH_FILL_RUNNING__) {
        window.__VAULT_BATCH_FILL_STOP__ = true;
        btn.textContent = '正在停止...';
        btn.disabled = true;
      } else {
        hud.remove();
      }
    };
    return {
      setText: (s, color = '#374151') => { txt.style.color = color; txt.textContent = s; },
      finish: (s, isErr = false) => {
        txt.style.color = isErr ? '#b91c1c' : '#047857';
        txt.textContent = s;
        btn.disabled = false;
        btn.textContent = '关闭';
        btn.style.background = '#e5e7eb';
        btn.style.color = '#111827';
      },
    };
  }

  function findCredentialModalInputs() {
    const visibleInputs = Array.from(document.querySelectorAll('input')).filter(
      (inp) => isVisible(inp) && !inp.disabled && !inp.readOnly && !['checkbox', 'radio', 'file', 'hidden'].includes((inp.type || '').toLowerCase())
    );
    const findByLabels = (labels) => {
      const labelNodes = Array.from(document.querySelectorAll('label, span, div, p, td, th')).filter((n) => {
        if (!isVisible(n)) return false;
        if (n.children.length > 2) return false;
        const t = (n.textContent || '').replace(/[:：\s*]/g, '');
        return labels.includes(t);
      });
      for (const lbl of labelNodes) {
        let cur = lbl;
        for (let depth = 0; depth < 5 && cur && cur !== document.body; depth++) {
          const inps = Array.from(cur.querySelectorAll('input')).filter((i) => visibleInputs.includes(i));
          if (inps.length === 1) return inps[0];
          cur = cur.parentElement;
        }
      }
      return null;
    };

    const website = findByLabels(['网址', '网站']);
    const name = findByLabels(['名称', '名字']);
    const account = findByLabels(['账号', '用户名', '邮箱']);
    const password = findByLabels(['密码']);

    if (website && name && account && password) {
      return { website, name, account, password };
    }
    const pwdIdx = visibleInputs.findIndex((i) => (i.type || '').toLowerCase() === 'password');
    if (pwdIdx >= 3) {
      return {
        website: website || visibleInputs[pwdIdx - 3],
        name: name || visibleInputs[pwdIdx - 2],
        account: account || visibleInputs[pwdIdx - 1],
        password: password || visibleInputs[pwdIdx],
      };
    }
    return null;
  }

  function findAddButtons() {
    return Array.from(document.querySelectorAll('button, [role="button"], a, div, span')).filter((b) => {
      if (!isVisible(b) || b.closest('#__vault_batch_hud__')) return false;
      if (b.children.length > 2) return false;
      const t = (b.textContent || '').replace(/\s+/g, '');
      if (t !== '添加' && t !== '保存') return false;
      const isClickableTag = b.tagName === 'BUTTON' || b.getAttribute('role') === 'button' || b.tagName === 'A';
      if (isClickableTag) return true;
      return window.getComputedStyle(b).cursor === 'pointer';
    });
  }

  function findCancelButton() {
    return Array.from(document.querySelectorAll('button, [role="button"], a, div, span')).find((b) => {
      if (!isVisible(b) || b.closest('#__vault_batch_hud__')) return false;
      if (b.children.length > 2) return false;
      return (b.textContent || '').replace(/\s+/g, '') === '取消';
    }) || null;
  }

  function findModalSubmitAddButton() {
    const cancel = findCancelButton();
    const adds = findAddButtons();
    if (!adds.length) return null;
    if (cancel) {
      let cur = cancel.parentElement;
      for (let d = 0; d < 3 && cur && cur !== document.body; d++) {
        const sibling = adds.find((b) => b !== cancel && cur.contains(b));
        if (sibling) return sibling;
        cur = cur.parentElement;
      }
    }
    return adds[adds.length - 1];
  }

  function findOuterAddButton() {
    const adds = findAddButtons();
    if (!adds.length) return null;
    const headings = Array.from(document.querySelectorAll('h1,h2,h3,div,span')).filter(
      (n) => isVisible(n) && !n.closest('#__vault_batch_hud__') && (n.textContent || '').includes('安全凭证存储空间')
    );
    const anchor = headings[headings.length - 1];
    if (anchor) {
      let cur = anchor.parentElement;
      for (let i = 0; i < 6 && cur && cur !== document.body; i++) {
        const hit = adds.find((b) => cur.contains(b));
        if (hit) return hit;
        cur = cur.parentElement;
      }
    }
    return adds[0];
  }

  function setNativeInputValue(input, val) {
    input.focus();
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (proto && proto.set) proto.set.call(input, val);
    else input.value = val;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function getListContainerText() {
    const headings = Array.from(document.querySelectorAll('h1,h2,h3,div,span')).filter(
      (n) => isVisible(n) && !n.closest('#__vault_batch_hud__') && (n.textContent || '').includes('安全凭证存储空间')
    );
    const anchor = headings[headings.length - 1];
    if (anchor) {
      let cur = anchor;
      for (let i = 0; i < 6 && cur && cur.parentElement && cur.parentElement !== document.body; i++) {
        cur = cur.parentElement;
        if ((cur.innerText || '').includes('安全存储密码') || (cur.innerText || '').includes('密码管理')) {
          return cur.innerText || '';
        }
      }
    }
    return document.body.innerText || '';
  }

  function isItemAlreadySaved(item) {
    const raw = getListContainerText();
    const lower = raw.toLowerCase();
    const acct = String(item.account || '').trim().toLowerCase();
    if (acct && lower.includes(acct)) return true;
    const name = String(item.name || '').trim().toLowerCase();
    if (!name) return false;
    const lines = raw.split(/\r?\n/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    return lines.includes(name);
  }

  const hud = createHud();
  const items = Array.isArray(cfg.items) ? cfg.items : [];
  let added = 0;
  let skipped = 0;

  try {
    const pageText = (document.body.innerText || '');
    const isTargetVaultPage = pageText.includes('安全凭证存储空间') && (
      pageText.includes('安全存储密码') || pageText.includes('密码管理') ||
      (pageText.includes('网址') && pageText.includes('密码'))
    );
    if (!isTargetVaultPage) {
      hud.finish('安全拦截：当前标签页未检测到「安全凭证存储空间」界面，已禁止自动填入账密。', true);
      return;
    }

    for (let i = 0; i < items.length; i++) {
      if (window.__VAULT_BATCH_FILL_STOP__) {
        hud.finish(`已手动停止（已成功添加 ${added} 条，跳过 ${skipped} 条）`, true);
        return;
      }
      const item = items[i];
      hud.setText(`正在处理 ${i + 1} / ${items.length}：${item.name}（${item.account}）`);

      let form = findCredentialModalInputs();
      let outerAdd = null;
      if (!form) {
        for (let w = 0; w < 30; w++) {
          outerAdd = findOuterAddButton();
          if (outerAdd) break;
          await sleep(200);
          form = findCredentialModalInputs();
          if (form) break;
        }
      }

      if (!form && cfg.skipExisting && isItemAlreadySaved(item)) {
        skipped++;
        hud.setText(`跳过已存在 ${i + 1} / ${items.length}：${item.name}`);
        await sleep(180);
        continue;
      }

      if (!form) {
        if (!outerAdd) {
          hud.finish('未在当前页面找到“添加”按钮，请确认页面仍停留在 设置 -> 安全凭证存储空间 后再试。', true);
          return;
        }
        outerAdd.scrollIntoView({ block: 'center', behavior: 'instant' });
        outerAdd.click();
        for (let w = 0; w < 30; w++) {
          await sleep(150);
          form = findCredentialModalInputs();
          if (form) break;
        }
      }

      if (!form) {
        hud.finish('点开“添加”后未检测到 网址/名称/账号/密码 输入框，已安全停止。', true);
        return;
      }

      setNativeInputValue(form.website, item.website);
      await sleep(60);
      setNativeInputValue(form.name, item.name);
      await sleep(60);
      setNativeInputValue(form.account, item.account);
      await sleep(60);
      setNativeInputValue(form.password, item.password);
      await sleep(150);

      if (cfg.dryRun) {
        hud.finish(`试填完成（未点保存）：${item.name} / ${item.account}，请核对 4 个框内容。`);
        return;
      }

      let submitBtn = null;
      for (let w = 0; w < 20; w++) {
        submitBtn = findModalSubmitAddButton();
        const disabled = !submitBtn || submitBtn.disabled || submitBtn.getAttribute('aria-disabled') === 'true';
        if (!disabled) break;
        await sleep(100);
      }
      if (!submitBtn || submitBtn.disabled || submitBtn.getAttribute('aria-disabled') === 'true') {
        hud.finish(`第 ${i + 1} 条（${item.account}）右下角“添加”按钮仍不可点击，已停止。`, true);
        return;
      }

      submitBtn.click();
      let closed = false;
      for (let w = 0; w < 50; w++) {
        await sleep(200);
        if (!findCredentialModalInputs() && !findCancelButton()) {
          closed = true;
          break;
        }
      }
      if (!closed) {
        hud.finish(`提交第 ${i + 1} 条（${item.account}）后表单未关闭，可能报错或重复，已停止避免重复提交。`, true);
        return;
      }

      added++;
      await sleep(450);
    }

    hud.finish(`全部完成！成功添加 ${added} 条，跳过已存在 ${skipped} 条。`);
  } finally {
    for (const it of items) it.password = '';
    items.length = 0;
    window.__VAULT_BATCH_FILL_RUNNING__ = false;
    window.__VAULT_BATCH_FILL_STOP__ = false;
  }
}

if (isPickerWindow) {
  document.body.classList.add('picker-win');
  el('mainFillSection').style.display = 'none';
}

const dropZone = el('dropZone');
['dragenter', 'dragover'].forEach((ev) => {
  dropZone.addEventListener(ev, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.add('dragover');
  });
});
['dragleave', 'drop'].forEach((ev) => {
  dropZone.addEventListener(ev, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.remove('dragover');
  });
});
dropZone.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) handleFileObject(file);
});

el('openFilePickerBtn').addEventListener('click', () => {
  if (isPickerWindow) {
    el('fileInput').click();
  } else if (chrome?.windows?.create && chrome?.runtime?.getURL) {
    chrome.windows.create({
      url: chrome.runtime.getURL('popup.html?picker=1'),
      type: 'popup',
      width: 470,
      height: 490,
    });
  } else {
    el('fileInput').click();
  }
});

el('fileInput').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleFileObject(file);
  e.target.value = '';
});

el('importPasteBtn').addEventListener('click', async () => {
  const raw = el('pasteRowsInput').value;
  if (!raw.trim()) {
    showBoxMsg('importMsg', '请先粘贴账密行或表格数据', 'warn');
    return;
  }
  try {
    const parsed = window.CredentialVaultCrypto.parseAccountsFromText(raw);
    const autoCheck = parsed.length <= 50;
    const res = await mergeOfflineItems(parsed, autoCheck);
    el('pasteRowsInput').value = '';
    showBoxMsg('importMsg', `导入成功：新增 ${res.added}，更新 ${res.updated}（共 ${res.total} 条）。在下方设至少 8 位口令点「加密保存」可永久保留。`, 'ok');
  } catch (err) {
    showBoxMsg('importMsg', `解析失败：${err.message}`, 'err');
  }
});

el('clearVaultBtn').addEventListener('click', async () => {
  for (const it of state.items) it.password = '';
  state.items = [];
  state.selectedEmails.clear();
  await saveSessionVault([]);
  setPoolBadge('待加载');
  rebuildGroupFilter();
  updateSelectedCounter();
  renderAccountList();
  showBoxMsg('importMsg', '已清空当前内存账密。', 'ok');
});

el('downloadTplBtn').addEventListener('click', () => {
  const content = '\ufeff名字,账号,密码,分组\n示例账号1,example1@outlook.com,Pass123456,flow1\n';
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = '凭证导入模板.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
});

el('saveEncryptedBtn').addEventListener('click', saveEncryptedLocally);
el('exportSyncBtn').addEventListener('click', exportSyncBundle);
el('unlockSavedBtn').addEventListener('click', handleUnlock);
el('unlockPassInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleUnlock();
});
el('forgetSavedBtn').addEventListener('click', async () => {
  state.pendingSyncPayload = null;
  await chrome.storage.local.remove(['encryptedVault']);
  await checkEncryptedSavedBox();
  showBoxMsg('importMsg', '已删除本浏览器中永久保存的加密库。', 'ok');
});

el('matchNamesBtn').addEventListener('click', matchPastedNames);
el('selectVisibleBtn').addEventListener('click', () => {
  for (const it of getFilteredItems()) state.selectedEmails.add(it.email);
  updateSelectedCounter();
  renderAccountList();
});
el('clearSelBtn').addEventListener('click', () => {
  state.selectedEmails.clear();
  updateSelectedCounter();
  renderAccountList();
});
el('searchInput').addEventListener('input', renderAccountList);
el('groupFilter').addEventListener('change', renderAccountList);
el('websiteInput').addEventListener('change', savePrefs);
el('nameRuleSelect').addEventListener('change', savePrefs);
el('dryRunBtn').addEventListener('click', () => startFill(true));
el('runBatchBtn').addEventListener('click', () => startFill(false));

initPopup();
