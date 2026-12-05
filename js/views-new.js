/* Lamp — 새 사이트 만들기 (주소 정하기 → 내용 고르기 → 새 주소로 배포) */

import { esc, fmtBytes, note, slugify, debounce, copyText, readZip, readDataTransfer, fileToPayload } from './util.js';
import { icon } from './icons.js';
import { api } from './api.js';
import { state, loadSites, inlineNote } from './core.js';
import { TEMPLATES } from './templates.js';
import { qrSvg } from './qr.js';

const MAX = 10 * 1024 * 1024;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const BASE_HOST = 'lamp-edge.helpaboutflux.workers.dev';

export const STARTER = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>새 페이지</title>
<meta name="description" content="이 페이지가 무엇인지 한 문장으로 적어 주세요.">
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Malgun Gothic", system-ui, sans-serif;
    color: #17150f; background: #fffdf9; line-height: 1.7; -webkit-font-smoothing: antialiased; }
  .wrap { max-width: 700px; margin: 0 auto; padding: 76px 22px; }
  h1 { font-size: clamp(28px, 5vw, 40px); letter-spacing: -0.03em; margin: 0 0 12px; }
  p { color: #5f5949; font-size: 16px; margin: 0 0 22px; }
  a { display: inline-block; background: #17150f; color: #fff; text-decoration: none;
    padding: 12px 20px; border-radius: 11px; font-weight: 600; font-size: 15px; }
</style>
</head>
<body>
<div class="wrap">
  <h1>여기서부터 시작하세요</h1>
  <p>이 파일의 문구를 바꾸면 이 주소에 그대로 반영됩니다. 파일을 더 붙이려면 폴더를 통째로 올리면 됩니다.</p>
  <a href="#">버튼</a>
</div>
</body>
</html>`;

function sizeOf(payloads) {
  return payloads.reduce((n, f) => n + (f.text !== undefined
    ? new TextEncoder().encode(f.text).length
    : Math.ceil(((f.base64 || '').length) * 0.75)), 0);
}

export async function newSiteView() {
  if (!state.sites.length) {
    try { await loadSites(true); } catch (e) { /* 목록 실패는 무시하고 진행 */ }
  }
  const used = state.sites.length;
  const limit = state.limits.sitesPerUser || 10;
  const full = used >= limit;

  return {
    title: '새 사이트',
    sub: '새 주소로 배포합니다 · 이미 만든 사이트는 사이트 화면에서 업데이트합니다',
    actions: `<a class="btn btn--ghost" href="#/sites">${icon('sites', 16)}<span>사이트 목록</span></a>`,
    body: `<div class="ns">
      <div class="card card--pad ns-lead">
        <div class="ns-lead__txt">
          <b>${icon('spark', 16)}여기서 만드는 것은 항상 새 사이트입니다</b>
          <span>이미 만든 사이트의 문구·파일을 바꾸려면 <a class="link" href="#/sites">사이트 목록</a>에서 그 사이트의 배포 탭을 쓰세요. 이 화면은 새 주소를 하나 더 만듭니다.</span>
        </div>
        <div class="ns-lead__count">${used} / ${limit} 사이트 사용 중</div>
      </div>

      <div class="grid grid--site mt-16">
        <div class="stack">
          <section class="card">
            <div class="card__head"><div><div class="card__title">1 · 주소와 이름</div><div class="card__sub">주소는 만든 뒤 바꿀 수 없습니다</div></div></div>
            <div class="card__body stack">
              <div class="field"><label for="ns-name">사이트 이름</label>
                <input class="input" id="ns-name" maxlength="60" placeholder="내 포트폴리오" autocomplete="off" data-ns-name>
                <span class="hint">목록과 관리 화면에 보이는 이름입니다. 비워 두면 주소를 그대로 씁니다.</span>
              </div>
              <div class="field"><label for="ns-slug">주소</label>
                <div class="ns-slug">
                  <span class="ns-slug__pre ns-slug__pre--full">${esc(BASE_HOST)}/</span>
                  <span class="ns-slug__pre ns-slug__pre--short">…workers.dev/</span>
                  <input class="input input--mono" id="ns-slug" placeholder="my-portfolio" spellcheck="false" autocomplete="off" data-ns-slug>
                </div>
                <div class="hint ns-slug__state" data-slug-state>영문 소문자·숫자·하이픈 3~40자</div>
              </div>
            </div>
          </section>

          <section class="card">
            <div class="card__head"><div><div class="card__title">2 · 올릴 내용</div><div class="card__sub">파일·폴더·ZIP, 코드, 템플릿 중 하나</div></div></div>
            <div class="card__body">
              <div class="ns-src" role="tablist" aria-label="내용 고르기">
                <button class="ns-src__btn" data-src="upload" aria-pressed="true" type="button">${icon('uploadCloud', 16)}<span>파일·ZIP</span></button>
                <button class="ns-src__btn" data-src="code" aria-pressed="false" type="button">${icon('code', 16)}<span>코드 붙여넣기</span></button>
                <button class="ns-src__btn" data-src="template" aria-pressed="false" type="button">${icon('layers', 16)}<span>템플릿</span></button>
              </div>

              <div class="ns-panel" data-panel="upload">
                <div class="drop ns-drop" data-drop tabindex="0" role="button" aria-label="사이트 파일 끌어다 놓기">
                  <div class="drop__ico">${icon('uploadCloud', 22)}</div>
                  <div class="drop__t">폴더나 ZIP을 여기로 끌어다 놓으세요</div>
                  <div class="drop__s">HTML 한 장도 됩니다 · 최대 10MB · 눌러서 고르기</div>
                </div>
                <div class="row mt-8">
                  <button class="btn btn--sm" type="button" data-act="pick-files">${icon('file', 14)}<span>파일</span></button>
                  <button class="btn btn--sm" type="button" data-act="pick-dir">${icon('folder', 14)}<span>폴더</span></button>
                  <button class="btn btn--sm" type="button" data-act="pick-zip">${icon('download', 14)}<span>ZIP</span></button>
                </div>
                <input type="file" hidden multiple data-file-input>
                <input type="file" hidden webkitdirectory directory multiple data-dir-input>
              </div>

              <div class="ns-panel" data-panel="code" hidden>
                <textarea class="ns-code" data-code spellcheck="false" aria-label="HTML 코드" placeholder="<!doctype html> ..."></textarea>
                <div class="row mt-8">
                  <button class="btn btn--sm" type="button" data-act="fill-starter">${icon('spark', 14)}<span>기본 골격 넣기</span></button>
                  <span class="spacer"></span>
                  <span class="tiny dim" data-code-count>0자</span>
                </div>
              </div>

              <div class="ns-panel" data-panel="template" hidden>
                <div class="ns-tpl">${TEMPLATES.map((t) => `
                  <button class="ns-tpl__item" type="button" data-tpl="${esc(t.id)}">
                    <span class="ns-tpl__ico">${icon(t.icon, 17)}</span>
                    <b>${esc(t.name)}</b>
                    <span>${esc(t.note)}</span>
                  </button>`).join('')}
                </div>
              </div>

              <div class="mt-16" data-src-info></div>
            </div>
          </section>
        </div>

        <aside class="stack">
          <div class="card ns-side">
            <div class="card__head"><div><div class="card__title">3 · 배포</div><div class="card__sub">확인하고 새 주소로 올립니다</div></div></div>
            <div class="card__body stack">
              <div class="ns-checks">
                <div class="ns-check" data-check="slug"><span class="ns-check__dot"></span><span>주소</span></div>
                <div class="ns-check" data-check="content"><span class="ns-check__dot"></span><span>올릴 내용</span></div>
              </div>
              <div class="ns-url" data-url-preview>주소를 입력하면 여기에 표시됩니다</div>
              <button class="btn btn--brand btn--lg btn--block" type="button" data-act="create" ${full ? 'disabled' : ''}>${icon('rocket', 16)}<span>새 사이트로 배포</span></button>
              <div data-ns-msg>${full ? inlineNote('warn', '사이트를 10개 다 썼습니다.', `하나를 삭제해야 새로 만들 수 있습니다. <a class="link" href="#/sites">사이트 목록</a>`) : ''}</div>
              <div class="small dim">배포하면 새 사이트와 v1이 만들어집니다. 1분에 5번을 넘기면 잠시 막힙니다.</div>
            </div>
          </div>
        </aside>
      </div>
    </div>`,
    mount(root) {
      mountNewSite(root, { full });
    }
  };
}

/* ---------------------------------------------------------------- 동작 */

function mountNewSite(root, { full }) {
  const nameEl = root.querySelector('[data-ns-name]');
  const slugEl = root.querySelector('[data-ns-slug]');
  const stateEl = root.querySelector('[data-slug-state]');
  const urlEl = root.querySelector('[data-url-preview]');
  const msg = root.querySelector('[data-ns-msg]');
  const info = root.querySelector('[data-src-info]');
  const codeEl = root.querySelector('[data-code]');
  const countEl = root.querySelector('[data-code-count]');
  const createBtn = root.querySelector('[data-act="create"]');
  const fileInput = root.querySelector('[data-file-input]');
  const dirInput = root.querySelector('[data-dir-input]');
  const drop = root.querySelector('[data-drop]');

  let slugState = 'empty';   // empty | checking | ok | bad | yours
  let content = { payloads: [], label: '', kind: '' };
  let busy = false;

  const checkSlugReq = debounce(async (value) => {
    if (!value) { setSlug('empty'); return; }
    if (!SLUG_RE.test(value)) { setSlug('bad', '영문 소문자·숫자·하이픈 3~40자로 입력해 주세요.'); return; }
    if (state.sites.some((s) => s.slug === value)) {
      setSlug('yours', '이미 내 사이트에 있는 주소입니다. 그 사이트를 고치려면 사이트 화면에서 배포하세요.');
      return;
    }
    setSlug('checking', '주소를 확인하는 중입니다.');
    try {
      const res = await api.slugCheck(value);
      if (slugEl.value.trim() !== value) return;     // 그 사이 입력이 바뀌면 무시
      if (res.available) setSlug('ok', '사용할 수 있는 주소입니다.');
      else if (res.reason === 'reserved') setSlug('bad', 'Lamp가 쓰는 주소라 쓸 수 없습니다. 다른 주소를 입력해 주세요.');
      else if (res.reason === 'yours') setSlug('yours', '이미 내 사이트에 있는 주소입니다.');
      else setSlug('bad', '이미 다른 사람이 쓰는 주소입니다.');
    } catch (e) {
      setSlug('bad', '주소를 확인하지 못했습니다. 그래도 배포해 보면 결과를 알려 드립니다.');
    }
  }, 320);

  function setSlug(kind, text) {
    slugState = kind;
    stateEl.className = 'hint ns-slug__state ns-slug__state--' + kind;
    stateEl.textContent = text || {
      empty: '영문 소문자·숫자·하이픈 3~40자',
      checking: '주소를 확인하는 중입니다.',
      ok: '사용할 수 있는 주소입니다.',
      bad: '다른 주소를 입력해 주세요.',
      yours: '이미 있는 주소입니다.'
    }[kind];
    const slug = slugEl.value.trim();
    urlEl.innerHTML = slug
      ? `<span class="ns-url__pre">https://${esc(BASE_HOST)}/</span><b>${esc(slug)}</b>/`
      : '주소를 입력하면 여기에 표시됩니다';
    paintChecks();
  }

  function paintChecks() {
    const slugOk = slugState === 'ok';
    const contentOk = content.payloads.length > 0;
    const set = (name, ok) => {
      const el = root.querySelector(`[data-check="${name}"]`);
      if (!el) return;
      el.classList.toggle('is-ok', ok);
      el.querySelector('.ns-check__dot').innerHTML = ok ? icon('check', 12) : '';
    };
    set('slug', slugOk);
    set('content', contentOk);
  }

  function setContent(payloads, label, kind) {
    content = { payloads, label, kind };
    if (msg) msg.innerHTML = '';
    if (!payloads.length) { info.innerHTML = ''; paintChecks(); return; }
    const total = sizeOf(payloads);
    const hasIndex = payloads.some((f) => f.path.replace(/^\/+/, '') === 'index.html');
    const names = payloads.map((f) => f.path).slice(0, 6).join(', ');
    if (total > MAX) {
      content = { payloads: [], label: '', kind: '' };
      info.innerHTML = inlineNote('bad', '용량이 10MB를 넘습니다.',
        `${esc(label)} · ${payloads.length}개 파일 · ${fmtBytes(total)}입니다. 파일을 줄여 다시 올려 주세요.`);
      paintChecks();
      return;
    }
    info.innerHTML = `<div class="note note--ok">${icon('check', 16)}<div class="note__body">
        <b>${esc(label)} · ${payloads.length}개 파일 · ${fmtBytes(total)}</b>
        <div class="tiny">${esc(names)}${payloads.length > 6 ? ' 외 ' + (payloads.length - 6) + '개' : ''}</div>
        ${hasIndex ? '' : '<div class="mt-8">index.html이 없으면 주소를 열었을 때 첫 화면이 나오지 않습니다. 첫 화면 파일 이름을 index.html로 두는 것이 좋습니다.</div>'}
      </div></div>`;
    paintChecks();
  }

  /* ---- 소스 탭 ---- */
  const srcBtns = root.querySelectorAll('[data-src]');
  const panels = root.querySelectorAll('.ns-panel');
  srcBtns.forEach((btn) => btn.addEventListener('click', () => {
    srcBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    panels.forEach((p) => { p.hidden = p.dataset.panel !== btn.dataset.src; });
  }));

  /* ---- 이름 → 주소 자동 ---- */
  const fallbackSlug = () => 'page-' + Math.random().toString(36).slice(2, 6);
  nameEl.addEventListener('input', () => {
    if (slugEl.dataset.touched) return;
    const base = slugify(nameEl.value);
    slugEl.value = base || (nameEl.value.trim() ? fallbackSlug() : '');
    checkSlugReq(slugEl.value.trim());
  });
  slugEl.addEventListener('input', () => {
    slugEl.dataset.touched = '1';
    const clean = slugify(slugEl.value);
    if (clean !== slugEl.value) slugEl.value = clean;
    checkSlugReq(clean);
  });
  slugEl.addEventListener('blur', () => {
    const v = slugEl.value.trim();
    if (v && SLUG_RE.test(v) && slugState !== 'ok' && slugState !== 'yours') checkSlugReq(v);
  });

  /* ---- 파일 읽기 ---- */
  const readFiles = async (list) => {
    const payloads = [];
    for (const f of list) {
      if (/\.zip$/i.test(f.path || f.name || '')) {
        const unzipped = await readZip(await f.file.arrayBuffer());
        payloads.push(...unzipped.map((x) => ({ path: x.path, text: x.text, base64: x.base64, type: x.type })));
      } else {
        payloads.push(await fileToPayload(f.file, f.path));
      }
    }
    return payloads;
  };

  const handleList = async (list, label) => {
    if (!list.length) return;
    info.innerHTML = inlineNote('info', '파일을 읽는 중입니다.', `${list.length}개`);
    try {
      const payloads = await readFiles(list);
      setContent(payloads, label, 'files');
      msg.innerHTML = '';
    } catch (e) {
      info.innerHTML = inlineNote('bad', '파일을 읽지 못했습니다.', esc(e.message));
    }
  };

  if (drop) {
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('drop--hot'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('drop--hot')));
    drop.addEventListener('drop', async (e) => {
      e.preventDefault();
      drop.classList.remove('drop--hot');
      try {
        const list = await readDataTransfer(e.dataTransfer);
        await handleList(list, '끌어다 놓은 파일');
      } catch (err) { info.innerHTML = inlineNote('bad', '파일을 읽지 못했습니다.', esc(err.message)); }
    });
    drop.addEventListener('click', () => fileInput.click());
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
  }

  fileInput.addEventListener('change', async () => {
    const list = Array.from(fileInput.files || []).map((f) => ({ path: f.name, file: f }));
    fileInput.value = '';
    await handleList(list, '선택한 파일');
  });
  dirInput.addEventListener('change', async () => {
    const list = Array.from(dirInput.files || []).map((f) => ({ path: f.webkitRelativePath || f.name, file: f }));
    dirInput.value = '';
    if (!list.length) return;
    const first = list[0].path.split('/')[0];
    if (list.every((f) => f.path.startsWith(first + '/'))) list.forEach((f) => { f.path = f.path.slice(first.length + 1); });
    await handleList(list, '선택한 폴더');
  });

  /* ---- 코드 붙여넣기 ---- */
  const syncCode = () => {
    const text = codeEl.value;
    countEl.textContent = text.length.toLocaleString('ko-KR') + '자';
    if (text.trim()) setContent([{ path: 'index.html', text, type: 'text/html; charset=utf-8' }], '직접 쓴 코드', 'code');
    else setContent([], '', '');
  };
  codeEl.addEventListener('input', syncCode);

  /* ---- 동작 ---- */
  root.addEventListener('click', async (e) => {
    if (!root.querySelector('[data-ns-slug]')) return;   // 완료 화면에서는 아래 버튼이 직접 처리한다
    const btn = e.target.closest('[data-act], [data-tpl]');
    if (!btn) return;

    if (btn.dataset.tpl) {
      const t = TEMPLATES.find((x) => x.id === btn.dataset.tpl);
      if (!t) return;
      const files = t.files();
      const payloads = Object.entries(files).map(([path, text]) => ({
        path, text, type: path.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8'
      }));
      setContent(payloads, '템플릿 · ' + t.name, 'template');
      root.querySelectorAll('[data-tpl]').forEach((b) => b.classList.toggle('is-on', b === btn));
      msg.innerHTML = '';
      return;
    }

    const act = btn.dataset.act;
    if (act === 'pick-files') fileInput.click();
    if (act === 'pick-dir') dirInput.click();
    if (act === 'pick-zip') {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.zip';
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        info.innerHTML = inlineNote('info', 'ZIP 압축을 푸는 중입니다.', esc(f.name));
        try {
          const files = await readZip(await f.arrayBuffer());
          setContent(files, f.name, 'files');
        } catch (err) {
          info.innerHTML = inlineNote('bad', 'ZIP을 읽지 못했습니다.', esc(err.message));
        }
      };
      inp.click();
    }
    if (act === 'fill-starter') {
      codeEl.value = STARTER;
      syncCode();
      codeEl.focus();
    }
    if (act === 'create') await submit();
    if (act === 'copy-url') {
      const ok = await copyText(urlEl.dataset.url || '');
      note(ok ? 'ok' : 'bad', ok ? '주소를 복사했습니다.' : '복사하지 못했습니다.');
    }
    if (act === 'toggle-qr') {
      const host = root.querySelector('[data-qr]');
      if (host) host.hidden = !host.hidden;
    }
  });

  /* ---- 배포 ---- */
  async function submit() {
    if (busy || full) return;
    msg.innerHTML = '';
    const slug = slugEl.value.trim();
    const name = nameEl.value.trim();
    if (!slug) { setSlug('empty'); slugEl.focus(); return; }
    if (!SLUG_RE.test(slug)) {
      setSlug('bad', '영문 소문자·숫자·하이픈 3~40자로 입력해 주세요.');
      slugEl.focus();
      return;
    }
    if (slugState === 'yours' || state.sites.some((s) => s.slug === slug)) {
      setSlug('yours');
      slugEl.focus();
      return;
    }
    if (!content.payloads.length) {
      msg.innerHTML = inlineNote('warn', '올릴 내용을 먼저 골라 주세요.', '파일·폴더·ZIP을 올리거나 코드를 붙여넣거나 템플릿을 고르면 됩니다.');
      return;
    }

    busy = true;
    createBtn.disabled = true;
    const say = (html) => { msg.innerHTML = html; };

    say(inlineNote('info', '사이트를 만드는 중입니다.', esc(slug)));
    try {
      await api.createSite(slug, name || slug);
    } catch (e) {
      busy = false;
      createBtn.disabled = false;
      if (e.code === 'taken' || e.code === 'reserved' || e.code === 'bad_slug') {
        setSlug('bad', e.message);
        slugEl.focus();
        say(inlineNote('bad', '이 주소로는 만들 수 없습니다.', esc(e.message)));
      } else if (e.code === 'site_limit') {
        say(inlineNote('warn', '사이트를 10개 다 썼습니다.', `하나를 삭제한 뒤 다시 시도해 주세요. <a class="link" href="#/sites">사이트 목록</a>`));
      } else {
        say(inlineNote('bad', '사이트를 만들지 못했습니다.', esc(e.message)));
      }
      return;
    }

    say(inlineNote('info', '파일을 올리고 있습니다.', `${content.payloads.length}개 파일 · ${fmtBytes(sizeOf(content.payloads))}`));
    try {
      const res = await api.deploy(slug, content.payloads, { message: content.label });
      try { await loadSites(true); } catch (e) { /* 목록 갱신 실패는 화면 전환을 막지 않는다 */ }
      busy = false;
      paintResult(root, res.version || { slug, name: name || slug, url: `https://${BASE_HOST}/${slug}/` }, res.deploy);
    } catch (e) {
      busy = false;
      createBtn.disabled = false;
      const siteUrl = `https://${BASE_HOST}/${slug}/`;
      say(`<div class="note note--bad">${icon('alert', 16)}<div class="note__body">
        <b>사이트는 만들어졌지만 파일을 올리지 못했습니다.</b>
        <div class="mt-8">${esc(e.message)}</div>
        <div class="row mt-8">
          <button class="btn btn--sm" type="button" data-act="create">다시 올리기</button>
          <a class="btn btn--sm" href="#/site/${encodeURIComponent(slug)}/deploy">사이트 화면에서 배포</a>
        </div>
        <div class="tiny mt-8">${esc(siteUrl)} 주소는 아직 비어 있습니다.</div>
      </div></div>`);
      try { await loadSites(true); } catch (err) { /* 무시 */ }
    }
  }

  setSlug('empty');
  paintChecks();
  if (full) createBtn.disabled = true;
  nameEl.focus();
}

/* ---------------------------------------------------------------- 완료 화면 */

function paintResult(root, site, deploy) {
  const url = site.url;
  root.innerHTML = `<div class="card ns-done">
    <div class="ns-done__ico">${icon('check', 26)}</div>
    <h2>${esc(site.name)} 배포 완료</h2>
    <p class="small muted">v${deploy ? deploy.v : 1} · ${deploy ? deploy.files : 0}개 파일 · ${deploy ? fmtBytes(deploy.bytes) : '0 B'} — 지금 이 주소로 열립니다.</p>
    <a class="ns-done__url" href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}${icon('external', 14)}</a>
    <div class="row ns-done__row">
      <a class="btn btn--brand" href="${esc(url)}" target="_blank" rel="noopener">${icon('external', 15)}<span>새 사이트 열기</span></a>
      <button class="btn" type="button" data-act="copy-url">${icon('copy', 15)}<span>주소 복사</span></button>
      <button class="btn" type="button" data-act="toggle-qr">${icon('qr', 15)}<span>QR</span></button>
      <a class="btn" href="#/site/${encodeURIComponent(site.slug)}/files">${icon('code', 15)}<span>IDE에서 편집</span></a>
    </div>
    <div class="ns-done__qr" data-qr hidden>
      <div class="ns-done__qrbox">${qrSvg(url, { size: 148, dark: state.theme === 'dark' ? '#f7f2e6' : '#17150f', light: 'none' })}</div>
      <div class="small dim">휴대폰 카메라로 스캔하면 이 사이트가 열립니다.</div>
    </div>
    <div class="ns-done__foot">
      <a class="btn btn--ghost" href="#/new">${icon('plus', 15)}<span>하나 더 만들기</span></a>
      <a class="btn btn--ghost" href="#/site/${encodeURIComponent(site.slug)}">${icon('settings', 15)}<span>사이트 관리</span></a>
      <a class="btn btn--ghost" href="#/dashboard">${icon('dashboard', 15)}<span>대시보드</span></a>
    </div>
  </div>`;

  root.querySelector('[data-act="copy-url"]').addEventListener('click', async () => {
    const ok = await copyText(url);
    note(ok ? 'ok' : 'bad', ok ? '주소를 복사했습니다.' : '복사하지 못했습니다.');
  });
  root.querySelector('[data-act="toggle-qr"]').addEventListener('click', () => {
    const host = root.querySelector('[data-qr]');
    host.hidden = !host.hidden;
  });
}
