/* 住在青埔的100種專業｜活動發想佈告欄（+1 附和、匿名留言） */
(function () {
  var API = 'https://cingpustudio-board.janeruanlu.workers.dev';
  var section = document.getElementById('board');
  if (!section) return;

  var CATS = { p01: '提案 01｜孩子的未來職涯探索', p02: '提案 02｜大人的第二曲線', 'new': '提出新點子' };
  var VOTER_KEY = 'cingpu_board_voter';
  var VOTED_KEY = 'cingpu_board_voted_';
  var LAST_POST_KEY = 'cingpu_board_last_post';
  var COOLDOWN_MS = 15000;

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  function voterId() {
    var v = lsGet(VOTER_KEY);
    if (v && /^[A-Za-z0-9_-]{16,64}$/.test(v)) return v;
    var a = new Uint8Array(16);
    (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach(function (_, i) { a[i] = Math.floor(Math.random() * 256); });
    v = Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    lsSet(VOTER_KEY, v);
    return v;
  }

  function api(path, body) {
    var opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method: 'GET', cache: 'no-store' };
    return fetch(API + path, opt).then(function (r) {
      return r.json().catch(function () { return { ok: false }; }).then(function (d) { d._status = r.status; return d; });
    });
  }

  var statusEl = document.getElementById('board-status');
  function setStatus(msg) { statusEl.textContent = msg || ''; statusEl.hidden = !msg; }

  function renderVotes(votes) {
    if (!votes) return;
    ['p01', 'p02'].forEach(function (p) {
      var el = section.querySelector('[data-count="' + p + '"]');
      if (el && typeof votes[p] === 'number') el.textContent = String(votes[p]);
    });
  }
  function renderVoteButtons() {
    section.querySelectorAll('.vote-btn').forEach(function (b) {
      var on = lsGet(VOTED_KEY + b.dataset.proposal) === '1';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.querySelector('.vote-label').textContent = on ? '✓ 已附和' : '+1 附和';
      b.title = on ? '再按一次可取消附和' : '';
    });
  }

  var busy = {};
  section.querySelectorAll('.vote-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var p = btn.dataset.proposal;
      if (busy[p]) return;
      busy[p] = true; btn.disabled = true;
      var turnOn = lsGet(VOTED_KEY + p) !== '1';
      api('/upvote', { proposal: p, voter: voterId(), on: turnOn }).then(function (d) {
        if (!d.ok) throw new Error('fail');
        if (turnOn) lsSet(VOTED_KEY + p, '1'); else lsDel(VOTED_KEY + p);
        renderVotes(d.votes); renderVoteButtons(); setStatus('');
      }).catch(function () {
        setStatus('目前無法連線到佈告欄，請稍後再試一次。');
      }).then(function () { busy[p] = false; btn.disabled = false; });
    });
  });

  // ---- 留言 ----
  var list = document.getElementById('board-comments');
  var empty = document.getElementById('board-empty');
  var listCount = document.getElementById('board-list-count');

  function twTime(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    try {
      var parts = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
      var o = {}; parts.forEach(function (x) { o[x.type] = x.value; });
      var hh = o.hour === '24' ? '00' : o.hour;
      return o.year + '/' + o.month + '/' + o.day + ' ' + hh + ':' + o.minute;
    } catch (e) {
      var t = new Date(d.getTime() + 8 * 3600e3);
      var pad = function (n) { return ('0' + n).slice(-2); };
      return t.getUTCFullYear() + '/' + pad(t.getUTCMonth() + 1) + '/' + pad(t.getUTCDate()) + ' ' + pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes());
    }
  }

  function renderComments(comments, newId) {
    if (!Array.isArray(comments)) return;
    list.textContent = '';
    comments.forEach(function (c) {
      var li = document.createElement('li');
      if (newId && c.id === newId) li.className = 'is-new';
      var meta = document.createElement('div'); meta.className = 'c-meta';
      var badge = document.createElement('span'); badge.className = 'c-badge'; badge.dataset.cat = c.category; badge.textContent = CATS[c.category] || '留言';
      var nick = document.createElement('span'); nick.className = 'c-nick'; nick.textContent = c.nickname || '匿名鄰居';
      var time = document.createElement('time'); time.className = 'c-time'; time.dateTime = c.createdAt || ''; time.textContent = twTime(c.createdAt);
      var text = document.createElement('p'); text.className = 'c-text'; text.textContent = c.text || '';
      meta.appendChild(badge); meta.appendChild(nick); meta.appendChild(time);
      li.appendChild(meta); li.appendChild(text);
      list.appendChild(li);
    });
    empty.hidden = comments.length > 0;
    list.hidden = comments.length === 0;
    listCount.textContent = comments.length ? comments.length + ' 則' : '';
  }

  function load() {
    api('/board').then(function (d) {
      if (!d.ok) throw new Error('fail');
      renderVotes(d.votes); renderComments(d.comments); setStatus('');
    }).catch(function () {
      setStatus('目前無法載入附和數與留言，請稍後重新整理。');
    });
  }

  var form = document.getElementById('board-form');
  var textEl = document.getElementById('board-text');
  var nickEl = document.getElementById('board-nick');
  var chars = document.getElementById('board-chars');
  var msg = document.getElementById('board-msg');
  var submit = document.getElementById('board-submit');

  function setMsg(t, err) { msg.textContent = t || ''; msg.classList.toggle('is-error', !!err); }
  function updateChars() { chars.textContent = String(Array.from(textEl.value).length); }
  textEl.addEventListener('input', updateChars);
  updateChars();
  renderVoteButtons();

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var text = textEl.value.trim();
    var nick = nickEl.value.trim();
    var catEl = form.querySelector('input[name="category"]:checked');
    var category = catEl ? catEl.value : 'p01';
    if (!text) { setMsg('請先寫下想說的話。', true); textEl.focus(); return; }
    if (Array.from(text).length > 300) { setMsg('留言最多 300 字。', true); return; }
    if (Array.from(nick).length > 20) { setMsg('暱稱最多 20 字。', true); return; }
    var last = parseInt(lsGet(LAST_POST_KEY) || '0', 10);
    var wait = COOLDOWN_MS - (Date.now() - last);
    if (last && wait > 0) { setMsg('剛剛已送出留言，請 ' + Math.ceil(wait / 1000) + ' 秒後再留言。', true); return; }

    submit.disabled = true; setMsg('送出中…');
    api('/comment', { category: category, nickname: nick, text: text, website: document.getElementById('board-website').value }).then(function (d) {
      if (!d.ok) {
        if (d.error === 'cooldown' || d.error === 'rate_limited') setMsg('留言太頻繁了，請稍候再試。', true);
        else setMsg('留言沒有送出，請檢查內容後再試一次。', true);
        return;
      }
      lsSet(LAST_POST_KEY, String(Date.now()));
      if (d.comments) renderComments(d.comments, d.comment && d.comment.id);
      renderVotes(d.votes);
      textEl.value = ''; nickEl.value = ''; updateChars();
      setMsg('謝謝你的留言，已經貼上佈告欄了。');
    }).catch(function () {
      setMsg('目前無法連線到佈告欄，留言尚未送出，請稍後再試。', true);
    }).then(function () { submit.disabled = false; });
  });

  load();
})();
