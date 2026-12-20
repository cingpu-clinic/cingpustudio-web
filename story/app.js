/*
 * 青埔小小故事製造機｜住在青埔的100種專業
 * 純前端靜態網頁：家長觸控簽名、小朋友畫圖、1 分鐘錄音＋即時逐字稿、ZIP 資料包、本機 IndexedDB 暫存、選配 Google Drive 同步。
 * 所有個資（簽名、錄音、逐字稿）只保存在使用者的裝置上，不會寫入任何公開網站或程式庫。
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------
  // 常數
  // ------------------------------------------------------------------
  var CONSENT_VERSION = 'v1.0';
  var MAX_SECONDS = 60;
  var DB_NAME = 'cingpu-story-maker';
  var DB_STORE = 'stories';
  var SETTINGS_KEY = 'cingpu-story-maker:settings';
  var DRAW_COLORS = [
    { name: '黑色', value: '#2B2B2B' },
    { name: '紅色', value: '#E63946' },
    { name: '橘色', value: '#FF8C1A' },
    { name: '黃色', value: '#FFD23F' },
    { name: '綠色', value: '#3CB44B' },
    { name: '藍色', value: '#2E86DE' },
    { name: '紫色', value: '#9B59B6' },
    { name: '粉紅色', value: '#FF6FB5' }
  ];

  var $ = function (id) { return document.getElementById(id); };

  // ------------------------------------------------------------------
  // 狀態
  // ------------------------------------------------------------------
  var state = {
    step: 1,
    maxReached: 1,
    signatureDrawn: false,
    sketchDrawn: false,
    sketchSkipped: false,
    audioBlob: null,
    audioMime: '',
    audioExt: '',
    audioUrl: null,
    recording: false,
    savedId: null,
    zipName: ''
  };

  // ------------------------------------------------------------------
  // 小工具
  // ------------------------------------------------------------------
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function stampForFile(d) {
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '_' + pad2(d.getHours()) + pad2(d.getMinutes());
  }
  function formatDateTime(iso) {
    var d = new Date(iso);
    return d.getFullYear() + '/' + pad2(d.getMonth() + 1) + '/' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function safeFileName(s) {
    return String(s || '').trim().replace(/[\\\/:*?"<>|\s]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || '未命名';
  }
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2600);
  }
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
  }
  function canvasToPngBlob(canvas) {
    return new Promise(function (resolve) {
      if (canvas.toBlob) canvas.toBlob(function (b) { resolve(b); }, 'image/png');
      else {
        var data = canvas.toDataURL('image/png');
        var bin = atob(data.split(',')[1]);
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        resolve(new Blob([arr], { type: 'image/png' }));
      }
    });
  }
  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }
  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ------------------------------------------------------------------
  // 高解析度畫布（Pointer Events：手指、觸控筆、滑鼠）
  // ------------------------------------------------------------------
  function HiDpiCanvas(canvas, onResize) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onResize = onResize;
    this.ready = false;
    this.resize();
    this.ready = true;
  }
  HiDpiCanvas.prototype.resize = function () {
    var rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    var dpr = Math.max(1, window.devicePixelRatio || 1);
    var w = Math.round(rect.width * dpr);
    var h = Math.round(rect.height * dpr);
    if (this.canvas.width === w && this.canvas.height === h) return false;
    this.canvas.width = w;
    this.canvas.height = h;
    this.dpr = dpr;
    this.cssWidth = rect.width;
    this.cssHeight = rect.height;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
    if (this.onResize && this.ready) this.onResize();
    return true;
  };
  HiDpiCanvas.prototype.point = function (e) {
    var rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  // ==================================================================
  // 步驟 1：家長簽名
  // ==================================================================
  var sigCanvas = $('signature-canvas');
  var sig = new HiDpiCanvas(sigCanvas, function () { clearSignature(true); });
  var sigDrawing = false;
  var sigLast = null;

  function clearSignature(silent) {
    sig.ctx.save();
    sig.ctx.setTransform(1, 0, 0, 1, 0, 0);
    sig.ctx.fillStyle = '#FFFFFF';
    sig.ctx.fillRect(0, 0, sigCanvas.width, sigCanvas.height);
    sig.ctx.restore();
    state.signatureDrawn = false;
    $('signature-placeholder').hidden = false;
    if (!silent) $('signature-wrap').classList.remove('is-invalid');
  }
  clearSignature(true);

  function sigStyle() {
    sig.ctx.strokeStyle = '#1D2B53';
    sig.ctx.fillStyle = '#1D2B53';
    sig.ctx.lineWidth = 3.2;
  }
  sigCanvas.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { sigCanvas.setPointerCapture(e.pointerId); } catch (err) {}
    sigDrawing = true;
    sigLast = sig.point(e);
    sigStyle();
    // 點一下也留下墨點
    sig.ctx.beginPath();
    sig.ctx.arc(sigLast.x, sigLast.y, 1.6, 0, Math.PI * 2);
    sig.ctx.fill();
    state.signatureDrawn = true;
    $('signature-placeholder').hidden = true;
    $('signature-wrap').classList.remove('is-invalid');
    $('step1-error').hidden = true;
  });
  sigCanvas.addEventListener('pointermove', function (e) {
    if (!sigDrawing) return;
    e.preventDefault();
    var events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    if (!events.length) events = [e];
    sigStyle();
    for (var i = 0; i < events.length; i++) {
      var p = sig.point(events[i]);
      sig.ctx.beginPath();
      sig.ctx.moveTo(sigLast.x, sigLast.y);
      sig.ctx.lineTo(p.x, p.y);
      sig.ctx.stroke();
      sigLast = p;
    }
  });
  function sigEnd(e) {
    if (!sigDrawing) return;
    sigDrawing = false;
    try { sigCanvas.releasePointerCapture(e.pointerId); } catch (err) {}
  }
  sigCanvas.addEventListener('pointerup', sigEnd);
  sigCanvas.addEventListener('pointercancel', sigEnd);
  sigCanvas.addEventListener('pointerleave', sigEnd);
  $('btn-clear-signature').addEventListener('click', function () { clearSignature(false); });
  ['nickname', 'parent-name'].forEach(function (id) {
    $(id).addEventListener('input', function () { if (this.value.trim()) { this.classList.remove('is-invalid'); $('step1-error').hidden = true; } });
  });
  $('consent-check').addEventListener('change', function () { if (this.checked) { $('consent-box').classList.remove('is-invalid'); $('step1-error').hidden = true; } });

  function exportSignaturePng() {
    // 輸出白底 PNG
    var out = document.createElement('canvas');
    out.width = sigCanvas.width;
    out.height = sigCanvas.height;
    var c = out.getContext('2d');
    c.fillStyle = '#FFFFFF';
    c.fillRect(0, 0, out.width, out.height);
    c.drawImage(sigCanvas, 0, 0);
    return canvasToPngBlob(out);
  }

  // 題目靈感按鈕
  $('title-chips').addEventListener('click', function (e) {
    var btn = e.target.closest('.chip');
    if (!btn) return;
    $('story-title').value = btn.getAttribute('data-title');
    Array.prototype.forEach.call(document.querySelectorAll('#title-chips .chip'), function (c) { c.classList.toggle('is-active', c === btn); });
  });

  function validateStep1() {
    var errors = [];
    var nick = $('nickname');
    var parent = $('parent-name');
    [nick, parent].forEach(function (el) { el.classList.remove('is-invalid'); });
    $('consent-box').classList.remove('is-invalid');
    $('signature-wrap').classList.remove('is-invalid');

    if (!nick.value.trim()) { errors.push('請填寫小朋友暱稱'); nick.classList.add('is-invalid'); }
    if (!parent.value.trim()) { errors.push('請填寫家長稱呼'); parent.classList.add('is-invalid'); }
    if (!$('consent-check').checked) { errors.push('請勾選「我已閱讀並同意上述授權條款」'); $('consent-box').classList.add('is-invalid'); }
    if (!state.signatureDrawn) { errors.push('請家長在簽名區簽名'); $('signature-wrap').classList.add('is-invalid'); }

    var box = $('step1-error');
    if (errors.length) {
      box.textContent = '還差一點點：' + errors.join('、');
      box.hidden = false;
      var first = document.querySelector('#step-1 .is-invalid');
      if (first && first.scrollIntoView) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return false;
    }
    box.hidden = true;
    return true;
  }

  $('btn-step1-next').addEventListener('click', function () {
    if (validateStep1()) goToStep(2);
  });

  // ==================================================================
  // 步驟 2：畫故事主角
  // ==================================================================
  var drawCanvas = $('draw-canvas');
  var strokes = [];
  var currentStroke = null;
  var drawTool = { color: DRAW_COLORS[0].value, size: 10, eraser: false };

  function redrawSketch() {
    var ctx = draw.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, drawCanvas.width, drawCanvas.height);
    ctx.restore();
    strokes.forEach(function (s) {
      ctx.save();
      ctx.globalCompositeOperation = s.eraser ? 'destination-out' : 'source-over';
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.size;
      if (s.points.length === 1) {
        ctx.beginPath();
        ctx.arc(s.points[0].x, s.points[0].y, s.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(s.points[0].x, s.points[0].y);
        for (var i = 1; i < s.points.length; i++) ctx.lineTo(s.points[i].x, s.points[i].y);
        ctx.stroke();
      }
      ctx.restore();
    });
    state.sketchDrawn = strokes.some(function (s) { return !s.eraser; });
  }
  var draw = new HiDpiCanvas(drawCanvas, function () { redrawSketch(); });

  // 色票
  var swatchBox = $('swatches');
  DRAW_COLORS.forEach(function (c, idx) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch' + (idx === 0 ? ' is-active' : '');
    b.style.background = c.value;
    b.setAttribute('aria-label', c.name);
    b.title = c.name;
    b.dataset.color = c.value;
    swatchBox.appendChild(b);
  });
  function setEraser(on) {
    drawTool.eraser = on;
    $('btn-eraser').classList.toggle('is-active', on);
    $('btn-eraser').setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  swatchBox.addEventListener('click', function (e) {
    var b = e.target.closest('.swatch');
    if (!b) return;
    drawTool.color = b.dataset.color;
    Array.prototype.forEach.call(swatchBox.children, function (s) { s.classList.toggle('is-active', s === b); });
    setEraser(false);
  });
  $('brush-sizes').addEventListener('click', function (e) {
    var b = e.target.closest('.size-btn');
    if (!b) return;
    drawTool.size = Number(b.dataset.size);
    Array.prototype.forEach.call($('brush-sizes').children, function (s) { s.classList.toggle('is-active', s === b); });
  });
  $('btn-eraser').addEventListener('click', function () { setEraser(!drawTool.eraser); });
  $('btn-undo').addEventListener('click', function () { strokes.pop(); redrawSketch(); });
  $('btn-clear-draw').addEventListener('click', function () {
    if (strokes.length && !confirm('要清除整張圖嗎？')) return;
    strokes = [];
    redrawSketch();
  });

  drawCanvas.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { drawCanvas.setPointerCapture(e.pointerId); } catch (err) {}
    var size = drawTool.eraser ? Math.max(drawTool.size * 2.5, 24) : drawTool.size;
    currentStroke = { color: drawTool.color, size: size, eraser: drawTool.eraser, points: [draw.point(e)] };
    strokes.push(currentStroke);
    redrawSketch();
  });
  drawCanvas.addEventListener('pointermove', function (e) {
    if (!currentStroke) return;
    e.preventDefault();
    var events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    if (!events.length) events = [e];
    for (var i = 0; i < events.length; i++) currentStroke.points.push(draw.point(events[i]));
    redrawSketch();
  });
  function drawEnd(e) {
    if (!currentStroke) return;
    currentStroke = null;
    try { drawCanvas.releasePointerCapture(e.pointerId); } catch (err) {}
  }
  drawCanvas.addEventListener('pointerup', drawEnd);
  drawCanvas.addEventListener('pointercancel', drawEnd);

  function exportSketchPng() {
    if (!state.sketchDrawn) return Promise.resolve(null);
    var out = document.createElement('canvas');
    out.width = drawCanvas.width;
    out.height = drawCanvas.height;
    var c = out.getContext('2d');
    c.fillStyle = '#FFFFFF';
    c.fillRect(0, 0, out.width, out.height);
    c.drawImage(drawCanvas, 0, 0);
    return canvasToPngBlob(out);
  }

  $('btn-step2-next').addEventListener('click', function () { state.sketchSkipped = false; goToStep(3); });
  $('btn-skip-draw').addEventListener('click', function () { state.sketchSkipped = true; goToStep(3); });

  // ==================================================================
  // 步驟 3：錄音＋即時逐字稿
  // ==================================================================
  var mediaRecorder = null;
  var mediaStream = null;
  var audioChunks = [];
  var recordStart = 0;
  var timerHandle = null;
  var audioCtx = null;
  var analyser = null;
  var vizRAF = null;
  var stopReason = '';

  var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  var recognition = null;
  var sttWanted = false;
  var sttFinalBase = '';   // 本次錄音開始前，文字框中既有的內容
  var sttFinals = '';      // 本次錄音累積的最終辨識結果
  var sttUserEdited = false;

  if (!SpeechRec) $('stt-notice').hidden = false;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof window.MediaRecorder === 'undefined') {
    $('record-error').textContent = '這個瀏覽器不支援網頁錄音，請改用 Chrome 或 Edge（需透過 https 網址開啟）。';
    $('record-error').hidden = false;
    $('btn-record').disabled = true;
  }

  function pickMimeType() {
    var candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    for (var i = 0; i < candidates.length; i++) {
      try { if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i]; } catch (e) {}
    }
    return '';
  }
  function extForMime(mime) {
    mime = (mime || '').toLowerCase();
    if (mime.indexOf('webm') >= 0) return 'webm';
    if (mime.indexOf('mp4') >= 0 || mime.indexOf('m4a') >= 0 || mime.indexOf('aac') >= 0) return 'm4a';
    if (mime.indexOf('ogg') >= 0) return 'ogg';
    if (mime.indexOf('wav') >= 0) return 'wav';
    if (mime.indexOf('mpeg') >= 0) return 'mp3';
    return 'webm';
  }

  // ---- 視覺化 ----
  var viz = $('visualizer');
  function drawVisualizerIdle() {
    var ctx = viz.getContext('2d');
    var dpr = Math.max(1, window.devicePixelRatio || 1);
    var rect = viz.getBoundingClientRect();
    viz.width = Math.round(rect.width * dpr); viz.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    var bars = 32, gap = 6, w = (rect.width - gap * (bars + 1)) / bars;
    ctx.fillStyle = '#F0DDC2';
    for (var i = 0; i < bars; i++) {
      var h = 8;
      roundRect(ctx, gap + i * (w + gap), rect.height / 2 - h / 2, w, h, 4);
    }
  }
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fill();
  }
  function startVisualizer(stream) {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      var src = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.75;
      src.connect(analyser);
      var data = new Uint8Array(analyser.frequencyBinCount);
      var ctx = viz.getContext('2d');
      var colors = ['#FF6B6B', '#FF9F43', '#FFD166', '#3CB44B', '#2BB3A3', '#5DADE2', '#9B59B6'];
      var loop = function () {
        if (!analyser) return;
        analyser.getByteFrequencyData(data);
        var dpr = Math.max(1, window.devicePixelRatio || 1);
        var rect = viz.getBoundingClientRect();
        if (viz.width !== Math.round(rect.width * dpr)) { viz.width = Math.round(rect.width * dpr); viz.height = Math.round(rect.height * dpr); }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, rect.width, rect.height);
        var bars = 32, gap = 6, w = (rect.width - gap * (bars + 1)) / bars;
        for (var i = 0; i < bars; i++) {
          var v = data[Math.floor(i * data.length / bars)] / 255;
          var h = Math.max(8, v * (rect.height - 14));
          ctx.fillStyle = colors[i % colors.length];
          roundRect(ctx, gap + i * (w + gap), rect.height / 2 - h / 2, w, h, 4);
        }
        vizRAF = requestAnimationFrame(loop);
      };
      loop();
    } catch (e) { /* 視覺化失敗不影響錄音 */ }
  }
  function stopVisualizer() {
    if (vizRAF) cancelAnimationFrame(vizRAF);
    vizRAF = null;
    analyser = null;
    if (audioCtx) { try { audioCtx.close(); } catch (e) {} audioCtx = null; }
    drawVisualizerIdle();
  }

  // ---- 語音辨識 ----
  function setupRecognition() {
    if (!SpeechRec) return;
    recognition = new SpeechRec();
    recognition.lang = 'zh-TW';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onstart = function () { $('stt-state').textContent = '🎧 即時轉字中…'; };
    recognition.onresult = function (e) {
      var interim = '';
      var finals = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        var t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finals += t;
        else interim += t;
      }
      if (finals) sttFinals += finals;
      if (sttUserEdited) {
        // 使用者在錄音中手動修改過，保留修改，只把新完成的句子接在後面
        if (finals) {
          var ta = $('transcript');
          ta.value = (ta.value ? ta.value.replace(/\s+$/, '') : '') + finals;
        }
        return;
      }
      $('transcript').value = sttFinalBase + sttFinals + interim;
    };
    recognition.onerror = function (e) {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        sttWanted = false;
        $('stt-state').textContent = '即時轉字未授權，可手動輸入';
      } else if (e.error === 'network') {
        $('stt-state').textContent = '即時轉字需要網路連線';
      } else if (e.error !== 'no-speech') {
        // audio-capture、language-not-supported、aborted 等：即時轉字與錄音搶麥克風或瀏覽器不支援
        $('stt-state').textContent = '即時轉字遇到瀏覽器或麥克風衝突，暫時無法即時顯示文字；原始錄音仍會安全保存，之後會在後台轉成逐字稿';
      }
    };
    recognition.onend = function () {
      // Chrome 有時會在 60 秒內自行結束辨識，錄音仍在進行就自動重新啟動
      if (sttWanted && state.recording) {
        setTimeout(function () {
          if (sttWanted && state.recording) { try { recognition.start(); } catch (err) {} }
        }, 250);
      } else {
        $('stt-state').textContent = '';
      }
    };
  }
  function startRecognition() {
    if (!SpeechRec) return;
    if (!recognition) setupRecognition();
    sttWanted = true;
    sttUserEdited = false;
    var existing = $('transcript').value;
    sttFinalBase = existing ? existing.replace(/\s+$/, '') + '\n' : '';
    sttFinals = '';
    try { recognition.start(); } catch (e) {}
  }
  function stopRecognition() {
    sttWanted = false;
    if (recognition) { try { recognition.stop(); } catch (e) {} }
  }
  $('transcript').addEventListener('input', function () {
    if (state.recording) sttUserEdited = true;
  });

  // ---- 計時 ----
  function updateTimer() {
    var elapsed = (Date.now() - recordStart) / 1000;
    var remain = Math.max(0, MAX_SECONDS - elapsed);
    $('timer').textContent = Math.ceil(remain);
    $('timer').classList.toggle('is-low', remain <= 10);
    $('progress-bar').style.width = Math.min(100, (elapsed / MAX_SECONDS) * 100) + '%';
    if (elapsed >= MAX_SECONDS) {
      stopReason = 'auto';
      stopRecording();
    }
  }

  function setRecordUI(recording) {
    var btn = $('btn-record');
    btn.classList.toggle('is-recording', recording);
    btn.setAttribute('aria-pressed', recording ? 'true' : 'false');
    $('record-btn-label').textContent = recording ? '停止錄音' : '開始錄音';
    btn.querySelector('.record-icon').textContent = recording ? '■' : '●';
  }

  function startRecording() {
    $('record-error').hidden = true;
    $('step3-error').hidden = true;
    if (state.audioBlob && !confirm('重新錄音會取代目前的錄音，確定要重新錄嗎？')) return;
    $('btn-record').disabled = true;
    $('record-status').textContent = '正在開啟麥克風…';

    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then(function (stream) {
      mediaStream = stream;
      var mime = pickMimeType();
      try {
        mediaRecorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      } catch (e) {
        mediaRecorder = new MediaRecorder(stream);
      }
      audioChunks = [];
      mediaRecorder.ondataavailable = function (e) { if (e.data && e.data.size > 0) audioChunks.push(e.data); };
      mediaRecorder.onstop = onRecorderStop;
      mediaRecorder.onerror = function () {
        $('record-error').textContent = '錄音發生錯誤，請再試一次。';
        $('record-error').hidden = false;
      };
      mediaRecorder.start(250);

      state.recording = true;
      stopReason = '';
      recordStart = Date.now();
      $('btn-record').disabled = false;
      setRecordUI(true);
      $('record-status').textContent = '錄音中… 說完可以按「停止錄音」';
      $('playback').hidden = true;
      $('timer').textContent = MAX_SECONDS;
      $('progress-bar').style.width = '0%';
      timerHandle = setInterval(updateTimer, 200);
      startVisualizer(stream);
      startRecognition();
    }).catch(function (err) {
      $('btn-record').disabled = false;
      $('record-status').textContent = '尚未錄音';
      var msg = '無法使用麥克風。';
      if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) msg = '麥克風權限被拒絕。請點網址列旁的鎖頭／權限圖示，允許使用麥克風後再試一次。';
      else if (err && err.name === 'NotFoundError') msg = '找不到麥克風，請確認裝置有可用的麥克風。';
      $('record-error').textContent = msg;
      $('record-error').hidden = false;
    });
  }

  function stopRecording() {
    if (!state.recording) return;
    state.recording = false;
    clearInterval(timerHandle);
    timerHandle = null;
    stopRecognition();
    setRecordUI(false);
    $('record-status').textContent = '正在處理錄音…';
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      try { mediaRecorder.stop(); } catch (e) { onRecorderStop(); }
    } else {
      onRecorderStop();
    }
  }

  function onRecorderStop() {
    stopVisualizer();
    if (mediaStream) { mediaStream.getTracks().forEach(function (t) { t.stop(); }); mediaStream = null; }
    var type = (mediaRecorder && mediaRecorder.mimeType) || (audioChunks[0] && audioChunks[0].type) || 'audio/webm';
    var blob = new Blob(audioChunks, { type: type });
    if (!blob.size) {
      $('record-status').textContent = '沒有錄到聲音，請再試一次。';
      return;
    }
    if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
    state.audioBlob = blob;
    state.audioMime = type;
    state.audioExt = extForMime(type);
    state.audioUrl = URL.createObjectURL(blob);
    $('audio-preview').src = state.audioUrl;
    $('playback').hidden = false;
    state.savedId = null; // 錄音變了，視為尚未存檔
    var used = Math.min(MAX_SECONDS, Math.round((Date.now() - recordStart) / 1000));
    if (stopReason === 'auto') {
      $('timer').textContent = 0;
      $('progress-bar').style.width = '100%';
      $('record-status').textContent = '時間到！60 秒錄音已完成，可以播放聽聽看。';
    } else {
      $('record-status').textContent = '錄音完成（約 ' + used + ' 秒），可以播放聽聽看，或重新錄音。';
    }
    $('record-btn-label').textContent = '重新錄音';
  }

  $('btn-record').addEventListener('click', function () {
    if (state.recording) { stopReason = 'manual'; stopRecording(); }
    else startRecording();
  });
  $('btn-rerecord').addEventListener('click', function () { startRecording(); });

  $('btn-step3-next').addEventListener('click', function () {
    if (state.recording) { stopReason = 'manual'; stopRecording(); }
    if (!state.audioBlob) {
      $('step3-error').textContent = '請先完成錄音，再前往下一步。';
      $('step3-error').hidden = false;
      return;
    }
    $('step3-error').hidden = true;
    goToStep(4);
  });

  // ==================================================================
  // 步驟切換
  // ==================================================================
  function goToStep(n) {
    if (state.recording) { stopReason = 'manual'; stopRecording(); }
    state.step = n;
    state.maxReached = Math.max(state.maxReached, n);
    for (var i = 1; i <= 4; i++) $('step-' + i).hidden = (i !== n);
    Array.prototype.forEach.call(document.querySelectorAll('.stepper-item'), function (li) {
      var s = Number(li.dataset.step);
      li.classList.toggle('is-active', s === n);
      li.classList.toggle('is-done', s < n || (s !== n && s <= state.maxReached));
      if (s === n) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    if (n === 2) { draw.resize(); redrawSketch(); }
    if (n === 3) {
      drawVisualizerIdle();
      var nick = $('nickname').value.trim();
      $('record-kid-name').textContent = nick || '小朋友';
    }
    if (n === 4) renderSummary();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.querySelectorAll('[data-back]').forEach(function (b) {
    b.addEventListener('click', function () { goToStep(Number(b.dataset.back)); });
  });
  $('stepper').addEventListener('click', function (e) {
    var li = e.target.closest('.stepper-item');
    if (!li) return;
    var s = Number(li.dataset.step);
    if (s === state.step || s > state.maxReached) return;
    if (s > 1 && !validateStep1()) { goToStep(1); return; }
    if (s === 4 && !state.audioBlob) { goToStep(3); return; }
    goToStep(s);
  });

  // 視窗尺寸改變時重新調整畫布
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      // 簽名在尺寸改變時保留內容：先複製再重畫
      resizePreserving(sig, sigCanvas);
      draw.resize();
      if (state.step === 3 && !state.recording) drawVisualizerIdle();
    }, 150);
  });
  function resizePreserving(h, canvas) {
    var rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    var dpr = Math.max(1, window.devicePixelRatio || 1);
    if (canvas.width === Math.round(rect.width * dpr) && canvas.height === Math.round(rect.height * dpr)) return;
    var snap = document.createElement('canvas');
    snap.width = canvas.width; snap.height = canvas.height;
    snap.getContext('2d').drawImage(canvas, 0, 0);
    var had = state.signatureDrawn;
    h.resize();
    h.ctx.save();
    h.ctx.setTransform(1, 0, 0, 1, 0, 0);
    h.ctx.drawImage(snap, 0, 0, snap.width, snap.height, 0, 0, canvas.width, canvas.height);
    h.ctx.restore();
    state.signatureDrawn = had;
    $('signature-placeholder').hidden = had;
  }

  // ==================================================================
  // 步驟 4：完成與存檔
  // ==================================================================
  function consentText() {
    var el = $('consent-text').cloneNode(true);
    return el.innerText.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).join('\n');
  }

  function collectMeta(now) {
    return {
      timestamp: now.toISOString(),
      localTime: formatDateTime(now.toISOString()),
      nickname: $('nickname').value.trim(),
      ageGroup: $('age-group').value,
      storyTitle: $('story-title').value.trim(),
      parentName: $('parent-name').value.trim(),
      contact: $('contact').value.trim(),
      consentAgreed: $('consent-check').checked,
      consentVersion: CONSENT_VERSION,
      consentText: consentText(),
      transcript: $('transcript').value.trim(),
      audioMimeType: state.audioMime,
      audioFile: state.audioBlob ? 'story_audio.' + state.audioExt : '',
      hasSketch: !!state.sketchDrawn,
      channel: '住在青埔的100種專業 YouTube @CingpuStory',
      playlist: '青埔小小故事製造機'
    };
  }

  function buildTranscriptTxt(meta) {
    var lines = [
      '青埔小小故事製造機｜住在青埔的100種專業',
      '----------------------------------------',
      '收錄時間：' + meta.localTime,
      '小朋友暱稱：' + meta.nickname,
      '年齡區間：' + (meta.ageGroup || '（未填）'),
      '故事題目：' + (meta.storyTitle || '（未填）'),
      '----------------------------------------',
      '',
      meta.transcript || '（沒有逐字稿內容）',
      ''
    ];
    return '\uFEFF' + lines.join('\r\n'); // UTF-8 BOM，Windows 記事本可正常顯示中文
  }

  function buildRecordFiles(record) {
    var files = [{ name: 'consent_signature.png', data: record.signature }];
    if (record.sketch) files.push({ name: 'character_sketch.png', data: record.sketch });
    if (record.audio) files.push({ name: 'story_audio.' + record.audioExt, data: record.audio });
    files.push({ name: 'transcript.txt', data: record.transcriptTxt });
    files.push({ name: 'metadata.json', data: JSON.stringify(record.meta, null, 2) });
    return files;
  }

  function renderSummary() {
    var meta = collectMeta(new Date());
    var box = $('summary');
    box.innerHTML = '';

    var info = document.createElement('div');
    info.className = 'summary-block';
    info.innerHTML = '<h3>📋 收錄資料</h3><dl>' +
      '<dt>暱稱</dt><dd>' + escapeHtml(meta.nickname) + '</dd>' +
      '<dt>年齡區間</dt><dd>' + escapeHtml(meta.ageGroup || '（未填）') + '</dd>' +
      '<dt>故事題目</dt><dd>' + escapeHtml(meta.storyTitle || '（未填）') + '</dd>' +
      '<dt>家長稱呼</dt><dd>' + escapeHtml(meta.parentName) + '</dd>' +
      '<dt>聯絡方式</dt><dd>' + escapeHtml(meta.contact || '（未填）') + '</dd>' +
      '<dt>家長同意</dt><dd>' + (meta.consentAgreed ? '已同意（' + escapeHtml(meta.consentVersion) + '）' : '未同意') + '</dd>' +
      '</dl>';

    var media = document.createElement('div');
    media.className = 'summary-block';
    media.innerHTML = '<h3>🖼️ 簽名與草圖</h3><div class="thumbs"></div>';
    var thumbs = media.querySelector('.thumbs');
    exportSignaturePng().then(function (b) {
      return blobToDataURL(b);
    }).then(function (url) {
      thumbs.insertAdjacentHTML('beforeend', '<figure><img alt="家長簽名" src="' + url + '"><figcaption>家長簽名</figcaption></figure>');
    });
    exportSketchPng().then(function (b) {
      if (!b) {
        thumbs.insertAdjacentHTML('beforeend', '<figure><figcaption>主角草圖：未繪製（已跳過）</figcaption></figure>');
        return;
      }
      return blobToDataURL(b).then(function (url) {
        thumbs.insertAdjacentHTML('beforeend', '<figure><img alt="主角草圖" src="' + url + '"><figcaption>主角草圖</figcaption></figure>');
      });
    });

    var audio = document.createElement('div');
    audio.className = 'summary-block';
    audio.innerHTML = '<h3>🎧 錄音</h3>';
    if (state.audioUrl) {
      var a = document.createElement('audio');
      a.controls = true; a.src = state.audioUrl;
      audio.appendChild(a);
      var p = document.createElement('p');
      p.className = 'hint';
      p.textContent = '格式：' + state.audioMime + '（story_audio.' + state.audioExt + '）';
      audio.appendChild(p);
    }

    var tr = document.createElement('div');
    tr.className = 'summary-block';
    tr.innerHTML = '<h3>📝 逐字稿</h3><div class="transcript-preview">' + escapeHtml(meta.transcript || '（沒有逐字稿內容，可回上一步補上）') + '</div>';

    box.appendChild(info);
    box.appendChild(media);
    box.appendChild(audio);
    box.appendChild(tr);

    renderIndividualButtons();
  }

  var currentRecord = null;

  function makeCurrentRecord() {
    var now = new Date();
    return Promise.all([exportSignaturePng(), exportSketchPng()]).then(function (r) {
      var meta = collectMeta(now);
      var rec = {
        id: state.savedId || ('s_' + now.getTime() + '_' + Math.random().toString(36).slice(2, 8)),
        createdAt: now.toISOString(),
        zipName: stampForFile(now) + '_' + safeFileName(meta.nickname) + '.zip',
        meta: meta,
        signature: r[0],
        sketch: r[1],
        audio: state.audioBlob,
        audioExt: state.audioExt,
        transcriptTxt: buildTranscriptTxt(meta)
      };
      currentRecord = rec;
      return rec;
    });
  }

  function renderIndividualButtons() {
    var list = $('individual-list');
    list.innerHTML = '';
    var items = [
      { label: '✍️ 家長簽名 PNG', get: function (rec) { return { blob: rec.signature, name: 'consent_signature.png' }; } },
      { label: '🎨 主角草圖 PNG', get: function (rec) { return rec.sketch ? { blob: rec.sketch, name: 'character_sketch.png' } : null; } },
      { label: '🎙️ 原始錄音檔', get: function (rec) { return rec.audio ? { blob: rec.audio, name: 'story_audio.' + rec.audioExt } : null; } },
      { label: '📝 逐字稿 TXT', get: function (rec) { return { blob: new Blob([rec.transcriptTxt], { type: 'text/plain;charset=utf-8' }), name: 'transcript.txt' }; } },
      { label: '🗂️ 資料檔 metadata.json', get: function (rec) { return { blob: new Blob([JSON.stringify(rec.meta, null, 2)], { type: 'application/json' }), name: 'metadata.json' }; } }
    ];
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-outline';
      b.textContent = it.label;
      b.addEventListener('click', function () {
        makeCurrentRecord().then(function (rec) {
          var f = it.get(rec);
          if (!f) { toast('這個項目沒有內容'); return; }
          var prefix = rec.zipName.replace(/\.zip$/, '') + '_';
          downloadBlob(f.blob, prefix + f.name);
        });
      });
      list.appendChild(b);
    });
  }

  function showResult(id, html, kind) {
    var el = $(id);
    el.innerHTML = html;
    el.className = 'result' + (kind ? ' is-' + kind : '');
    el.hidden = false;
  }

  $('btn-save').addEventListener('click', function () {
    var btn = this;
    if (!validateStep1()) { goToStep(1); return; }
    if (!state.audioBlob) { goToStep(3); return; }
    btn.disabled = true;
    btn.textContent = '正在打包…';

    makeCurrentRecord().then(function (rec) {
      return SimpleZip.createZipBlob(buildRecordFiles(rec)).then(function (zipBlob) {
        rec.zip = zipBlob;
        downloadBlob(zipBlob, rec.zipName);
        return dbPut(rec).then(function () {
          state.savedId = rec.id;
          showResult('save-result', '✅ 已下載 <strong>' + escapeHtml(rec.zipName) + '</strong>，並存入本機收錄清單。' +
            '<br>如果瀏覽器沒有自動下載，請使用下方「個別檔案下載」，或到「📚 本機收錄清單」重新下載。', '');
          refreshLibraryCount();
          uploadToCloud(rec);
        }).catch(function (err) {
          showResult('save-result', '✅ 已下載 <strong>' + escapeHtml(rec.zipName) + '</strong>。<br>⚠️ 但無法寫入本機收錄清單：' + escapeHtml(err && err.message || err), 'warn');
          uploadToCloud(rec);
        });
      });
    }).catch(function (err) {
      showResult('save-result', '❌ 打包失敗：' + escapeHtml(err && err.message || err), 'error');
    }).then(function () {
      btn.disabled = false;
      btn.textContent = '💾 儲存並下載資料包';
    });
  });

  // ---- Google Drive 同步（選配）----
  // 內建雲端同步網址：使用者沒有在「⚙ 雲端設定」自行修改或清除時，任何裝置打開都會自動同步到 Google 雲端硬碟
  var DEFAULT_GAS_URL = 'https://script.google.com/macros/s/AKfycbxpE-iy-je3yIPlOleYazr_SGibUhnJJ-OsdX_YPAZjeLPeu26-8DDP5HxSY3iR5LRt/exec';
  function getSettings() {
    var s;
    try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; } catch (e) { s = {}; }
    if (!Object.prototype.hasOwnProperty.call(s, 'gasUrl')) s.gasUrl = DEFAULT_GAS_URL;
    return s;
  }
  function setSettings(s) {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (e) {}
  }

  function uploadToCloud(rec) {
    var url = (getSettings().gasUrl || '').trim();
    if (!url) { $('upload-result').hidden = true; return; }
    showResult('upload-result', '☁️ 正在同步到 Google 雲端硬碟…', '');
    var files = buildRecordFiles(rec);
    Promise.all(files.map(function (f) {
      var blob = f.data instanceof Blob ? f.data : new Blob([f.data], { type: f.name.slice(-5) === '.json' ? 'application/json' : 'text/plain;charset=utf-8' });
      return blobToBase64(blob).then(function (b64) {
        return { name: f.name, mimeType: blob.type || 'application/octet-stream', base64: b64 };
      });
    })).then(function (encoded) {
      var payload = { app: 'cingpu-story-maker', zipName: rec.zipName, metadata: rec.meta, files: encoded };
      // 使用 text/plain 避免 CORS 預檢。只送出一次（避免重複上傳）；
      // Apps Script 會重新導向，瀏覽器通常無法讀取回應，因此以雲端硬碟實際收到為準。
      return fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      }).then(function () {
        showResult('upload-result', '☁️ 已送出雲端同步請求。瀏覽器無法讀取回應，請到你的 Google 雲端硬碟確認是否已收到資料夾。', 'warn');
      }).catch(function (err) {
        showResult('upload-result', '⚠️ 雲端同步失敗：' + escapeHtml(err && err.message || err) + '。ZIP 已保存在本機。', 'warn');
      });
    });
  }

  // ---- 收錄下一位 ----
  $('btn-next-kid').addEventListener('click', function () {
    if (!state.savedId && (state.audioBlob || state.signatureDrawn)) {
      if (!confirm('這位小朋友的資料還沒有按「儲存並下載資料包」。確定要直接收錄下一位嗎？')) return;
    }
    resetAll();
  });

  function resetAll() {
    $('info-form').reset();
    $('consent-check').checked = false;
    Array.prototype.forEach.call(document.querySelectorAll('#title-chips .chip'), function (c) { c.classList.remove('is-active'); });
    clearSignature(true);
    strokes = [];
    redrawSketch();
    setEraser(false);
    drawTool.color = DRAW_COLORS[0].value;
    drawTool.size = 10;
    Array.prototype.forEach.call(swatchBox.children, function (s, i) { s.classList.toggle('is-active', i === 0); });
    Array.prototype.forEach.call($('brush-sizes').children, function (s) { s.classList.toggle('is-active', s.dataset.size === '10'); });

    if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
    state.audioBlob = null; state.audioUrl = null; state.audioMime = ''; state.audioExt = '';
    state.sketchSkipped = false; state.savedId = null; state.maxReached = 1;
    currentRecord = null;
    $('audio-preview').removeAttribute('src');
    $('playback').hidden = true;
    $('transcript').value = '';
    $('timer').textContent = MAX_SECONDS;
    $('timer').classList.remove('is-low');
    $('progress-bar').style.width = '0%';
    $('record-status').textContent = '尚未錄音';
    $('record-btn-label').textContent = '開始錄音';
    $('record-error').hidden = true;
    $('step1-error').hidden = true;
    $('save-result').hidden = true;
    $('upload-result').hidden = true;
    $('individual-downloads').open = false;
    goToStep(1);
    toast('已準備好收錄下一位小朋友 🌟');
  }

  // ==================================================================
  // IndexedDB 本機收錄清單
  // ==================================================================
  var dbPromise = null;
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('此瀏覽器不支援 IndexedDB')); return; }
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return dbPromise;
  }
  function tx(mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(DB_STORE, mode);
        var store = t.objectStore(DB_STORE);
        var req = fn(store);
        t.oncomplete = function () { resolve(req ? req.result : undefined); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }
  function dbPut(rec) { return tx('readwrite', function (s) { return s.put(rec); }); }
  function dbAll() { return tx('readonly', function (s) { return s.getAll(); }); }
  function dbGet(id) { return tx('readonly', function (s) { return s.get(id); }); }
  function dbDelete(id) { return tx('readwrite', function (s) { return s.delete(id); }); }
  function dbClear() { return tx('readwrite', function (s) { return s.clear(); }); }

  function refreshLibraryCount() {
    dbAll().then(function (all) { $('library-count').textContent = (all || []).length; }).catch(function () {});
  }

  function renderLibrary() {
    var list = $('library-list');
    list.innerHTML = '<p class="empty">讀取中…</p>';
    dbAll().then(function (all) {
      all = (all || []).sort(function (a, b) { return b.createdAt.localeCompare(a.createdAt); });
      $('library-count').textContent = all.length;
      if (!all.length) { list.innerHTML = '<p class="empty">目前還沒有收錄的故事。</p>'; return; }
      list.innerHTML = '';
      all.forEach(function (rec) {
        var item = document.createElement('div');
        item.className = 'library-item';
        var m = rec.meta || {};
        item.innerHTML = '<div><strong>' + escapeHtml(m.nickname || '未命名') + '</strong>' +
          (m.storyTitle ? '　' + escapeHtml(m.storyTitle) : '') +
          '<div class="meta">' + escapeHtml(formatDateTime(rec.createdAt)) + '　' + escapeHtml(m.ageGroup || '') +
          '　' + (rec.sketch ? '有草圖' : '無草圖') + '　' + escapeHtml(rec.zipName) + '</div></div>' +
          '<div class="row-actions">' +
          '<button type="button" class="btn btn-small btn-outline" data-act="zip">📦 下載 ZIP</button>' +
          '<button type="button" class="btn btn-small btn-danger-outline" data-act="del">刪除</button>' +
          '</div>';
        item.querySelector('[data-act=zip]').addEventListener('click', function () {
          var zip = rec.zip ? Promise.resolve(rec.zip) : SimpleZip.createZipBlob(buildRecordFiles(rec));
          zip.then(function (b) { downloadBlob(b, rec.zipName); });
        });
        item.querySelector('[data-act=del]').addEventListener('click', function () {
          if (!confirm('確定要從本機清單刪除「' + (m.nickname || '未命名') + '」的紀錄嗎？')) return;
          dbDelete(rec.id).then(renderLibrary);
        });
        list.appendChild(item);
      });
    }).catch(function (err) {
      list.innerHTML = '<p class="empty">無法讀取本機清單：' + escapeHtml(err && err.message || err) + '</p>';
    });
  }

  $('btn-download-all').addEventListener('click', function () {
    dbAll().then(function (all) {
      if (!all || !all.length) { toast('目前沒有資料'); return; }
      all.sort(function (a, b) { return a.createdAt.localeCompare(b.createdAt); });
      return Promise.all(all.map(function (rec) {
        var folder = rec.zipName.replace(/\.zip$/, '');
        return Promise.resolve(rec.zip || SimpleZip.createZipBlob(buildRecordFiles(rec))).then(function (b) {
          return { name: folder + '/' + rec.zipName, data: b };
        });
      })).then(function (files) {
        return SimpleZip.createZipBlob(files);
      }).then(function (big) {
        downloadBlob(big, stampForFile(new Date()) + '_全部收錄資料包.zip');
      });
    });
  });

  $('btn-clear-library').addEventListener('click', function () {
    if (!confirm('確定要清除這台裝置上所有收錄資料嗎？此動作無法復原，請先確認已下載 ZIP。')) return;
    dbClear().then(function () { renderLibrary(); toast('已清除本機資料'); });
  });

  // ==================================================================
  // 彈出視窗
  // ==================================================================
  function openModal(id) { $(id).hidden = false; }
  function closeModal(id) { $(id).hidden = true; }
  $('btn-open-library').addEventListener('click', function () { renderLibrary(); openModal('library-modal'); });
  $('btn-open-settings').addEventListener('click', function () {
    $('gas-url').value = getSettings().gasUrl || '';
    $('settings-status').textContent = '';
    openModal('settings-modal');
  });
  document.querySelectorAll('[data-close]').forEach(function (b) {
    b.addEventListener('click', function () { closeModal(b.dataset.close); });
  });
  document.querySelectorAll('.modal-backdrop').forEach(function (bd) {
    bd.addEventListener('click', function (e) { if (e.target === bd) bd.hidden = true; });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') document.querySelectorAll('.modal-backdrop').forEach(function (bd) { bd.hidden = true; });
  });

  $('btn-save-settings').addEventListener('click', function () {
    var url = $('gas-url').value.trim();
    if (url && !/^https:\/\/script\.google\.com\//.test(url)) {
      $('settings-status').textContent = '請貼上 https://script.google.com/ 開頭的網址';
      return;
    }
    setSettings({ gasUrl: url });
    $('settings-status').textContent = url ? '已儲存，之後存檔會同步到雲端' : '已儲存（未使用雲端同步）';
  });
  $('btn-clear-settings').addEventListener('click', function () {
    setSettings({ gasUrl: '' });
    $('gas-url').value = '';
    $('settings-status').textContent = '已清除雲端設定';
  });
  $('btn-copy-gas').addEventListener('click', function () {
    var code = $('gas-code').textContent;
    var done = function () { toast('已複製範例程式碼'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(done, function () { fallbackCopy(code); done(); });
    } else { fallbackCopy(code); done(); }
  });
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
  }

  // 避免錄音中誤關頁面
  window.addEventListener('beforeunload', function (e) {
    if (state.recording || (state.audioBlob && !state.savedId)) { e.preventDefault(); e.returnValue = ''; }
  });

  // 初始
  refreshLibraryCount();
  goToStep(1);
})();
