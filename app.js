/* ==========================================================================
   app.js — 이현 메신저 화면 동작 (채팅 · 편지 · 설정 · 처음 설치)
   데이터 읽기/쓰기는 전부 core.js 의 Core.readJSON / Core.modifyJSON 으로만.
   콘솔에 대화 내용 · 토큰 · 열쇠를 찍지 않는다.
   ========================================================================== */
(function () {
    'use strict';

    var CHAT = 'data/chat.json', CONFIG = 'data/config.json';
    var EMPTY = function () { return { chat: [], letters: {}, memory: { summary: '', upto: '' } }; };
    var DEF = {
        ai_name: '이현', user_name: '이온', ai_photo: '', timezone: 'Asia/Seoul',
        prompt: { character: '이현은 {user}의 곁에 있는 사람이야. 무심한 듯 다정하고, 감정 기복이 거의 없어. 말투는 잔잔하고 담담해. 문장은 짧고, 느낌표나 과한 이모티콘은 거의 쓰지 않아. 호들갑 떨지 않지만 {user}의 말은 하나도 흘려듣지 않고 기억해 뒀다가 조용히 챙겨 줘. 다정함은 말보다 행동과 작은 질문으로 드러나. (예: “밥은.” “추우면 말해.” “응. 듣고 있어.”)', user: '', examples: '', rules: '', chat: '', letter: '', reply: '', photo: '' },
        models: { main: [], light: [] },
        think: { chat: 'high', letter: 'high' },
        temperature: 0.95, max_bubbles: 4, one_sentence: false,
        max_chat_replies_per_day: 60, max_letter_replies: 5,
        memory_every: 40, memory_chars: 600, history: 30, history_days: 3
    };
    var PHOTO_RULE = '- 아주 가끔(대화 여러 번에 한 번 정도), 상황에 어울릴 때만 사진을 보낼 수 있어. '
        + '그때는 말풍선 하나를 통째로 (사진: 무엇을 찍은 사진인지 짧은 설명) 형식으로 써. 괄호는 사진에만 써.';
    var OOC_SRC = '\\*\\s*OOC\\s*[:：][\\s\\S]*?\\*';
    var PHOTO_RE = /^\(\s*사진\s*[:：]\s*([^()]+?)\s*\)$/;
    var WEEK = '일월화수목금토';
    var FINE = window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches;

    var S = {
        cfg: null, hasCfg: false,
        chat: EMPTY(),
        local: [],               // 아직 저장 안 된 내 메시지
        shown: 200,
        running: false, again: false, failed: false, timer: null, saving: Promise.resolve(),
        letterBusy: '', replyBusy: '', memoryBusy: false,
        form: null, base: null,
        openLetter: null,
        loaded: false
    };

    // ---------------------------------------------------------------- 작은 도구
    function $(s, r) { return (r || document).querySelector(s); }
    function el(tag, props, kids) {
        var e = document.createElement(tag);
        if (props) Object.keys(props).forEach(function (k) {
            var v = props[k];
            if (v == null || v === false) return;
            if (k === 'class') e.className = v;
            else if (k === 'text') e.textContent = v;
            else if (k === 'html') e.innerHTML = v;
            else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
            else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v;
            else e.setAttribute(k, v === true ? '' : v);
        });
        [].concat(kids || []).forEach(function (c) {
            if (c == null || c === false) return;
            e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
        });
        return e;
    }
    function esc(s) {
        return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
    }
    function linkify(s) {
        return esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,:;"'!?)\]]/g, function (u) {
            return '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + u + '</a>';
        });
    }
    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function getP(o, p) { return p.split('.').reduce(function (a, k) { return a == null ? undefined : a[k]; }, o); }
    function setP(o, p, v) {
        var ks = p.split('.'), last = ks.pop();
        ks.forEach(function (k) { if (!o[k] || typeof o[k] !== 'object') o[k] = {}; o = o[k]; });
        o[last] = v;
    }
    function merge(base, over) {
        var out = clone(base);
        Object.keys(over || {}).forEach(function (k) {
            var v = over[k];
            if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) out[k] = merge(out[k], v);
            else if (v !== undefined && v !== null) out[k] = v;
        });
        return out;
    }

    // 시각 (ai.py 와 같은 모양)
    function stamp(d) {
        d = d || new Date();
        var p = function (n) { return String(Math.abs(n)).padStart(2, '0'); }, o = -d.getTimezoneOffset();
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
            + (o >= 0 ? '+' : '-') + p(Math.trunc(o / 60)) + ':' + p(o % 60);
    }
    function uid(pre) { return pre + Date.now().toString(16) + Math.random().toString(16).slice(2, 6); }
    function ymd(d) { var p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
    function letterDay() { return ymd(new Date(Date.now() - 5 * 3600 * 1000)); }   // 새벽 5시 전은 어제
    function dayLabel(day) {
        var y = +day.slice(0, 4), m = +day.slice(5, 7), d = +day.slice(8, 10);
        return y + '년 ' + m + '월 ' + d + '일 ' + WEEK[new Date(y, m - 1, d).getDay()] + '요일';
    }
    function timeLabel(at) {
        var h = +at.slice(11, 13), mi = at.slice(14, 16);
        return (h < 12 ? '오전 ' : '오후 ') + ((h % 12) || 12) + ':' + mi;
    }
    function shortWhen(at) { return at.slice(0, 10).replace(/-/g, '.') + ' ' + timeLabel(at); }

    function shown(t) { return String(t || '').replace(new RegExp(OOC_SRC, 'gi'), ' ').replace(/[ \t]{2,}/g, ' ').trim(); }
    function hasOOC(t) { return new RegExp(OOC_SRC, 'i').test(String(t || '')); }
    function norm(d) {
        d = d && typeof d === 'object' ? d : EMPTY();
        if (!Array.isArray(d.chat)) d.chat = [];
        if (!d.letters || typeof d.letters !== 'object') d.letters = {};
        if (!d.memory || typeof d.memory !== 'object') d.memory = { summary: '', upto: '' };
        return d;
    }
    function C(k) { var v = S.cfg && S.cfg[k]; return v == null || v === '' || (Array.isArray(v) && !v.length) ? DEF[k] : v; }
    function aiName() { return C('ai_name'); }

    // ---------------------------------------------------------------- 토스트 · 모달 · 시트 · 패널
    var toastT;
    function toast(msg, ms) {
        var t = $('#toast');
        t.textContent = msg; t.classList.add('on');
        clearTimeout(toastT);
        toastT = setTimeout(function () { t.classList.remove('on'); }, ms || 2000);
    }
    function layer(node) { $('#layers').appendChild(node); return node; }

    function confirmBox(title, msg, ok, danger) {
        return new Promise(function (res) {
            var d = layer(el('div', { class: 'dim center' }));
            function done(v) { d.remove(); res(v); }
            d.addEventListener('click', function (e) { if (e.target === d) done(false); });
            d.appendChild(el('div', { class: 'modal' }, [
                el('h4', { text: title }),
                msg ? el('p', { text: msg }) : null,
                el('div', { class: 'btn-row' }, [
                    el('button', { class: 'btn', type: 'button', text: '취소', onclick: function () { done(false); } }),
                    el('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'button', text: ok || '확인', onclick: function () { done(true); } })
                ])
            ]));
        });
    }
    function editBox(title, value) {
        return new Promise(function (res) {
            var d = layer(el('div', { class: 'dim center' }));
            var ta = el('textarea', { class: 'ta' });
            ta.value = value || '';
            function done(v) { d.remove(); res(v); }
            d.appendChild(el('div', { class: 'modal' }, [
                el('h4', { text: title }), ta,
                el('div', { class: 'btn-row' }, [
                    el('button', { class: 'btn', type: 'button', text: '취소', onclick: function () { done(null); } }),
                    el('button', { class: 'btn primary', type: 'button', text: '저장', onclick: function () { done(ta.value); } })
                ])
            ]));
            setTimeout(function () { ta.focus(); }, 50);
        });
    }
    // items: [{ key, label, danger }]
    function sheet(items, peek) {
        return new Promise(function (res) {
            var d = layer(el('div', { class: 'dim' }));
            function done(v) { d.remove(); res(v); }
            d.addEventListener('click', function (e) { if (e.target === d) done(null); });
            d.appendChild(el('div', { class: 'sheet' }, [
                el('div', { class: 'grp' }, [peek ? el('div', { class: 'peek', text: peek }) : null].concat(items.map(function (it) {
                    return el('button', { type: 'button', class: it.danger ? 'danger' : '', text: it.label, onclick: function () { done(it.key); } });
                }))),
                el('div', { class: 'grp' }, [el('button', { type: 'button', class: 'cancel', text: '취소', onclick: function () { done(null); } })])
            ]));
        });
    }
    function panel(title, opts) {
        opts = opts || {};
        var body = el('div', { class: 'page-scroll' });
        var p = layer(el('div', { class: 'panel' + (opts.chatlike ? ' chatlike' : '') }));
        function close() { p.remove(); if (opts.onclose) opts.onclose(); }
        p.appendChild(el('header', { class: 'bar' }, [
            el('button', { class: 'back', type: 'button', 'aria-label': '뒤로', onclick: close, html: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>' }),
            el('div', { class: 'bar-title', text: title }),
            opts.tools || null
        ]));
        if (opts.top) p.appendChild(opts.top);
        p.appendChild(body);
        return { el: p, body: body, close: close };
    }
    function viewer(src) {
        var v = layer(el('div', { class: 'viewer', onclick: function () { v.remove(); } }, [
            el('img', { src: src, alt: '' }),
            el('button', { type: 'button', 'aria-label': '닫기', html: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>' })
        ]));
    }
    function copy(text) {
        var ok = function () { toast('복사했어요'); };
        if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(ok, fallback);
        fallback();
        function fallback() {
            var t = el('textarea', { style: 'position:fixed;opacity:0' }); t.value = text; document.body.appendChild(t);
            t.select(); try { document.execCommand('copy'); ok(); } catch (e) { toast('복사하지 못했어요'); } t.remove();
        }
    }

    // 꾹 누르기 (폰 500ms · PC 오른쪽 클릭)
    function onLongPress(root, selector, fn) {
        var timer = null, sx = 0, sy = 0, fired = false;
        root.addEventListener('pointerdown', function (e) {
            var t = e.target.closest(selector);
            if (!t || e.button > 0) return;
            fired = false; sx = e.clientX; sy = e.clientY;
            clearTimeout(timer);
            timer = setTimeout(function () { fired = true; if (navigator.vibrate) navigator.vibrate(10); fn(t); }, 500);
        });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { root.addEventListener(ev, function () { clearTimeout(timer); }); });
        root.addEventListener('pointermove', function (e) { if (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10) clearTimeout(timer); });
        root.addEventListener('contextmenu', function (e) {
            var t = e.target.closest(selector);
            if (!t) return;
            e.preventDefault(); clearTimeout(timer);
            if (!fired) fn(t);
            fired = false;
        });
        root.addEventListener('click', function (e) { if (fired) { e.stopPropagation(); e.preventDefault(); fired = false; } }, true);
    }

    function autosize(ta, max) {
        ta.style.height = 'auto';
        ta.style.height = Math.min(ta.scrollHeight + 2, max || 9999) + 'px';
    }

    // ---------------------------------------------------------------- 에러
    function handleErr(e, quiet) {
        if (!e) return;
        if (e.code === 'notoken' || e.code === 'nokey') { showSetup(); return; }
        if (e.code === 'badkey') { toast('열쇠가 맞지 않아요. 설정 → 이 기기에서 열쇠를 확인해 주세요', 3500); return; }
        if (e.status === 401 || e.status === 403 || e.status === 404) { toast('토큰 권한(Contents·Actions 읽기/쓰기)을 확인해 주세요', 3500); return; }
        if (!quiet) toast(e.message || '문제가 생겼어요', 3000);
    }

    // ---------------------------------------------------------------- 화면 높이 (아이폰 키보드)
    function fitViewport() {
        var vv = window.visualViewport;
        var h = vv ? vv.height : window.innerHeight;
        document.documentElement.style.setProperty('--app-h', h + 'px');
        if (vv && vv.offsetTop) window.scrollTo(0, 0);
    }

    // ================================================================ 처음 설치
    function showSetup(step) {
        $('#main').hidden = true;
        var box = $('#setup');
        box.hidden = false;
        if (!step) step = Core.token() ? 2 : 1;
        box.innerHTML = '';
        box.appendChild(el('div', { class: 'steps' }, [el('i', { class: 'on' }), el('i', { class: step >= 2 ? 'on' : '' })]));
        if (step === 1) setupToken(box); else setupKey(box);
    }

    function setupToken(box) {
        var inp = el('input', { class: 'inp', type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
        var err = el('div', { class: 'err', hidden: true });
        var btn = el('button', { class: 'btn primary block', type: 'button', text: '확인' });
        btn.onclick = async function () {
            var v = inp.value.trim();
            if (!v) { inp.focus(); return; }
            btn.disabled = true; btn.textContent = '확인하는 중…'; err.hidden = true;
            Core.token(v);
            try { await Core.api(''); showSetup(2); }
            catch (e) {
                Core.token('');
                err.hidden = false;
                err.textContent = e.status === 401 ? '토큰이 맞지 않아요. 다시 복사해 주세요.'
                    : e.status === 404 || e.status === 403 ? '이 저장소(' + Core.repo() + ')에 접근할 수 없어요. 토큰의 저장소 선택과 권한을 확인해 주세요.'
                        : '확인하지 못했어요: ' + (e.message || '');
                btn.disabled = false; btn.textContent = '확인';
            }
        };
        box.append(
            el('h1', { text: '안녕하세요 👋' }),
            el('p', { class: 'lead', text: names('{ai}와(과) 대화하려면 이 기기에 두 가지만 넣으면 돼요. 먼저 GitHub 토큰이에요.') }),
            el('div', { class: 'card' }, [
                el('div', { class: 'field' }, [
                    el('label', { text: 'GitHub 토큰' }),
                    inp, err
                ]),
                el('ol', {}, [
                    el('li', { text: 'GitHub 오른쪽 위 프사 → Settings → Developer settings' }),
                    el('li', { text: 'Personal access tokens → Fine-grained tokens → Generate new token' }),
                    el('li', { text: 'Repository access: Only select repositories → ' + Core.repo().split('/')[1] }),
                    el('li', { text: 'Permissions: Contents · Actions 를 Read and write 로' }),
                    el('li', { text: 'Generate token → 복사해서 위 칸에 붙여넣기' })
                ])
            ]),
            btn
        );
    }

    async function setupKey(box) {
        box.append(el('h1', { text: '열쇠' }), el('p', { class: 'lead', text: '확인하는 중…' }));
        var exists;
        try {
            var res = await Core.api('/contents/' + CONFIG + '?ref=main&t=' + Date.now(), { raw: true });
            if (res.status === 401) { Core.token(''); return showSetup(1); }
            exists = res.status === 200;
        } catch (e) { Core.token(''); return showSetup(1); }
        box.lastChild.remove();

        if (!exists) {
            var key = Core.keyText() || Core.newKey();
            var agree = el('input', { type: 'checkbox' });
            var go = el('button', { class: 'btn primary block', type: 'button', text: '시작하기', disabled: true });
            agree.onchange = function () { go.disabled = !agree.checked; };
            go.onclick = function () {
                Core.keyText(key);
                startMain('settings');
                toast('이름 · 프롬프트 · 모델을 넣고 저장해 주세요', 3000);
            };
            box.append(
                el('p', { class: 'lead', text: '대화를 암호화할 열쇠를 만들었어요. 이 열쇠가 있어야만 대화를 열 수 있어요.' }),
                el('div', { class: 'card' }, [
                    el('div', { class: 'key-box', text: key }),
                    el('div', { class: 'btn-row', style: 'margin-top:10px' }, [
                        el('button', { class: 'btn sm', type: 'button', text: '복사', onclick: function () { copy(key); } })
                    ]),
                    el('ol', {}, [
                        el('li', { text: '저장소 Settings → Secrets and variables → Actions → New repository secret' }),
                        el('li', { text: '이름은 VAULT_KEY, 값에 이 열쇠를 그대로 붙여넣기 → Add secret' }),
                        el('li', { text: '메모장 등에 따로 보관하기. 잃어버리면 대화를 못 열어요.' })
                    ]),
                    el('label', { class: 'check' }, [agree, el('span', { text: 'VAULT_KEY로 저장하고, 따로 보관했어요' })])
                ]),
                go
            );
        } else {
            var inp = el('input', { class: 'inp', type: 'password', placeholder: '열쇠 붙여넣기', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
            var err = el('div', { class: 'err', hidden: true });
            var btn = el('button', { class: 'btn primary block', type: 'button', text: '열기' });
            btn.onclick = async function () {
                var v = inp.value.replace(/\s+/g, '');
                if (!v) { inp.focus(); return; }
                btn.disabled = true; err.hidden = true;
                Core.keyText(v);
                try { await Core.readJSON(CONFIG, null); startMain('chat'); }
                catch (e) {
                    Core.keyText('');
                    err.hidden = false;
                    err.textContent = e.code === 'badkey' ? '열쇠가 맞지 않아요. 처음 만든 열쇠를 그대로 붙여 넣어 주세요.' : '확인하지 못했어요: ' + (e.message || '');
                    btn.disabled = false;
                }
            };
            box.append(
                el('p', { class: 'lead', text: '다른 기기에서 이미 설치했어요. 그때 만든 열쇠를 붙여 넣어 주세요.' }),
                el('div', { class: 'card' }, [el('div', { class: 'field' }, [el('label', { text: '열쇠' }), inp, err])]),
                btn,
                el('button', { class: 'btn ghost block', type: 'button', text: '토큰 다시 넣기', style: 'margin-top:8px', onclick: function () { Core.token(''); showSetup(1); } })
            );
        }
    }

    // ================================================================ 본 화면
    function startMain(tab) {
        $('#setup').hidden = true;
        $('#main').hidden = false;
        switchTab(tab || 'chat');
        loadAll();
    }

    function switchTab(name) {
        ['chat', 'letters', 'settings'].forEach(function (t) { $('#tab-' + t).hidden = t !== name; });
        document.querySelectorAll('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === name); });
        S.tab = name;
        if (name === 'chat') scrollBottom();
        if (name === 'settings') { if (!S.loaded) $('#settings').innerHTML = '<div class="empty">불러오는 중…</div>'; else if (!changedLeaves().length || !$('#memCard')) renderSettings(); }
        if (name === 'letters') renderLetters();
    }

    async function loadAll() {
        var btn = $('#btnReload');
        btn.classList.add('spin');
        try {
            var r = await Promise.all([Core.readJSON(CONFIG, null), Core.readJSON(CHAT, EMPTY())]);
            S.cfg = r[0].data || {}; S.hasCfg = !!r[0].data;
            setChat(r[1].data, true);
            S.loaded = true;
            renderHeader();
            var fresh = !S.form || !changedLeaves().length;
            if (fresh) { S.base = merge(DEF, S.cfg); S.form = clone(S.base); }
            if (S.tab === 'settings' && (fresh || !$('#settings').firstChild)) renderSettings();
            renderLetters();
            if (!S.hasCfg && S.tab !== 'settings') { switchTab('settings'); toast('설정에서 먼저 저장해 주세요', 2500); }
        } catch (e) { handleErr(e); }
        btn.classList.remove('spin');
    }

    async function reloadChat() {
        try { setChat((await Core.readJSON(CHAT, EMPTY())).data); } catch (e) { handleErr(e, true); }
    }

    function setChat(d, jump) {
        var atBottom = nearBottom();
        S.chat = norm(d);
        var ids = {};
        S.chat.chat.forEach(function (r) { ids[r.id] = 1; });
        S.local = S.local.filter(function (m) { return !ids[m.id]; });
        renderChat(jump || atBottom);
        if (S.openLetter) S.openLetter.render();
        if (S.tab === 'letters') renderLetters();
        if (S.tab === 'settings') renderMemoryOnly();
    }

    function renderHeader() {
        var name = aiName();
        $('#hdName').textContent = name;
        document.title = name;
        paintAvatar($('#hdAv'));
    }
    function paintAvatar(node, photo) {
        var p = photo !== undefined ? photo : C('ai_photo');
        node.textContent = (aiName() || '?').slice(0, 1);
        node.style.backgroundImage = '';
        if (p) Core.imageURL(p).then(function (u) { if (u) { node.style.backgroundImage = 'url("' + u + '")'; node.textContent = ''; } }).catch(function () {});
    }

    // ================================================================ 채팅
    function allRows() {
        var ids = {};
        S.chat.chat.forEach(function (r) { ids[r.id] = 1; });
        return S.chat.chat.concat(S.local.filter(function (m) { return !ids[m.id]; }));
    }
    function nearBottom() {
        var s = $('#chatScroll');
        return s.scrollHeight - s.scrollTop - s.clientHeight < 120;
    }
    function scrollBottom() {
        var s = $('#chatScroll');
        requestAnimationFrame(function () { s.scrollTop = s.scrollHeight; });
    }

    function lastPendingMe() {
        var upto = S.chat.answered_upto || '';
        var rows = allRows().filter(function (r) { return r.from === 'me' && r.at > upto && (shown(r.text) || r.img); });
        return rows.length ? rows[rows.length - 1].id : null;
    }

    function renderChat(toBottom) {
        var box = $('#msgs');
        var rows = allRows();
        var start = Math.max(0, rows.length - S.shown);
        var list = rows.slice(start);
        box.innerHTML = '';
        if (start > 0) box.appendChild(el('div', { class: 'more-hint', text: '위로 올리면 이전 대화' }));
        if (!rows.length && !S.running) box.appendChild(el('div', { class: 'empty-chat', text: aiName() + '에게 첫 메시지를 보내 보세요' }));
        var retryId = S.failed && !S.running ? lastPendingMe() : null;
        drawRows(box, list, { retryId: retryId });
        if (S.running) {
            var last = list[list.length - 1];
            var first = !last || last.from !== 'ai';
            box.appendChild(aiRow(first, [el('div', { class: 'bubble typing', html: '<i></i><i></i><i></i>' })], null, first));
        }
        if (toBottom) scrollBottom();
    }

    function aiRow(first, content, metaNode, gap) {
        return el('div', { class: 'row ai' + (first ? ' first' : '') + (gap ? ' gap' : '') }, [
            el('div', { class: 'avcol' }, first ? [avatarMini()] : []),
            el('div', { class: 'col' }, [
                first ? el('div', { class: 'nm', text: aiName() }) : null,
                el('div', { class: 'line' }, content.concat(metaNode ? [metaNode] : []))
            ])
        ]);
    }
    function avatarMini() {
        var a = el('div', { class: 'av' });
        paintAvatar(a);
        a.onclick = function () { var b = a.style.backgroundImage.match(/url\("(.+)"\)/); if (b) viewer(b[1]); };
        return a;
    }

    // 말풍선 그리기 (보관함 읽기 전용에도 씀)
    function drawRows(box, list, opt) {
        opt = opt || {};
        var prevDay = opt.prevDay || '';
        list.forEach(function (r, i) {
            var prev = list[i - 1], next = list[i + 1];
            var day = r.at.slice(0, 10);
            if (day !== prevDay) { box.appendChild(el('div', { class: 'day', text: dayLabel(day) })); prevDay = day; }
            var min = r.at.slice(0, 16);
            var first = !prev || prev.from !== r.from || prev.at.slice(0, 16) !== min;
            var lastOf = !next || next.from !== r.from || next.at.slice(0, 16) !== min;
            var meta = el('div', { class: 'meta' }, [
                opt.retryId === r.id ? el('button', { class: 'retry', type: 'button', 'aria-label': '다시 요청', html: '<svg viewBox="0 0 24 24"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/></svg>', onclick: function () { S.failed = false; kick(); } }) : null,
                r.fav ? el('span', { class: 'fav', text: '♥' }) : null,
                lastOf ? el('span', { text: timeLabel(r.at) }) : null
            ]);
            var content = bubbleNodes(r, opt.readonly);
            var row;
            if (r.from === 'ai') row = aiRow(first, content, meta, first && i > 0);
            else row = el('div', { class: 'row me' + (first ? ' first' : '') + (first && i > 0 ? ' gap' : '') }, [
                el('div', { class: 'col' }, [el('div', { class: 'line' }, content.concat([meta]))])
            ]);
            row.dataset.id = r.id;
            box.appendChild(row);
        });
    }

    function bubbleNodes(r, readonly) {
        var out = [];
        var local = !readonly && S.local.some(function (m) { return m.id === r.id; });
        if (r.img) {
            var ph = el('div', { class: 'photo hit ' + (r.land ? 'land' : 'port') });
            var ld = el('div', { class: 'loading', text: r._uploading ? '올리는 중…' : '' });
            ph.appendChild(ld);
            var src = r._url;
            var put = function (u) {
                if (!u) return;
                var im = el('img', { src: u, alt: '보낸 사진' });
                ph.appendChild(im);
                if (!r._uploading) ld.remove();
                ph.onclick = function () { viewer(u); };
            };
            if (src) put(src); else Core.imageURL(r.img).then(put).catch(function () { ld.textContent = '사진을 못 불러왔어요'; });
            out.push(ph);
        }
        var text = shown(r.text);
        if (!text && !r.img && hasOOC(r.text)) {
            var chip = el('div', { class: 'ooc hit', text: 'OOC' });
            chip.addEventListener('dblclick', function () { if (!readonly) editMsg(r.id); });
            out.push(chip);
        } else if (text) {
            var m = r.from === 'ai' && text.match(PHOTO_RE);
            if (m) out.push(el('div', { class: 'pcard hit' }, [el('div', { class: 'cam', text: '📷' }), el('div', { text: m[1] })]));
            else out.push(el('div', { class: 'bubble hit' + (local ? ' pending' : ''), html: linkify(text) }));
        } else if (!r.img) {
            out.push(el('div', { class: 'bubble hit', text: ' ' }));
        }
        if (out.length > 1) {   // 사진 + 글이면 위아래로
            var wrap = el('div', { style: 'display:flex;flex-direction:column;gap:4px;align-items:' + (r.from === 'me' ? 'flex-end' : 'flex-start') }, out);
            return [wrap];
        }
        return out;
    }

    // ---- 보내기
    function canSend() { $('#btnSend').disabled = !$('#input').value.trim(); }

    function cleanMsg(m) {
        var o = { id: m.id, from: 'me', text: m.text, at: m.at };
        if (m.img) { o.img = m.img; o.land = !!m.land; }
        return o;
    }

    function persist(m, restoreText) {
        var job = Core.modifyJSON(CHAT, EMPTY(), function (d) {
            norm(d);
            if (!d.chat.some(function (x) { return x.id === m.id; })) d.chat.push(cleanMsg(m));
        }, '메시지').then(function (d) {
            m._saved = true;
            setChat(d);
            return true;
        }).catch(function (e) {
            S.local = S.local.filter(function (x) { return x.id !== m.id; });
            renderChat(false);
            if (restoreText != null) {
                var inp = $('#input');
                inp.value = restoreText + (inp.value ? '\n' + inp.value : '');
                autosize(inp, 140); canSend();
            }
            toast('저장하지 못했어요', 2500);
            handleErr(e, true);
            return false;
        });
        S.saving = Promise.all([S.saving, job]).then(function () {}, function () {});
        return job;
    }

    function sendText() {
        var inp = $('#input');
        var raw = inp.value.replace(/\s+$/, '');
        if (!raw.trim()) return;
        inp.value = ''; autosize(inp, 140); canSend();
        var m = { id: uid('m'), from: 'me', text: raw, at: stamp() };
        S.local.push(m);
        renderChat(true);
        var oocOnly = !shown(raw) && hasOOC(raw);
        persist(m, raw).then(function (ok) {
            if (ok && oocOnly) toast('다음 답부터 반영돼요');
        });
        if (!oocOnly) schedule();
    }

    async function sendPhotos(files) {
        for (var i = 0; i < files.length; i++) {
            var f = files[i];
            var m = { id: uid('m'), from: 'me', text: '', at: stamp(), img: 'local', land: true, _uploading: true, _url: URL.createObjectURL(f) };
            S.local.push(m);
            renderChat(true);
            try {
                var up = await Core.uploadImage(f, 'chat');
                m.img = up.path; m.land = up.land; m._url = up.url; delete m._uploading;
                renderChat(true);
                persist(m, null);
                schedule();
            } catch (e) {
                S.local = S.local.filter(function (x) { return x.id !== m.id; });
                renderChat(false);
                toast('사진을 올리지 못했어요', 2500);
                handleErr(e, true);
            }
        }
    }

    function schedule() {
        clearTimeout(S.timer);
        S.timer = setTimeout(kick, 4000);
    }

    async function kick() {
        clearTimeout(S.timer);
        if (S.running) { S.again = true; return; }
        S.running = true; S.failed = false;
        renderChat(nearBottom());
        var ok = true;
        try {
            await S.saving;
            if (!lastPendingMe()) { S.running = false; renderChat(false); return; }
            var old = S.chat.updated_at;
            var res = await Core.runAI('chat');
            if (res === 'success') {
                setChat(await Core.reloadUntilChanged(CHAT, EMPTY(), old));
            } else {
                ok = false;
                await reloadChat();
            }
        } catch (e) { ok = false; handleErr(e, true); }
        S.running = false;
        if (S.again) { S.again = false; return kick(); }
        if (!ok || lastPendingMe()) {
            S.failed = true;
            toast('답장을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4000);
        }
        renderChat(nearBottom() || ok);
    }

    // ---- 꾹 누르기 메뉴
    function findRow(id) { return allRows().filter(function (r) { return r.id === id; })[0]; }

    async function msgMenu(node) {
        var row = node.closest('.row');
        if (!row || !row.dataset.id) return;
        var r = findRow(row.dataset.id);
        if (!r) return;
        if (S.local.some(function (m) { return m.id === r.id; })) { toast('저장 중이에요'); return; }
        var peek = shown(r.text) || (r.img ? '사진' : 'OOC');
        var k = await sheet([
            { key: 'fav', label: r.fav ? '♡ 하트 빼기' : '♥ 하트' },
            { key: 'edit', label: '수정' },
            { key: 'copy', label: '복사' },
            { key: 'del', label: '삭제', danger: true }
        ], peek.length > 80 ? peek.slice(0, 80) + '…' : peek);
        if (k === 'fav') changeMsg(r.id, function (x) { if (x.fav) delete x.fav; else x.fav = true; });
        if (k === 'edit') editMsg(r.id);
        if (k === 'copy') copy(shown(r.text) || r.text || '');
        if (k === 'del' && await confirmBox('메시지를 지울까요?', '지우면 되돌릴 수 없어요.', '삭제', true)) {
            mutateChat(function (d) { d.chat = d.chat.filter(function (x) { return x.id !== r.id; }); }, '삭제');
        }
    }
    async function editMsg(id) {
        var r = findRow(id);
        if (!r) return;
        var v = await editBox('메시지 수정', r.text || '');
        if (v == null || v === r.text) return;
        changeMsg(id, function (x) { x.text = v; });
    }
    function changeMsg(id, fn) {
        return mutateChat(function (d) { d.chat.forEach(function (x) { if (x.id === id) fn(x); }); }, '수정');
    }
    function mutateChat(fn, msg) {
        return Core.modifyJSON(CHAT, EMPTY(), function (d) { norm(d); fn(d); }, msg)
            .then(function (d) { setChat(d); return d; })
            .catch(function (e) { toast('저장하지 못했어요', 2500); handleErr(e, true); });
    }

    // ---- 위치로 이동
    function jumpTo(id) {
        var rows = allRows();
        var idx = rows.findIndex(function (r) { return r.id === id; });
        if (idx < 0) return;
        if (rows.length - idx > S.shown) S.shown = rows.length - idx + 20;
        switchTab('chat');
        renderChat(false);
        setTimeout(function () {
            var row = $('.row[data-id="' + id + '"]');
            if (!row) return;
            row.scrollIntoView({ block: 'center' });
            var h = row.querySelector('.hit');
            if (h) { h.classList.remove('flash'); void h.offsetWidth; h.classList.add('flash'); }
        }, 60);
    }

    // ---- 하트 모아 보기 · 검색
    function rowPreview(r) { return shown(r.text) || (r.img ? '📷 사진' : 'OOC'); }

    function openFavs() {
        var p = panel('하트 모아 보기');
        var favs = allRows().filter(function (r) { return r.fav; }).reverse();
        if (!favs.length) { p.body.appendChild(el('div', { class: 'empty', text: '하트를 누른 말풍선이 여기에 모여요.\n말풍선을 꾹 눌러 ♥ 하트를 눌러 보세요.' })); return; }
        favs.forEach(function (r) {
            p.body.appendChild(el('button', { class: 'result', type: 'button', onclick: function () { p.close(); jumpTo(r.id); } }, [
                el('span', { class: 'w', text: (r.from === 'ai' ? aiName() : '나') + ' · ' + shortWhen(r.at) }),
                el('span', { class: 't', text: rowPreview(r) })
            ]));
        });
    }

    function openSearch() {
        var inp = el('input', { class: 'inp', type: 'search', placeholder: '대화에서 찾기', enterkeyhint: 'search' });
        var p = panel('검색', { top: el('div', { class: 'search-box' }, [inp]) });
        function run() {
            var q = inp.value.trim();
            p.body.innerHTML = '';
            if (!q) return;
            var lq = q.toLowerCase();
            var hits = allRows().filter(function (r) { return shown(r.text).toLowerCase().indexOf(lq) >= 0; }).reverse();
            if (!hits.length) { p.body.appendChild(el('div', { class: 'empty', text: '찾는 말이 없어요' })); return; }
            hits.slice(0, 300).forEach(function (r) {
                var t = shown(r.text), i = t.toLowerCase().indexOf(lq);
                var from = Math.max(0, i - 30);
                var snip = (from ? '…' : '') + t.slice(from, i) + '\u0000' + t.slice(i, i + q.length) + '\u0001' + t.slice(i + q.length, i + q.length + 80);
                var html = esc(snip).replace('\u0000', '<mark>').replace('\u0001', '</mark>');
                p.body.appendChild(el('button', { class: 'result', type: 'button', onclick: function () { p.close(); jumpTo(r.id); } }, [
                    el('span', { class: 'w', text: (r.from === 'ai' ? aiName() : '나') + ' · ' + shortWhen(r.at) }),
                    el('span', { class: 't', html: html })
                ]));
            });
        }
        var t;
        inp.addEventListener('input', function () { clearTimeout(t); t = setTimeout(run, 150); });
        setTimeout(function () { inp.focus(); }, 80);
    }

    // ================================================================ 편지
    function renderLetters() {
        var box = $('#letters');
        if (!box) return;
        box.innerHTML = '';
        var today = letterDay();
        var L = S.chat.letters || {};
        if (S.letterBusy) {
            box.appendChild(el('div', { class: 'letter-get busy' }, [el('span', { class: 'typing', html: '<i></i><i></i><i></i>' }), el('span', { text: '편지 쓰는 중… (1~2분)' })]));
        } else if (!L[today] && S.loaded) {
            box.appendChild(el('button', { class: 'letter-get', type: 'button', onclick: function () { getLetter(today, false); } }, ['✉️ ', '오늘 편지 받기']));
        }
        var days = Object.keys(L).sort().reverse();
        if (!days.length && !S.letterBusy) {
            box.appendChild(el('div', { class: 'empty', text: names('아직 편지가 없어요.\n하루에 한 통, 그날 나눈 이야기로 {ai}이(가) 편지를 써 줘요.') }));
        }
        days.forEach(function (d) {
            var lt = L[d] || {};
            var n = (lt.replies || []).length;
            var item = el('button', { class: 'letter-item', type: 'button', onclick: function () { openLetter(d); } }, [
                el('div', { class: 'd', text: dayLabel(d) }),
                el('div', { class: 'p', text: String(lt.body || '').replace(/\s+/g, ' ').slice(0, 120) }),
                n ? el('div', { class: 'c', text: '답장 ' + n + '개' }) : null
            ]);
            item.dataset.day = d;
            box.appendChild(item);
        });
    }

    async function getLetter(day, force) {
        if (S.letterBusy) return;
        S.letterBusy = day;
        renderLetters();
        if (S.openLetter) S.openLetter.render();
        try {
            var old = S.chat.updated_at;
            var res = await Core.runAI('letter', force ? { date: day, force: 'true' } : {});
            if (res === 'success') setChat(await Core.reloadUntilChanged(CHAT, EMPTY(), old));
            else { await reloadChat(); toast('편지를 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4000); }
        } catch (e) { handleErr(e); }
        S.letterBusy = '';
        renderLetters();
        if (S.openLetter) S.openLetter.render();
    }

    async function letterMenu(day) {
        var lt = S.chat.letters[day];
        if (!lt) return;
        var k = await sheet([
            { key: 'redo', label: '다시 쓰기' },
            { key: 'copy', label: '복사' },
            { key: 'del', label: '삭제', danger: true }
        ], dayLabel(day));
        if (k === 'redo' && await confirmBox('편지를 다시 쓸까요?', '지금 편지는 새 편지로 바뀌어요. 답장도 함께 사라져요.', '다시 쓰기')) getLetter(day, true);
        if (k === 'copy') copy(lt.body || '');
        if (k === 'del' && await confirmBox('편지를 지울까요?', '답장까지 함께 지워져요.', '삭제', true)) {
            await mutateChat(function (d) { delete d.letters[day]; }, '편지 삭제');
            if (S.openLetter && S.openLetter.day === day) S.openLetter.close();
        }
    }

    function openLetter(day) {
        var p = panel(dayLabel(day), {
            onclose: function () { S.openLetter = null; },
            tools: el('button', { class: 'icon-btn', type: 'button', 'aria-label': '더 보기', html: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg>', onclick: function () { letterMenu(day); } })
        });
        var draft = '';
        function render() {
            var lt = S.chat.letters[day];
            var keep = p.body.querySelector('textarea');
            if (keep) draft = keep.value;
            p.body.innerHTML = '';
            if (S.letterBusy === day) { p.body.appendChild(el('div', { class: 'note', text: '편지 다시 쓰는 중… (1~2분)' })); return; }
            if (!lt) { p.body.appendChild(el('div', { class: 'empty', text: '편지가 없어요' })); return; }
            var paper = el('div', { class: 'paper' }, [
                el('div', { class: 'pd', text: dayLabel(day) }),
                el('div', { class: 'pb', text: lt.body || '' }),
                el('div', { class: 'ps', text: '— ' + aiName() })
            ]);
            p.body.appendChild(paper);
            var reps = lt.replies || [];
            if (reps.length) p.body.appendChild(el('div', { class: 'thread' }, reps.map(function (r) {
                return el('div', { class: 'tmsg ' + (r.from === 'me' ? 'me' : 'ai') }, [
                    el('span', { class: 'w', text: (r.from === 'me' ? '나' : aiName()) + ' · ' + timeLabel(r.at) }), r.text
                ]);
            })));
            var aiCount = reps.filter(function (r) { return r.from === 'ai'; }).length;
            if (S.replyBusy === day) {
                p.body.appendChild(el('div', { class: 'tmsg ai' }, [el('span', { class: 'typing', html: '<i></i><i></i><i></i>' })]));
                p.body.appendChild(el('div', { class: 'note', text: '답글 쓰는 중…' }));
            } else if (aiCount >= +C('max_letter_replies')) {
                p.body.appendChild(el('div', { class: 'note', text: '이 편지에는 답글을 더 받을 수 없어요.' }));
            } else {
                var ta = el('textarea', { class: 'ta', placeholder: '답장 쓰기', rows: 3 });
                ta.value = draft;
                ta.addEventListener('input', function () { autosize(ta, 260); });
                var send = el('button', { class: 'btn primary', type: 'button', text: '보내기' });
                send.onclick = function () { sendReply(day, ta.value, send); };
                p.body.appendChild(el('div', { class: 'reply-box' }, [ta, send]));
            }
        }
        S.openLetter = { day: day, render: render, close: p.close };
        onLongPress(p.body, '.paper', function () { letterMenu(day); });
        render();
    }

    async function sendReply(day, text, btn) {
        text = String(text || '').replace(/\s+$/, '');
        if (!text.trim() || S.replyBusy) return;
        btn.disabled = true;
        var item = { id: uid('r'), from: 'me', text: text, at: stamp() };
        var d = await mutateChat(function (d) {
            var lt = d.letters[day];
            if (!lt) return;
            lt.replies = lt.replies || [];
            if (!lt.replies.some(function (x) { return x.id === item.id; })) lt.replies.push(item);
        }, '편지 답장');
        if (!d) { btn.disabled = false; return; }
        if (S.openLetter) { var ta = S.openLetter.day === day && $('.panel textarea'); if (ta) ta.value = ''; }
        S.replyBusy = day;
        if (S.openLetter) S.openLetter.render();
        try {
            var old = S.chat.updated_at;
            var res = await Core.runAI('reply', { date: day });
            if (res === 'success') setChat(await Core.reloadUntilChanged(CHAT, EMPTY(), old));
            else { await reloadChat(); toast('답글을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4000); }
        } catch (e) { handleErr(e); }
        S.replyBusy = '';
        if (S.openLetter) S.openLetter.render();
        renderLetters();
    }

    // ================================================================ 설정
    var PROMPTS = [
        ['character', '캐릭터 프롬프트', '성격 · 관계 · 말투 · 배경 등 캐릭터 설정을 통째로 붙여 넣으세요.', '여기에 캐릭터 프롬프트를 붙여 넣으세요', true],
        ['user', '나에 대해', '{ai}이(가) 알고 있으면 좋을 내 정보 (선택)', '예: 회사원, 고양이 한 마리와 살아요'],
        ['examples', '말투 예시', '{ai}의 말투를 보여 주는 예시 대화 (선택)', '예: 응? 뭐야 ㅋㅋ 보고 싶었어'],
        ['rules', '절대 규칙', '절대 하면 안 되는 것 (선택)', '예: 반말만 써. 이모티콘은 쓰지 마.'],
        ['chat', '메시지 쓰는 법', '답장을 어떻게 쓸지', '짧은 말풍선 1~3개. 메신저처럼 자연스럽게.'],
        ['letter', '편지 쓰는 법', '하루 한 통 편지를 어떻게 쓸지', '손편지. 500~900자. 오늘 나눈 이야기를 떠올리며.'],
        ['reply', '답글 쓰는 법', '편지에 단 내 답장에 어떻게 답할지', '짧은 추신. 2~5문장.'],
        ['photo', '사진 규칙', '사진 보내는 척 (사진: 설명) 카드를 언제 쓸지. 아예 안 보내게 하려면 \'사진은 보내지 마.\'', PHOTO_RULE]
    ];
    var LEAVES = ['ai_name', 'user_name', 'ai_photo', 'timezone',
        'prompt.character', 'prompt.user', 'prompt.examples', 'prompt.rules', 'prompt.chat', 'prompt.letter', 'prompt.reply', 'prompt.photo',
        'models.main', 'models.light', 'think.chat', 'think.letter', 'temperature', 'max_bubbles', 'one_sentence',
        'max_chat_replies_per_day', 'max_letter_replies', 'memory_every', 'memory_chars', 'history', 'history_days'];

    function changedLeaves() {
        if (!S.form || !S.base) return [];
        return LEAVES.filter(function (p) { return JSON.stringify(getP(S.form, p)) !== JSON.stringify(getP(S.base, p)); });
    }
    function isDirty() { return !!S.form && (changedLeaves().length > 0 || (S.loaded && !S.hasCfg)); }
    function updateSaveBar() {
        var d = isDirty();
        $('#saveBar').hidden = !d;
        $('#tab-settings').classList.toggle('has-save', d);
        $('#btnRevert').hidden = !S.hasCfg;
    }

    function bind(node, path, kind) {
        var v = getP(S.form, path);
        if (kind === 'lines') node.value = (v || []).join('\n');
        else if (kind === 'bool') node.checked = !!v;
        else node.value = v == null ? '' : v;
        node.addEventListener(kind === 'bool' || node.tagName === 'SELECT' ? 'change' : 'input', function () {
            var x;
            if (kind === 'lines') x = node.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
            else if (kind === 'bool') x = node.checked;
            else if (kind === 'num') { x = node.value === '' ? '' : Number(node.value); if (x !== '' && isNaN(x)) x = ''; }
            else x = node.value;
            setP(S.form, path, x);
            updateSaveBar();
        });
        return node;
    }
    function field(label, hint, input, extra) {
        return el('div', { class: 'field' }, [el('label', { text: label }), hint ? el('p', { class: 'hint', text: hint }) : null, input, extra || null]);
    }
    function textInput(path, ph) { return bind(el('input', { class: 'inp', type: 'text', placeholder: ph || '' }), path); }
    function numInput(path, min, max, step) { return bind(el('input', { class: 'inp', type: 'number', inputmode: 'decimal', min: min, max: max, step: step || 1 }), path, 'num'); }
    function areaInput(path, ph, cls, kind) {
        var ta = bind(el('textarea', { class: 'ta ' + (cls || ''), placeholder: ph || '' }), path, kind);
        var grow = function () { autosize(ta, 2000); };
        ta.addEventListener('input', grow);
        requestAnimationFrame(grow);
        return ta;
    }
    function names(s) {
        var a = C('ai_name'), u = C('user_name');
        s = s.replace(/\{ai\}/g, a).replace(/\{user\}/g, u);
        [['이(가)', '이', '가'], ['은(는)', '은', '는'], ['을(를)', '을', '를'], ['와(과)', '과', '와']].forEach(function (j) {
            s = s.replace(new RegExp('([가-힣])' + j[0].replace(/[()]/g, '\\$&'), 'g'), function (_, ch) {
                return ch + ((ch.charCodeAt(0) - 0xAC00) % 28 ? j[1] : j[2]);
            });
        });
        return s;
    }

    function renderSettings() {
        var box = $('#settings');
        if (!S.form) { box.innerHTML = '<div class="empty">불러오는 중…</div>'; return; }
        var y = box.scrollTop;
        box.innerHTML = '';

        // 1. 프로필
        var av = el('div', { class: 'av lg' });
        paintAvatar(av, S.form.ai_photo);
        var file = el('input', { type: 'file', accept: 'image/*', hidden: true });
        file.onchange = async function () {
            var f = file.files[0]; file.value = '';
            if (!f) return;
            toast('사진 올리는 중…');
            try {
                var up = await Core.uploadImage(f, 'profile');
                S.form.ai_photo = up.path;
                av.style.backgroundImage = 'url("' + up.url + '")'; av.textContent = '';
                updateSaveBar();
            } catch (e) { toast('사진을 올리지 못했어요'); handleErr(e, true); }
        };
        var tz = textInput('timezone', 'Asia/Seoul');
        tz.setAttribute('list', 'tzlist');
        box.append(
            el('div', { class: 'sec-title', text: '프로필' }),
            el('div', { class: 'card' }, [
                el('div', { class: 'profile-top' }, [av, el('div', { class: 'btn-row' }, [
                    el('button', { class: 'btn sm', type: 'button', text: '프사 바꾸기', onclick: function () { file.click(); } }),
                    S.form.ai_photo ? el('button', { class: 'btn sm ghost', type: 'button', text: '프사 지우기', onclick: function () { S.form.ai_photo = ''; av.style.backgroundImage = ''; av.textContent = (S.form.ai_name || '?').slice(0, 1); updateSaveBar(); } }) : null
                ]), file]),
                el('div', { class: 'grid2' }, [
                    field('AI 이름', null, textInput('ai_name', '이현')),
                    field('나를 부를 이름', null, textInput('user_name', '이온'))
                ]),
                field('시간대', '기기 시간대와 같아야 해요', tz),
                el('datalist', { id: 'tzlist' }, ['Asia/Seoul', 'Asia/Tokyo', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Australia/Sydney'].map(function (z) { return el('option', { value: z }); }))
            ])
        );

        // 2. 프롬프트
        var pc = el('div', { class: 'card' }, [el('p', { class: 'desc', html: '<b>{ai}</b> <b>{user}</b>는 이름으로 바뀌어요. <b>{user}이(가)</b>처럼 쓰면 조사도 맞춰져요.' })]);
        PROMPTS.forEach(function (pr) {
            var ta = areaInput('prompt.' + pr[0], pr[3], pr[4] ? 'big' : '');
            var cnt = el('div', { class: 'count' });
            var upd = function () { cnt.textContent = ta.value.length.toLocaleString() + '자'; };
            ta.addEventListener('input', upd); upd();
            pc.appendChild(field(pr[1], names(pr[2]), ta, cnt));
        });
        box.append(el('div', { class: 'sec-title', text: '프롬프트' }), pc);

        // 3. AI
        function thinkSel(path) {
            return bind(el('select', { class: 'inp' }, [['off', '끄기'], ['low', '낮음'], ['medium', '보통'], ['high', '높음']].map(function (o) { return el('option', { value: o[0], text: o[1] }); })), path);
        }
        var temp = numInput('temperature', 0, 2, 0.05);
        var range = el('input', { type: 'range', min: 0, max: 2, step: 0.05 });
        range.value = S.form.temperature;
        range.oninput = function () { temp.value = range.value; temp.dispatchEvent(new Event('input')); };
        temp.addEventListener('input', function () { range.value = temp.value; });
        var oneSw = el('label', { class: 'switch' }, [bind(el('input', { type: 'checkbox' }), 'one_sentence', 'bool'), el('span')]);
        box.append(
            el('div', { class: 'sec-title', text: 'AI' }),
            el('div', { class: 'card' }, [
                el('p', { class: 'desc', text: 'Google AI Studio의 모델 목록에서 이름을 복사해 넣으세요. 한 줄에 하나, 위에서부터 시도해요.' }),
                field('편지용 모델', null, areaInput('models.main', '예: gemini-…', 'mono', 'lines')),
                field('메시지용 모델', '메시지 · 답글 · 기억 정리에 써요', areaInput('models.light', '예: gemini-…', 'mono', 'lines')),
                el('div', { class: 'grid2' }, [
                    field('생각 단계 · 메시지', null, thinkSel('think.chat')),
                    field('생각 단계 · 편지', null, thinkSel('think.letter'))
                ]),
                el('p', { class: 'hint', style: 'margin-top:6px', text: '높을수록 깊지만 느리고 무료 한도를 빨리 써요' }),
                field('창의성', '0~2, 기본 0.95', el('div', { class: 'range-row' }, [range, temp])),
                el('div', { class: 'grid2' }, [
                    field('말풍선 최대 개수', '1~8', numInput('max_bubbles', 1, 8)),
                    field('하루 답장 한도', null, numInput('max_chat_replies_per_day', 1, 999)),
                    field('편지 답글 한도', null, numInput('max_letter_replies', 0, 50)),
                    field('기억 정리 주기', '메시지 N개마다', numInput('memory_every', 5, 500)),
                    field('기억 길이', '글자 수', numInput('memory_chars', 100, 5000, 50)),
                    field('읽을 대화 · 개수', '최근 N개', numInput('history', 5, 200)),
                    field('읽을 대화 · 날짜', '최근 N일', numInput('history_days', 0.5, 60, 0.5))
                ]),
                el('div', { class: 'field toggle-row' }, [el('div', {}, [el('div', { class: 'lbl', text: '말풍선 하나에 한 문장씩' }), el('p', { class: 'hint', text: '문장마다 말풍선을 나눠요' })]), oneSw])
            ])
        );

        // 4. 기억
        box.append(el('div', { class: 'sec-title', text: '기억' }), el('div', { class: 'card', id: 'memCard' }));
        renderMemoryOnly();

        // 5. 보관함
        var arch = el('div', { class: 'card' }, [
            el('p', { class: 'desc', text: '90일이 지난 대화도 지난달까지는 달마다 보관돼요.' }),
            el('button', { class: 'btn sm', type: 'button', text: '보관함 열기', onclick: openArchive })
        ]);
        box.append(el('div', { class: 'sec-title', text: '보관함' }), arch);

        // 6. 이 기기
        var keyShown = false;
        var keyBox = el('div', { class: 'key-box', text: '••••••••••••••••••••••••' });
        var ownerRepo = Core.repo();
        box.append(
            el('div', { class: 'sec-title', text: '이 기기' }),
            el('div', { class: 'card' }, [
                el('div', { class: 'kv' }, [el('span', { text: '저장소' }), el('span', { text: ownerRepo })]),
                el('div', { class: 'kv' }, [el('span', { text: 'GitHub 토큰' }), el('span', { text: Core.token() ? '넣어 둠' : '없음' })]),
                el('div', { class: 'btn-row', style: 'margin:6px 0 16px' }, [
                    el('button', { class: 'btn sm', type: 'button', text: '토큰 바꾸기', onclick: changeToken }),
                    el('button', { class: 'btn sm danger', type: 'button', text: '토큰 지우기', onclick: async function () {
                        if (await confirmBox('이 기기에서 토큰을 지울까요?', '다시 넣기 전까지 대화를 볼 수 없어요.', '지우기', true)) { Core.token(''); showSetup(1); }
                    } })
                ]),
                el('div', { class: 'lbl', style: 'font-weight:600;font-size:14px;margin-bottom:6px', text: '열쇠' }),
                keyBox,
                el('div', { class: 'btn-row', style: 'margin-top:8px' }, [
                    el('button', { class: 'btn sm', type: 'button', text: '보기', onclick: function (e) { keyShown = !keyShown; keyBox.textContent = keyShown ? Core.keyText() : '••••••••••••••••••••••••'; e.target.textContent = keyShown ? '가리기' : '보기'; } }),
                    el('button', { class: 'btn sm', type: 'button', text: '복사', onclick: function () { copy(Core.keyText()); } }),
                    el('button', { class: 'btn sm', type: 'button', text: '바꾸기', onclick: changeKey })
                ]),
                el('p', { class: 'small', style: 'margin-top:12px', text: '열쇠는 저장소 Secret VAULT_KEY와 같아야 해요. 잃어버리면 대화를 못 열어요.' }),
                el('div', { style: 'margin-top:14px' }, [el('a', { class: 'link', href: 'https://github.com/' + ownerRepo + '/actions', target: '_blank', rel: 'noopener', text: 'Actions 기록 열기 →' })])
            ])
        );
        box.scrollTop = y;
        updateSaveBar();
    }

    function renderMemoryOnly() {
        var card = $('#memCard');
        if (!card) return;
        var mem = S.chat.memory || {};
        if (card.querySelector('textarea') && card.querySelector('textarea').dataset.dirty) return;   // 고치는 중엔 그대로
        card.innerHTML = '';
        var upto = mem.upto || '';
        var cnt = S.chat.chat.filter(function (r) { return r.at > upto && (r.from === 'ai' || shown(r.text) || r.img); }).length;
        var left = Math.max(0, +C('memory_every') - cnt);
        var ta = el('textarea', { class: 'ta', placeholder: names('아직 기억이 없어요. 대화가 쌓이면 {ai}이(가) 스스로 정리해요.') });
        ta.value = mem.summary || '';
        var save = el('button', { class: 'btn sm primary', type: 'button', text: '기억 저장', disabled: true });
        ta.addEventListener('input', function () { autosize(ta, 2000); ta.dataset.dirty = '1'; save.disabled = ta.value === (mem.summary || ''); });
        requestAnimationFrame(function () { autosize(ta, 2000); });
        save.onclick = async function () {
            save.disabled = true;
            var v = ta.value;
            var d = await mutateChat(function (d) { d.memory = Object.assign({}, d.memory, { summary: v, edited: true }); }, '기억 수정');
            delete ta.dataset.dirty;
            if (d) { toast('기억을 저장했어요'); renderMemoryOnly(); } else save.disabled = false;
        };
        var redo = el('button', { class: 'btn sm', type: 'button', text: S.memoryBusy ? '정리하는 중…' : '지금 다시 정리', disabled: S.memoryBusy });
        redo.onclick = async function () {
            S.memoryBusy = true; renderMemoryOnly();
            try {
                var old = S.chat.updated_at;
                var res = await Core.runAI('memory');
                if (res === 'success') { setChat(await Core.reloadUntilChanged(CHAT, EMPTY(), old)); toast('기억을 다시 정리했어요'); }
                else { toast('정리하지 못했어요. GitHub → Actions → ai 기록을 확인해 주세요', 4000); }
            } catch (e) { handleErr(e); }
            S.memoryBusy = false; renderMemoryOnly();
        };
        var log = (S.chat.memory_log || []).slice().reverse();
        card.append(
            el('p', { class: 'desc', text: (mem.at ? '마지막 정리: ' + shortWhen(mem.at) + (mem.edited ? ' · 직접 고침' : '') + ' · ' : '') + '다음 정리까지 메시지 ' + left + '개' }),
            ta,
            el('div', { class: 'btn-row', style: 'margin-top:10px' }, [save, redo]),
            log.length ? el('details', { class: 'log' }, [el('summary', { text: '지난 기억 ' + log.length + '개' })].concat(log.map(function (m) {
                return el('div', { class: 'log-item' }, [el('span', { class: 'w', text: m.at ? shortWhen(m.at) : '' }), m.summary || '']);
            }))) : null
        );
    }

    async function saveSettings() {
        var btn = $('#btnSave');
        var paths = S.hasCfg ? changedLeaves() : LEAVES.slice();
        var form = clone(S.form);
        if (!String(form.ai_name || '').trim()) { toast('AI 이름을 넣어 주세요'); return; }
        btn.disabled = true; btn.textContent = '저장하는 중…';
        try {
            var next = await Core.modifyJSON(CONFIG, {}, function (d) {
                paths.forEach(function (p) { setP(d, p, clone(getP(form, p) === undefined ? '' : getP(form, p))); });
            }, '설정');
            S.cfg = next; S.hasCfg = true;
            S.base = merge(DEF, next); S.form = clone(S.base);
            renderHeader();
            renderSettings();
            renderChat(false);
            toast('저장했어요');
            if (!(next.models && ((next.models.light || []).length || (next.models.main || []).length))) toast('모델 이름도 넣어야 답장이 와요', 3000);
        } catch (e) { toast('저장하지 못했어요', 2500); handleErr(e, true); }
        btn.disabled = false; btn.textContent = '저장';
    }

    async function changeToken() {
        var v = await editBox('새 GitHub 토큰', '');
        if (v == null || !v.trim()) return;
        var old = Core.token();
        Core.token(v.trim());
        try { await Core.api(''); toast('토큰을 바꿨어요'); loadAll(); }
        catch (e) { Core.token(old); toast('이 토큰으로는 저장소에 접근할 수 없어요', 3000); }
    }
    async function changeKey() {
        var v = await editBox('열쇠 바꾸기 (같은 열쇠를 붙여넣기)', '');
        if (v == null || !v.trim()) return;
        var old = Core.keyText();
        Core.keyText(v.replace(/\s+/g, ''));
        try { await Core.readJSON(CONFIG, null); toast('열쇠를 바꿨어요'); loadAll(); }
        catch (e) { Core.keyText(old); toast(e.code === 'badkey' ? '열쇠가 맞지 않아요' : '확인하지 못했어요', 3000); }
    }

    async function openArchive() {
        var p = panel('보관함');
        p.body.appendChild(el('div', { class: 'empty', text: '불러오는 중…' }));
        var list = [];
        try {
            var res = await Core.api('/contents/data/archive?ref=main&t=' + Date.now(), { raw: true });
            if (res.ok) list = (await res.json()).filter(function (f) { return /^chat-\d{4}-\d{2}\.json$/.test(f.name); });
        } catch (e) { handleErr(e, true); }
        p.body.innerHTML = '';
        if (!list.length) { p.body.appendChild(el('div', { class: 'empty', text: '아직 보관된 달이 없어요.\n한 달이 지나면 여기에 쌓여요.' })); return; }
        list.sort(function (a, b) { return b.name < a.name ? -1 : 1; }).forEach(function (f) {
            var mth = f.name.slice(5, 12);
            p.body.appendChild(el('button', { class: 'result', type: 'button', onclick: function () { openMonth(f.path, mth); } }, [
                el('span', { class: 't', text: mth.replace('-', '년 ') + '월' })
            ]));
        });
    }
    async function openMonth(path, mth) {
        var p = panel(mth.replace('-', '년 ') + '월', { chatlike: true });
        try {
            var d = (await Core.readJSON(path, { chat: [] })).data || { chat: [] };
            var box = el('div', { class: 'msgs' });
            drawRows(box, (d.chat || []).slice().sort(function (a, b) { return a.at < b.at ? -1 : 1; }), { readonly: true });
            p.body.appendChild(box);
        } catch (e) { p.body.appendChild(el('div', { class: 'empty', text: '불러오지 못했어요' })); handleErr(e, true); }
    }

    // ================================================================ 시작
    function wire() {
        fitViewport();
        if (window.visualViewport) {
            visualViewport.addEventListener('resize', function () { var b = nearBottom(); fitViewport(); if (b) scrollBottom(); });
            visualViewport.addEventListener('scroll', fitViewport);
        }
        window.addEventListener('resize', fitViewport);

        document.querySelectorAll('#tabs button').forEach(function (b) { b.onclick = function () { switchTab(b.dataset.tab); }; });

        var inp = $('#input');
        inp.addEventListener('input', function () { autosize(inp, 140); canSend(); });
        inp.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && FINE && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); sendText(); }
        });
        inp.addEventListener('focus', function () { if (!FINE) document.body.classList.add('typing'); setTimeout(scrollBottom, 250); });
        inp.addEventListener('blur', function () { document.body.classList.remove('typing'); });
        $('#composer').addEventListener('submit', function (e) { e.preventDefault(); sendText(); if (!FINE) inp.focus(); });
        $('#btnSend').addEventListener('pointerdown', function (e) { e.preventDefault(); });   // 누를 때 키보드 안 내려가게
        $('#btnPhoto').onclick = function () { $('#photoInput').click(); };
        $('#photoInput').onchange = function () { var f = [].slice.call(this.files || []); this.value = ''; if (f.length) sendPhotos(f); };

        $('#btnReload').onclick = loadAll;
        $('#btnSearch').onclick = openSearch;
        $('#btnFavs').onclick = openFavs;
        $('#hdAv').onclick = function () { var b = $('#hdAv').style.backgroundImage.match(/url\("(.+)"\)/); if (b) viewer(b[1]); };

        onLongPress($('#msgs'), '.hit', msgMenu);
        onLongPress($('#letters'), '.letter-item', function (n) { letterMenu(n.dataset.day); });

        var sc = $('#chatScroll');
        sc.addEventListener('scroll', function () {
            if (sc.scrollTop < 60 && allRows().length > S.shown) {
                var h = sc.scrollHeight;
                S.shown += 200;
                renderChat(false);
                sc.scrollTop = sc.scrollHeight - h + sc.scrollTop;
            }
        }, { passive: true });

        $('#btnSave').onclick = saveSettings;
        $('#btnRevert').onclick = function () { S.form = clone(S.base); renderSettings(); };

        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible' && S.loaded && !S.running && !$('#main').hidden) reloadChat();
        });
    }

    wire();
    if (!Core.token() || !Core.keyText()) showSetup();
    else startMain('chat');
})();
