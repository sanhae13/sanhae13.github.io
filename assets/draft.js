/* 수정 중 글 로그인. 비밀번호와 개인키는 이 브라우저 밖으로 나가지 않는다.
   /assets/draft-key.json : 공개키 + 비밀번호로 잠근 개인키, /assets/drafts.bin : 공개키로 암호화한 수정 중 글 묶음 */
(function () {
  'use strict';
  if (window.__dr) { window.__dr.ui(); return; }
  var D = window.__dr = { swapped: false, err: '', has: false };
  var ls = function (k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } };
  var ss = function (k, v) { try { if (v === undefined) return sessionStorage.getItem(k); if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { return null; } };
  var KEY = '/assets/draft-key.json', BIN = '/assets/drafts.bin', TBIN = '/tracker/data/drafts.bin';
  var NEW = 'https://github.com/sanhae13/sanhae13.github.io/new/main?filename=assets/draft-key.json&value=';
  var ITER = 1000000, MINLEN = 12, te = new TextEncoder(), td = new TextDecoder();
  var b64 = function (u) { var s = ''; new Uint8Array(u).forEach(function (c) { s += String.fromCharCode(c); }); return btoa(s); };
  var un64 = function (s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); };
  var EC = { name: 'ECDH', namedCurve: 'P-256' };

  /* ---------- 이 기기의 키 보관(꺼낼 수 없는 형태) ---------- */
  function db(mode, fn) {
    return new Promise(function (ok, no) {
      var r = indexedDB.open('dump-draft', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('k'); };
      r.onerror = function () { no(r.error); };
      r.onsuccess = function () {
        var t = r.result.transaction('k', mode), q = fn(t.objectStore('k'));
        t.oncomplete = function () { r.result.close(); ok(q.result); };
        t.onerror = t.onabort = function () { r.result.close(); no(t.error); };
      };
    });
  }
  /* ---------- 암호 ---------- */
  async function passKey(pw, salt, iter) {
    var k = await crypto.subtle.importKey('raw', te.encode(pw.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iter }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function makeKey(pw) {
    var kp = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
    var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    var priv = await crypto.subtle.exportKey('pkcs8', kp.privateKey);
    var ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, await passKey(pw, salt, ITER), priv);
    return JSON.stringify({ v: 1, pub: b64(await crypto.subtle.exportKey('raw', kp.publicKey)), salt: b64(salt), iter: ITER, iv: b64(iv), priv: b64(ct) });
  }
  async function unlock(pw, j) {
    var raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(j.iv) }, await passKey(pw, un64(j.salt), j.iter), un64(j.priv));
    return crypto.subtle.importKey('pkcs8', raw, EC, false, ['deriveBits']);
  }
  /* 파일 형식: 임시 공개키 65 + iv 12 + AES-GCM(gzip(JSON)) */
  async function openBin(url, key) {
    var r = await realFetch(url, { cache: 'no-cache' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('수정 중 글을 불러오지 못했습니다.');
    var u = new Uint8Array(await r.arrayBuffer()), eph = u.slice(0, 65);
    var z = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', eph, EC, false, []) }, key, 256);
    var h = await crypto.subtle.importKey('raw', z, 'HKDF', false, ['deriveKey']);
    var a = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: eph, info: te.encode('dump-draft-v1') }, h, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    var gz;
    try { gz = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(65, 77) }, a, u.slice(77)); }
    catch (e) { var x = new Error('비밀번호가 새로 설정되어 이 로그인으로는 열 수 없습니다. 다시 로그인해 주세요.'); x.relogin = true; throw x; }
    return JSON.parse(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
  }

  var realFetch = window.fetch.bind(window);
  var norm = function (p) { return decodeURIComponent(p).replace(/index\.html$/, ''); };
  async function logout() { ls('dr_in', null); try { await db('readwrite', function (s) { return s.clear(); }); } catch (e) {} }

  /* ---------- 수정 중 포함 보기: 공개 페이지가 그려지기 전에 멈추고 바꿔 끼움 ---------- */
  var skip = ss('dr_skip'); D.err = ss('dr_err') || ''; ss('dr_skip', null); ss('dr_err', null);
  if (ls('dr_in') && ls('dr_on') !== '0' && !skip && document.readyState === 'loading') {
    D.swapped = true;
    document.documentElement.style.colorScheme = 'light dark';
    document.write('<plaintext style="display:none">');
    swap().catch(async function (e) {
      if (e && e.relogin) await logout();
      ss('dr_skip', '1'); ss('dr_err', (e && e.message) || '수정 중 글을 열지 못했습니다.');
      location.reload();
    });
  }
  async function swap() {
    var key = await db('readonly', function (s) { return s.get('priv'); });
    if (!key) { var x = new Error('로그인이 풀렸습니다. 다시 로그인해 주세요.'); x.relogin = true; throw x; }
    var pages = ((await openBin(BIN, key)) || {}).pages || {}, p = norm(location.pathname);
    D.has = Object.keys(pages).length > 0;
    if (!pages[p] && pages[p + '/']) { location.replace(p + '/' + location.hash); return; }
    var html = pages[p] || await (await realFetch(location.pathname, { cache: 'no-cache' })).text();
    window.fetch = function (u, o) {   /* 추적판: 공개 데이터 뒤에 수정 중 종목을 붙임 */
      var m = /\/tracker\/data\/(prices|targets)\.json$/.exec(new URL(u && u.url || u, location.href).pathname);
      if (!m) return realFetch(u, o);
      return Promise.all([realFetch(u, o), openBin(TBIN, key).catch(function () { return null; })]).then(async function (r) {
        if (!r[0].ok || !r[1]) return r[0];
        return new Response(JSON.stringify((await r[0].json()).concat(r[1][m[1]] || [])), { headers: { 'content-type': 'application/json' } });
      });
    };
    if (document.readyState === 'loading') await new Promise(function (ok) { document.addEventListener('DOMContentLoaded', ok); });
    document.open(); document.write(html); document.close();
    if (location.hash.length > 1) addEventListener('load', function () {
      var t = document.getElementById(decodeURIComponent(location.hash.slice(1))); if (t) t.scrollIntoView();
    });
  }

  /* ---------- 화면: 숨은 버튼, 로그인 창, 전환 막대 ---------- */
  var CSS = ':host{all:initial}*{box-sizing:border-box;font-family:"Inter","IBM Plex Sans KR",-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif}' +
    '[hidden]{display:none!important}' +
    '.h{position:absolute;top:0;right:0;width:16px;height:44px;opacity:0;border:0;padding:0;background:none;color:#8a8a90;cursor:pointer;z-index:60;transition:opacity .15s}.h:hover{opacity:.7}.h svg{display:block;width:14px;height:14px;margin:auto}@media(min-width:1280px){.h{width:32px}}' +
    '.p{position:fixed;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:61;display:flex;gap:2px;align-items:center;padding:4px;border-radius:10px;background:light-dark(#fff,#222225);border:1px solid light-dark(rgba(23,23,23,.14),rgba(237,237,237,.16))}' +
    '.p button{border:0;background:none;color:light-dark(#525252,#b4b4ba);font-size:13px;line-height:1;padding:9px 10px;border-radius:7px;cursor:pointer;white-space:nowrap}' +
    '.p button:hover{background:light-dark(#f1f1f3,#2e2e32)}.p button[aria-pressed=true]{background:#6667AB;color:#fff}' +
    'button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #6667AB;outline-offset:2px}' +
    'dialog{width:min(380px,calc(100vw - 32px));border:0;border-radius:14px;padding:24px;background:light-dark(#fff,#19191b);color:light-dark(#171717,#ededed)}dialog::backdrop{background:rgba(10,10,20,.5)}' +
    'h2{font-size:18px;font-weight:600;margin:0 0 8px}p{font-size:14px;line-height:1.6;margin:0 0 16px;color:light-dark(#525252,#b4b4ba);word-break:keep-all}' +
    'label{display:block;font-size:13px;margin:0 0 12px}input{display:block;width:100%;margin-top:6px;font-size:16px;padding:10px 12px;border-radius:8px;border:1px solid light-dark(#c9c9cf,#48484e);background:light-dark(#fff,#121213);color:inherit}' +
    '.r{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}.r button,.r a{font-size:14px;line-height:1;padding:11px 14px;border-radius:8px;border:1px solid light-dark(#d9d9de,#3a3a3f);background:none;color:inherit;cursor:pointer;text-decoration:none}' +
    '.r .k{background:#6667AB;border-color:#6667AB;color:#fff}.r button:disabled{opacity:.6}.e{color:light-dark(#b3261e,#f2b8b5)}.e:empty{display:none}';
  function el(t, a, kids) {
    var n = document.createElement(t);
    Object.keys(a || {}).forEach(function (k) { if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), a[k]); else if (k === 'text') n.textContent = a[k]; else n.setAttribute(k, a[k]); });
    (kids || []).forEach(function (c) { n.appendChild(c); }); return n;
  }
  async function toggle(on) {
    ls('dr_on', on ? '1' : '0');
    if (!on) { var r = await realFetch(location.pathname, { method: 'HEAD' }).catch(function () { return { ok: true }; }); if (!r.ok) { location.href = '/'; return; } }
    location.reload();
  }
  function mount() {
    if (document.getElementById('dr-host')) return;
    var host = el('div', { id: 'dr-host' }), root = host.attachShadow({ mode: 'open' });
    root.appendChild(el('style', { text: CSS }));
    var hb = root.appendChild(el('button', { class: 'h', tabindex: '-1', 'aria-hidden': 'true', type: 'button', onclick: function () { dialog(root); } }));
    hb.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/></svg>';
    if (ls('dr_in')) {
      var on = D.swapped;
      root.appendChild(el('div', { class: 'p', role: 'group', 'aria-label': '수정 중 글 보기' }, [
        el('button', { type: 'button', 'aria-pressed': String(on), text: '수정 중 포함', onclick: function () { toggle(true); } }),
        el('button', { type: 'button', 'aria-pressed': String(!on), text: '완성된 글만', onclick: function () { toggle(false); } }),
        el('button', { type: 'button', text: '로그아웃', onclick: async function () { await logout(); toggle(false); } })
      ]));
    }
    document.body.appendChild(host);
    if (D.err) { var m = D.err; D.err = ''; dialog(root, m); }
    else if (location.hash === '#login' || location.hash === '#login-setup') dialog(root);
    addEventListener('hashchange', function () { if (location.hash === '#login' || location.hash === '#login-setup') dialog(root); });
  }
  async function dialog(root, msg) {
    var old = root.querySelector('dialog'); if (old) old.remove();
    var d = el('dialog', { 'aria-label': '로그인' }), close = function () { d.close(); };
    d.addEventListener('close', function () { d.remove(); if (/^#login/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); });
    root.appendChild(d); d.showModal();
    var err = el('p', { class: 'e', role: 'alert', text: msg || '' }), j = null;
    try { var r = await realFetch(KEY, { cache: 'no-store' }); if (r.ok) j = await r.json(); else if (r.status !== 404) throw 0; }
    catch (e) { d.append(el('p', { class: 'e', text: '로그인 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.' }), el('div', { class: 'r' }, [el('button', { type: 'button', text: '닫기', onclick: close })])); return; }
    var user = el('input', { type: 'text', name: 'username', autocomplete: 'username', value: '덤프 리서치', hidden: '' });
    if (j && location.hash !== '#login-setup') {
      var pw = el('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: '' });
      var go = el('button', { class: 'k', type: 'submit', text: '로그인' });
      var f = el('form', { method: 'dialog' }, [el('h2', { text: '로그인' }), err, user, el('label', { text: '비밀번호' }, [pw]),
        el('div', { class: 'r' }, [el('button', { type: 'button', text: '닫기', onclick: close }), go])]);
      f.addEventListener('submit', async function (ev) {
        ev.preventDefault(); err.textContent = ''; go.disabled = true; go.textContent = '확인 중';
        try {
          var k;
          try { k = await unlock(pw.value, j); } catch (e) { throw new Error('비밀번호가 맞지 않습니다.'); }
          await db('readwrite', function (s) { return s.put(k, 'priv'); });
          ls('dr_in', '1'); ls('dr_on', '1');
          history.replaceState(null, '', location.pathname + location.search); location.reload();
        } catch (e) { err.textContent = e.message || '로그인하지 못했습니다.'; go.disabled = false; go.textContent = '로그인'; pw.select(); }
      });
      d.append(f); pw.focus(); return;
    }
    var a = el('input', { type: 'password', name: 'new-password', autocomplete: 'new-password', required: '', minlength: String(MINLEN) });
    var b = el('input', { type: 'password', name: 'confirm', autocomplete: 'new-password', required: '' });
    var mk = el('button', { class: 'k', type: 'submit', text: '만들기' });
    var s = el('form', { method: 'dialog' }, [el('h2', { text: '비밀번호 정하기' }),
      el('p', { text: '사이트 주인이 한 번만 하는 설정입니다. ' + MINLEN + '자 이상, 다른 곳에서 쓰지 않는 비밀번호로 정해 주세요. 비밀번호는 어디에도 전송되지 않습니다.' }), err, user,
      el('label', { text: '비밀번호' }, [a]), el('label', { text: '한 번 더' }, [b]),
      el('div', { class: 'r' }, [el('button', { type: 'button', text: '닫기', onclick: close }), mk])]);
    s.addEventListener('submit', async function (ev) {
      ev.preventDefault(); err.textContent = '';
      if (a.value.length < MINLEN) { err.textContent = MINLEN + '자 이상으로 정해 주세요.'; return; }
      if (a.value !== b.value) { err.textContent = '두 비밀번호가 다릅니다.'; return; }
      mk.disabled = true; mk.textContent = '만드는 중';
      var t;
      try { t = await makeKey(a.value); } catch (e) { err.textContent = '이 브라우저에서는 만들 수 없습니다. 최신 Chrome에서 해 주세요.'; mk.disabled = false; mk.textContent = '만들기'; return; }
      var cp = el('button', { type: 'button', text: '내용 복사', onclick: function () { navigator.clipboard.writeText(t).then(function () { cp.textContent = '복사됨'; }, function () { cp.textContent = '복사 실패'; }); } });
      var step = el('div', {}, [el('h2', { text: '마지막 단계' }),
        el('p', { text: j ? '내용을 복사해 Claude에게 붙여 넣어 주세요. 비밀번호가 아니라 잠긴 키라서 전달해도 됩니다.'
          : 'GitHub 화면이 열리면 초록색 Commit changes 버튼을 눌러 저장해 주세요. 저장되는 것은 비밀번호가 아니라 잠긴 키입니다.' }),
        el('div', { class: 'r' }, [el('button', { type: 'button', text: '닫기', onclick: close }), cp].concat(j ? [] : [el('a', { class: 'k', href: NEW + encodeURIComponent(t), target: '_blank', rel: 'noopener', text: 'GitHub에 저장' })]))]);
      d.replaceChildren(step);
    });
    d.append(s); a.focus();
  }
  D.ui = function () { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount(); };
  if (!D.swapped) D.ui();
})();
