/* ════════════════════════════════════════════════════════
   app.js  —  메인 앱 로직 (UI 통합 + 렌더 루프)
════════════════════════════════════════════════════════ */

// ── 상태 ─────────────────────────────────────────────────
const APP = {
  speed:       0,       // 현재 속도 km/h
  manualSpeed: 0,       // 수동 테스트 속도
  useGPS:      false,   // GPS 사용 여부
  isAcceling:  false,
  isBraking:   false,
  engineOn:    false,
  lastTime:    0,
  recorder:    null,
  recChunks:   [],
  recTimerInterval: null,
  recSeconds:  0,
};

// ── DOM 참조 ──────────────────────────────────────────────
const $ = id => document.getElementById(id);

// 게이지 캔버스
const rpmCanvas  = $('rpmGauge');
const rpmCtx     = rpmCanvas.getContext('2d');
const vizCanvas  = $('vizCanvas');
const vizCtx     = vizCanvas.getContext('2d');

// ── 초기화 ────────────────────────────────────────────────
window.addEventListener('load', () => {
  bindEngineCards();
  bindSliders();
  bindGPSButtons();
  bindManualControls();
  bindUploadControls();
  bindRecordControls();
  startRenderLoop();
});

// ══════════════════════════════════════════════════════════
//  엔진 카드
// ══════════════════════════════════════════════════════════
function bindEngineCards() {
  document.querySelectorAll('.engine-card').forEach(card => {
    card.addEventListener('click', async () => {
      document.querySelectorAll('.engine-card').forEach(c => c.classList.remove('active'));
      card.classList.add('active');

      const type = card.dataset.engine;

      if (type === 'custom') {
        $('uploadSection').style.display = 'block';
        $('uploadSection').scrollIntoView({ behavior: 'smooth' });
        if (!engineSound.customBuffer) return; // 파일 없으면 교체 보류
      } else {
        $('uploadSection').style.display = 'none';
      }

      await engineSound.changeEngine(type);
      showToast(`${card.querySelector('.engine-name').textContent} 선택됨`);
    });
  });
}

// ══════════════════════════════════════════════════════════
//  슬라이더
// ══════════════════════════════════════════════════════════
function bindSliders() {
  const bind = (id, valId, cb) => {
    const el = $(id);
    const valEl = $(valId);
    el.addEventListener('input', () => {
      const v = parseInt(el.value) / 100;
      valEl.textContent = el.value + '%';
      cb(v);
    });
  };
  bind('volumeSlider',   'volumeVal',   v => engineSound.setVolume(v));
  bind('exhaustSlider',  'exhaustVal',  v => engineSound.setExhaust(v));
  bind('turboSlider',    'turboVal',    v => engineSound.setTurbo(v));
  bind('backfireSlider', 'backfireVal', v => engineSound.setBackfire(v));
}

// ══════════════════════════════════════════════════════════
//  GPS
// ══════════════════════════════════════════════════════════
function bindGPSButtons() {
  $('gpsToggleBtn').addEventListener('click', toggleGPS);
  $('gpsResetBtn').addEventListener('click', () => {
    gpsTracker.reset();
    $('gpsMaxSpeed').textContent = '0 km/h';
    showToast('최고 속도 초기화');
  });

  gpsTracker.onSpeedUpdate = (kmh) => {
    if (!APP.useGPS) return;
    APP.speed = kmh;
    updateSpeedUI(kmh);
    const rpm = engineSound.speedToRpm(kmh);
    engineSound.setTargetRpm(rpm);
    $('gpsSpeed').textContent = kmh.toFixed(1) + ' km/h';
    $('gpsMaxSpeed').textContent = gpsTracker.maxSpeed.toFixed(1) + ' km/h';
    $('gpsAccuracy').textContent  = gpsTracker.accuracy ? gpsTracker.accuracy + ' m' : '—';
    $('gpsCoords').textContent    = gpsTracker.getCoordsString();
  };

  gpsTracker.onStatusChange = (status) => {
    const dot  = $('gpsStatusDot');
    const text = $('gpsStatusText');
    const btn  = $('gpsToggleBtn');
    dot.className  = 'status-dot ' + status;
    if (status === 'active') {
      text.textContent = 'GPS 활성';
      btn.textContent  = '📡 GPS 중지';
      btn.classList.add('active');
    } else if (status === 'searching') {
      text.textContent = 'GPS 탐색 중...';
    } else if (status === 'error') {
      text.textContent = 'GPS 오류';
      btn.textContent  = '📡 GPS 시작';
      btn.classList.remove('active');
    } else {
      text.textContent = 'GPS 꺼짐';
      btn.textContent  = '📡 GPS 시작';
      btn.classList.remove('active');
    }
  };

  gpsTracker.onError = (msg) => showToast('⚠️ ' + msg);
}

function toggleGPS() {
  if (!APP.useGPS) {
    APP.useGPS = true;
    const ok = gpsTracker.start();
    if (ok && !APP.engineOn) autoStartEngine();
  } else {
    APP.useGPS = false;
    gpsTracker.stop();
    APP.speed = 0;
    updateSpeedUI(0);
  }
}

// ══════════════════════════════════════════════════════════
//  수동 컨트롤
// ══════════════════════════════════════════════════════════
function bindManualControls() {
  const accelBtn = $('accelBtn');
  const brakeBtn = $('brakeBtn');

  // 마우스
  accelBtn.addEventListener('mousedown', startAccel);
  accelBtn.addEventListener('mouseup',   stopAccel);
  accelBtn.addEventListener('mouseleave',stopAccel);
  brakeBtn.addEventListener('mousedown', startBrake);
  brakeBtn.addEventListener('mouseup',   stopBrake);
  brakeBtn.addEventListener('mouseleave',stopBrake);

  // 터치
  accelBtn.addEventListener('touchstart', e => { e.preventDefault(); startAccel(); }, { passive: false });
  accelBtn.addEventListener('touchend',   e => { e.preventDefault(); stopAccel();  }, { passive: false });
  brakeBtn.addEventListener('touchstart', e => { e.preventDefault(); startBrake(); }, { passive: false });
  brakeBtn.addEventListener('touchend',   e => { e.preventDefault(); stopBrake();  }, { passive: false });

  // 키보드
  document.addEventListener('keydown', e => {
    if (e.code === 'ArrowUp'   || e.code === 'KeyW') startAccel();
    if (e.code === 'ArrowDown' || e.code === 'KeyS') startBrake();
    if (e.code === 'Space') { e.preventDefault(); revUp(); }
  });
  document.addEventListener('keyup', e => {
    if (e.code === 'ArrowUp'   || e.code === 'KeyW') stopAccel();
    if (e.code === 'ArrowDown' || e.code === 'KeyS') stopBrake();
  });

  $('engineToggleBtn').addEventListener('click', toggleEngine);
  $('revBtn').addEventListener('click', () => { if (APP.engineOn) { engineSound.revUp(); showToast('🔥 REV UP!'); } });
}

function startAccel() {
  APP.isAcceling = true;
  $('accelBtn').classList.add('pressing');
  if (!APP.engineOn) autoStartEngine();
}
function stopAccel()  {
  APP.isAcceling = false;
  $('accelBtn').classList.remove('pressing');
}
function startBrake() {
  APP.isBraking = true;
  $('brakeBtn').classList.add('pressing');
}
function stopBrake()  {
  APP.isBraking = false;
  $('brakeBtn').classList.remove('pressing');
}

async function toggleEngine() {
  if (!APP.engineOn) {
    await autoStartEngine();
  } else {
    APP.engineOn = false;
    engineSound.stop();
    $('engineToggleBtn').textContent = '▶ 엔진 시동';
    $('engineToggleBtn').classList.remove('running');
    showToast('🔴 엔진 정지');
  }
}

async function autoStartEngine() {
  if (APP.engineOn) return;
  await engineSound.start();
  APP.engineOn = true;
  $('engineToggleBtn').textContent = '⏹ 엔진 정지';
  $('engineToggleBtn').classList.add('running');
  showToast('🟢 엔진 시동!');
}

function revUp() { engineSound.revUp(); }

// ══════════════════════════════════════════════════════════
//  파일 업로드
// ══════════════════════════════════════════════════════════
function bindUploadControls() {
  const input   = $('audioFileInput');
  const dropZone= $('dropZone');
  const tabUp   = $('tabUpload');
  const tabRec  = $('tabRecord');
  const panelUp = $('panelUpload');
  const panelRec= $('panelRecord');

  // 탭 전환
  tabUp.addEventListener('click', () => {
    tabUp.classList.add('active');   tabRec.classList.remove('active');
    panelUp.classList.remove('hidden'); panelRec.classList.add('hidden');
  });
  tabRec.addEventListener('click', () => {
    tabRec.classList.add('active');  tabUp.classList.remove('active');
    panelRec.classList.remove('hidden'); panelUp.classList.add('hidden');
  });

  // 파일 선택
  input.addEventListener('change', () => {
    if (input.files[0]) handleAudioFile(input.files[0]);
  });

  // 드래그앤드롭
  dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
  dropZone.addEventListener('dragleave',() => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', e => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    const f = e.dataTransfer.files[0];
    if (f) handleAudioFile(f);
  });
}

async function handleAudioFile(file) {
  if (!file.type.startsWith('audio/')) {
    showToast('⚠️ 오디오 파일만 지원합니다');
    return;
  }
  showToast('⏳ 파일 로딩 중...');
  const buf = await file.arrayBuffer();
  await engineSound.init();
  await engineSound.loadCustomBuffer(buf);

  const info = $('uploadedFileInfo');
  info.classList.remove('hidden');
  info.textContent = `✅ ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;

  // 커스텀 카드 활성화
  document.querySelectorAll('.engine-card').forEach(c => c.classList.remove('active'));
  $('customEngineCard').classList.add('active');
  await engineSound.changeEngine('custom');
  if (APP.engineOn) engineSound._startCustomSound();
  showToast('🎵 커스텀 사운드 로드 완료!');
}

// ══════════════════════════════════════════════════════════
//  녹음
// ══════════════════════════════════════════════════════════
function bindRecordControls() {
  $('recStartBtn').addEventListener('click', startRecording);
  $('recStopBtn').addEventListener('click',  stopRecording);
  $('recUseBtn').addEventListener('click',   useRecording);
}

async function startRecording() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    APP.recorder  = new MediaRecorder(stream);
    APP.recChunks = [];
    APP.recSeconds= 0;

    // 파형 시각화
    startRecVisualizer(stream);

    APP.recorder.ondataavailable = e => { if (e.data.size > 0) APP.recChunks.push(e.data); };
    APP.recorder.onstop = () => {
      const blob = new Blob(APP.recChunks, { type: 'audio/webm' });
      const url  = URL.createObjectURL(blob);
      const audio = $('recPlayback');
      audio.src  = url;
      audio.classList.remove('hidden');
      $('recUseBtn').classList.remove('hidden');
      $('recStatus').textContent = '녹음 완료! 재생하거나 사용하세요.';
      stream.getTracks().forEach(t => t.stop());
    };

    APP.recorder.start();
    $('recStartBtn').disabled = true;
    $('recStopBtn').disabled  = false;
    $('recUseBtn').classList.add('hidden');
    $('recPlayback').classList.add('hidden');

    APP.recTimerInterval = setInterval(() => {
      APP.recSeconds++;
      const m = String(Math.floor(APP.recSeconds / 60)).padStart(2, '0');
      const s = String(APP.recSeconds % 60).padStart(2, '0');
      $('recTimer').textContent = `${m}:${s}`;
    }, 1000);

    $('recStatus').textContent = '🔴 녹음 중...';
  } catch(e) {
    showToast('⚠️ 마이크 권한이 필요합니다');
  }
}

function stopRecording() {
  if (APP.recorder && APP.recorder.state !== 'inactive') {
    APP.recorder.stop();
    clearInterval(APP.recTimerInterval);
    $('recStartBtn').disabled = false;
    $('recStopBtn').disabled  = true;
  }
}

async function useRecording() {
  const audio = $('recPlayback');
  if (!audio.src) return;
  const res  = await fetch(audio.src);
  const buf  = await res.arrayBuffer();
  await engineSound.init();
  await engineSound.loadCustomBuffer(buf);

  document.querySelectorAll('.engine-card').forEach(c => c.classList.remove('active'));
  $('customEngineCard').classList.add('active');
  await engineSound.changeEngine('custom');
  showToast('🎙️ 녹음 사운드 적용 완료!');
}

// ── 녹음 파형 시각화 ─────────────────────────────────────
function startRecVisualizer(stream) {
  const recCtx  = $('recCanvas').getContext('2d');
  const recCvs  = $('recCanvas');
  const audioCtx= new AudioContext();
  const analyser= audioCtx.createAnalyser();
  analyser.fftSize = 128;
  audioCtx.createMediaStreamSource(stream).connect(analyser);
  const data = new Uint8Array(analyser.frequencyBinCount);

  const draw = () => {
    if (!APP.recorder || APP.recorder.state === 'inactive') return;
    requestAnimationFrame(draw);
    analyser.getByteFrequencyData(data);
    recCtx.fillStyle = '#111118';
    recCtx.fillRect(0, 0, recCvs.width, recCvs.height);
    const bw = recCvs.width / data.length;
    data.forEach((v, i) => {
      const h = (v / 255) * recCvs.height;
      const r = 255, g = Math.floor(v * 0.3), b = 0;
      recCtx.fillStyle = `rgb(${r},${g},${b})`;
      recCtx.fillRect(i * bw, recCvs.height - h, bw - 1, h);
    });
  };
  draw();
}

// ══════════════════════════════════════════════════════════
//  UI 업데이트
// ══════════════════════════════════════════════════════════
function updateSpeedUI(kmh) {
  const displayed = Math.round(kmh);
  $('speedValue').textContent    = displayed;
  $('manualSpeed').textContent   = displayed;
  $('speedBar').style.width      = Math.min(100, kmh / 2.5) + '%';

  const rpm  = engineSound.rpm;
  $('rpmValue').textContent  = Math.round(rpm).toLocaleString();
  $('gearValue').textContent = engineSound.getGear(kmh);
}

// ══════════════════════════════════════════════════════════
//  RPM 게이지 그리기
// ══════════════════════════════════════════════════════════
function drawRPMGauge(rpm) {
  const W = rpmCanvas.width, H = rpmCanvas.height;
  const cx = W / 2, cy = H / 2;
  const R  = W * 0.42;
  const startAngle = Math.PI * 0.75;
  const endAngle   = Math.PI * 2.25;
  const rpmRatio   = Math.min(1, rpm / engineSound.maxRpm);
  const currentAngle = startAngle + (endAngle - startAngle) * rpmRatio;

  rpmCtx.clearRect(0, 0, W, H);

  // 배경 아크
  rpmCtx.beginPath();
  rpmCtx.arc(cx, cy, R, startAngle, endAngle);
  rpmCtx.strokeStyle = '#1a1a2a';
  rpmCtx.lineWidth   = 16;
  rpmCtx.lineCap     = 'round';
  rpmCtx.stroke();

  // 색상 그라디언트 아크
  const grad = rpmCtx.createConicalGradient
    ? rpmCtx.createConicalGradient(cx, cy, startAngle)
    : null;

  // 폴리필: 여러 색상 구간으로 나누기
  const zones = [
    { ratio: 0.6,  color: '#00a8ff' },
    { ratio: 0.8,  color: '#ffd700' },
    { ratio: 1.0,  color: '#ff3c00' },
  ];
  let prevAngle = startAngle;
  zones.forEach(z => {
    const zAngle = startAngle + (endAngle - startAngle) * z.ratio;
    const drawEnd = Math.min(currentAngle, zAngle);
    if (drawEnd <= prevAngle) return;
    rpmCtx.beginPath();
    rpmCtx.arc(cx, cy, R, prevAngle, drawEnd);
    rpmCtx.strokeStyle = z.color;
    rpmCtx.lineWidth   = 14;
    rpmCtx.lineCap     = 'round';
    rpmCtx.stroke();
    prevAngle = zAngle;
  });

  // 글로우 효과
  if (rpmRatio > 0.8) {
    rpmCtx.shadowColor = '#ff3c00';
    rpmCtx.shadowBlur  = 20;
    rpmCtx.beginPath();
    rpmCtx.arc(cx, cy, R, startAngle + (endAngle - startAngle) * 0.8, currentAngle);
    rpmCtx.strokeStyle = '#ff3c00';
    rpmCtx.lineWidth   = 14;
    rpmCtx.stroke();
    rpmCtx.shadowBlur  = 0;
  }

  // 눈금
  const totalTicks = 10;
  for (let i = 0; i <= totalTicks; i++) {
    const angle  = startAngle + (endAngle - startAngle) * (i / totalTicks);
    const isMain = i % 2 === 0;
    const r1 = R - (isMain ? 20 : 14);
    const r2 = R - 8;
    rpmCtx.beginPath();
    rpmCtx.moveTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    rpmCtx.lineTo(cx + Math.cos(angle) * r2, cy + Math.sin(angle) * r2);
    rpmCtx.strokeStyle = i / totalTicks <= rpmRatio ? '#ffffff' : '#333';
    rpmCtx.lineWidth   = isMain ? 2.5 : 1.5;
    rpmCtx.stroke();

    if (isMain) {
      const rLabel = R - 32;
      const val    = Math.round(engineSound.maxRpm * i / totalTicks / 1000);
      rpmCtx.fillStyle   = '#555';
      rpmCtx.font        = '10px Orbitron, sans-serif';
      rpmCtx.textAlign   = 'center';
      rpmCtx.textBaseline= 'middle';
      rpmCtx.fillText(val, cx + Math.cos(angle) * rLabel, cy + Math.sin(angle) * rLabel);
    }
  }

  // 바늘
  const needleAngle = currentAngle;
  rpmCtx.save();
  rpmCtx.translate(cx, cy);
  rpmCtx.rotate(needleAngle);
  rpmCtx.beginPath();
  rpmCtx.moveTo(0, 0);
  rpmCtx.lineTo(R - 22, 0);
  rpmCtx.strokeStyle = '#ffffff';
  rpmCtx.lineWidth   = 3;
  rpmCtx.lineCap     = 'round';
  rpmCtx.shadowColor = '#ffffff';
  rpmCtx.shadowBlur  = 8;
  rpmCtx.stroke();
  rpmCtx.restore();

  // 중심 원
  rpmCtx.beginPath();
  rpmCtx.arc(cx, cy, 10, 0, Math.PI * 2);
  rpmCtx.fillStyle = '#ff3c00';
  rpmCtx.fill();
}

// ══════════════════════════════════════════════════════════
//  오디오 시각화
// ══════════════════════════════════════════════════════════
function drawVisualizer() {
  const W = vizCanvas.width, H = vizCanvas.height;
  vizCtx.fillStyle = '#111118';
  vizCtx.fillRect(0, 0, W, H);

  const data = engineSound.getAnalyserData();
  if (!data) return;

  const barW = W / data.length * 2.5;
  for (let i = 0; i < data.length; i++) {
    const v = data[i] / 255;
    const h = v * H * 0.9;
    const r = Math.floor(255 * v);
    const g = Math.floor(100 * (1 - v));
    const b = Math.floor(200 * (1 - v));
    vizCtx.fillStyle = `rgb(${r},${g},${b})`;
    vizCtx.fillRect(i * barW * 1.1, H - h, barW, h);
  }
}

// ══════════════════════════════════════════════════════════
//  메인 렌더 루프
// ══════════════════════════════════════════════════════════
function startRenderLoop() {
  const ACCEL_RATE =  35;   // km/h per second
  const BRAKE_RATE =  50;
  const COAST_RATE =  12;
  let lastTime = performance.now();

  const loop = (now) => {
    requestAnimationFrame(loop);
    const dt = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;

    // 수동 가속/감속 (GPS 사용 중이 아닐 때)
    if (!APP.useGPS) {
      if (APP.isAcceling) {
        APP.manualSpeed = Math.min(280, APP.manualSpeed + ACCEL_RATE * dt);
      } else if (APP.isBraking) {
        APP.manualSpeed = Math.max(0, APP.manualSpeed - BRAKE_RATE * dt);
      } else {
        APP.manualSpeed = Math.max(0, APP.manualSpeed - COAST_RATE * dt);
      }
      APP.speed = APP.manualSpeed;

      if (APP.engineOn) {
        const rpm = engineSound.speedToRpm(APP.speed);
        engineSound.setTargetRpm(APP.speed > 1 ? rpm : engineSound.idleRpm + (APP.isAcceling ? 500 : 0));
      }
      updateSpeedUI(APP.speed);
    }

    // RPM 스무딩
    engineSound.smoothRpm(dt);

    // 렌더
    drawRPMGauge(engineSound.rpm);
    drawVisualizer();
  };
  requestAnimationFrame(loop);
}

// ══════════════════════════════════════════════════════════
//  토스트 알림
// ══════════════════════════════════════════════════════════
let toastTimer = null;
function showToast(msg) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  clearTimeout(toastTimer);

  const toast = document.createElement('div');
  toast.className   = 'toast';
  toast.textContent = msg;
  document.body.appendChild(toast);
  toastTimer = setTimeout(() => toast.remove(), 2800);
}
