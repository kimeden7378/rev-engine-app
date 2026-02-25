/* ═══════════════════════════════════════════════════════
   engine.js  —  Web Audio API 기반 엔진 사운드 시스템
   각 기통별 고유한 오실레이터 조합으로 실제감 구현
═══════════════════════════════════════════════════════ */

class EngineSound {
  constructor() {
    this.ctx         = null;   // AudioContext
    this.running     = false;
    this.rpm         = 800;    // 현재 RPM
    this.targetRpm   = 800;
    this.idleRpm     = 800;
    this.maxRpm      = 8000;

    // 노드
    this.masterGain  = null;
    this.exhaustGain = null;
    this.turboGain   = null;

    // 오실레이터 목록
    this.oscillators = [];

    // 파라미터
    this.volume    = 0.8;
    this.exhaustAmt= 0.6;
    this.turboAmt  = 0.3;
    this.backfireAmt = 0.2;

    // 커스텀 사운드
    this.customBuffer = null;
    this.customSource = null;
    this.customLoop   = null;

    // 엔진 타입
    this.engineType = '4cyl';

    // 엔진 특성 프리셋
    this.presets = {
      '4cyl':    { base: 80,  harmonics: [1,2,4,8],      distortion: 0.4, character: 'buzzy'   },
      '6cyl':    { base: 70,  harmonics: [1,2,3,6],      distortion: 0.35,character: 'smooth'  },
      'v6':      { base: 65,  harmonics: [1,1.5,3,6],    distortion: 0.38,character: 'rumble'  },
      'v8':      { base: 55,  harmonics: [1,2,4,8,16],   distortion: 0.5, character: 'growl'   },
      'v10':     { base: 45,  harmonics: [1,2,5,10,20],  distortion: 0.55,character: 'scream'  },
      'v12':     { base: 40,  harmonics: [1,2,3,6,12,24],distortion: 0.45,character: 'silky'   },
      'electric':{ base: 200, harmonics: [1,3,7,15],     distortion: 0.1, character: 'whine'   },
    };

    // 백파이어 타이머
    this._backfireCooldown = 0;
  }

  // ── AudioContext 초기화 ──────────────────────────────────
  async init() {
    if (this.ctx) return;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();

    // 마스터 체인: oscillators → distortion → masterGain → analyser → destination
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(0, this.ctx.currentTime);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    // 배기음 필터 (저주파 강조)
    this.exhaustFilter = this.ctx.createBiquadFilter();
    this.exhaustFilter.type = 'lowshelf';
    this.exhaustFilter.frequency.value = 200;
    this.exhaustFilter.gain.value = 10;
    this.exhaustFilter.connect(this.masterGain);

    // 터보 사운드 (고주파 whine)
    this.turboOsc = this.ctx.createOscillator();
    this.turboOsc.type = 'sawtooth';
    this.turboOsc.frequency.value = 2000;
    this.turboGain = this.ctx.createGain();
    this.turboGain.gain.value = 0;
    this.turboOsc.connect(this.turboGain);
    this.turboGain.connect(this.masterGain);
    this.turboOsc.start();

    // 웨이브쉐이퍼 (디스토션)
    this.distortion = this.ctx.createWaveShaper();
    this.distortion.connect(this.exhaustFilter);

    await this._buildOscillators();
  }

  // ── 오실레이터 빌드 ──────────────────────────────────────
  async _buildOscillators() {
    // 기존 오실레이터 정리
    this.oscillators.forEach(o => { try { o.osc.stop(); } catch(e){} });
    this.oscillators = [];

    const preset = this.presets[this.engineType] || this.presets['4cyl'];
    const baseFreq = (this.rpm / 60) * (preset.base / 100);

    // 디스토션 커브 업데이트
    this.distortion.curve = this._makeDistortionCurve(preset.distortion * 400);

    // 각 배음(harmonics)마다 오실레이터 생성
    for (let i = 0; i < preset.harmonics.length; i++) {
      const h = preset.harmonics[i];
      const gainNode = this.ctx.createGain();
      const volume = 1 / (i + 1) * 0.7;
      gainNode.gain.value = volume;
      gainNode.connect(this.distortion);

      const osc = this.ctx.createOscillator();
      osc.type = i === 0 ? 'sawtooth' : (i % 2 === 0 ? 'square' : 'triangle');
      osc.frequency.value = baseFreq * h;
      osc.connect(gainNode);

      if (this.running) osc.start();

      this.oscillators.push({ osc, gainNode, harmonic: h, baseGain: volume });
    }

    // 저음 서브-베이스 (엔진 쿵쿵감)
    const subGain = this.ctx.createGain();
    subGain.gain.value = 0.5;
    subGain.connect(this.distortion);
    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.value = baseFreq * 0.5;
    subOsc.connect(subGain);
    if (this.running) subOsc.start();
    this.oscillators.push({ osc: subOsc, gainNode: subGain, harmonic: 0.5, baseGain: 0.5 });
  }

  // ── 디스토션 커브 ────────────────────────────────────────
  _makeDistortionCurve(amount) {
    const n = 256, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((Math.PI + amount) * x) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  // ── 엔진 시동 ────────────────────────────────────────────
  async start() {
    await this.init();
    if (this.running) return;
    this.running = true;

    // 커스텀 사운드 사용
    if (this.engineType === 'custom' && this.customBuffer) {
      this._startCustomSound();
      return;
    }

    // 오실레이터 시작
    this.oscillators.forEach(o => {
      try { o.osc.start(); } catch(e){}
    });

    // 페이드인
    this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.masterGain.gain.setValueAtTime(0, this.ctx.currentTime);
    this.masterGain.gain.linearRampToValueAtTime(this.volume * 0.6, this.ctx.currentTime + 0.8);

    this._startUpdateLoop();
  }

  // ── 엔진 정지 ────────────────────────────────────────────
  stop() {
    if (!this.running) return;
    this.running = false;

    // 페이드아웃
    if (this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, this.ctx.currentTime);
      this.masterGain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 1.2);
    }

    // 커스텀 사운드 정지
    if (this.customSource) {
      try { this.customSource.stop(this.ctx.currentTime + 1.2); } catch(e){}
      this.customSource = null;
    }
  }

  // ── RPM → 주파수 업데이트 루프 ───────────────────────────
  _startUpdateLoop() {
    const tick = () => {
      if (!this.running) return;
      this._updateSound();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  _updateSound() {
    if (!this.ctx || !this.running) return;
    const now = this.ctx.currentTime;
    const preset = this.presets[this.engineType] || this.presets['4cyl'];

    // RPM에 따른 기본 주파수
    const baseFreq = (this.rpm / 60) * (preset.base / 100);
    const rpmRatio = this.rpm / this.maxRpm;

    // 오실레이터 주파수 업데이트
    this.oscillators.forEach(o => {
      const targetFreq = baseFreq * o.harmonic;
      o.osc.frequency.setTargetAtTime(targetFreq, now, 0.05);

      // 고RPM일수록 배음 강조
      const gainBoost = 1 + rpmRatio * 0.5;
      o.gainNode.gain.setTargetAtTime(o.baseGain * gainBoost, now, 0.05);
    });

    // 마스터 볼륨 (RPM에 따라 자연스럽게)
    const targetVol = this.volume * (0.5 + rpmRatio * 0.5);
    this.masterGain.gain.setTargetAtTime(targetVol, now, 0.08);

    // 배기음 필터 (RPM 높을수록 저음 강조)
    this.exhaustFilter.gain.setTargetAtTime(
      this.exhaustAmt * 20 * rpmRatio, now, 0.1
    );

    // 터보 whine (중고 RPM에서 등장)
    const turboTarget = rpmRatio > 0.4 ? this.turboAmt * (rpmRatio - 0.4) / 0.6 * 0.15 : 0;
    const turboFreq = 1500 + rpmRatio * 3000;
    this.turboOsc.frequency.setTargetAtTime(turboFreq, now, 0.15);
    this.turboGain.gain.setTargetAtTime(turboTarget, now, 0.15);

    // 백파이어 (감속 시 랜덤)
    this._checkBackfire(rpmRatio);

    // 커스텀 사운드 속도 조절
    if (this.customSource && this.engineType === 'custom') {
      const rate = 0.5 + rpmRatio * 1.5;
      this.customSource.playbackRate.setTargetAtTime(rate, now, 0.1);
    }
  }

  // ── 백파이어 효과 ────────────────────────────────────────
  _checkBackfire(rpmRatio) {
    if (this._backfireCooldown > 0) { this._backfireCooldown--; return; }
    if (rpmRatio < 0.3 && this.rpm < this.targetRpm - 200 && Math.random() < this.backfireAmt * 0.02) {
      this._triggerBackfire();
    }
  }

  _triggerBackfire() {
    if (!this.ctx || !this.running) return;
    const now = this.ctx.currentTime;
    const bfGain = this.ctx.createGain();
    bfGain.gain.setValueAtTime(0.3 * this.backfireAmt, now);
    bfGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    bfGain.connect(this.masterGain);

    const bfOsc = this.ctx.createOscillator();
    bfOsc.type = 'sawtooth';
    bfOsc.frequency.setValueAtTime(120 + Math.random() * 80, now);
    bfOsc.frequency.exponentialRampToValueAtTime(60, now + 0.18);
    bfOsc.connect(bfGain);
    bfOsc.start(now);
    bfOsc.stop(now + 0.2);
    this._backfireCooldown = 90;
  }

  // ── REV UP (순간 고RPM) ──────────────────────────────────
  revUp() {
    const prevTarget = this.targetRpm;
    this.setTargetRpm(Math.min(this.maxRpm, this.rpm + 3000));
    setTimeout(() => this.setTargetRpm(prevTarget), 600);
  }

  // ── 커스텀 사운드 ────────────────────────────────────────
  async loadCustomBuffer(arrayBuffer) {
    await this.init();
    this.customBuffer = await this.ctx.decodeAudioData(arrayBuffer);
  }

  _startCustomSound() {
    if (!this.customBuffer || !this.ctx) return;
    if (this.customSource) { try { this.customSource.stop(); } catch(e){} }

    this.customSource = this.ctx.createBufferSource();
    this.customSource.buffer = this.customBuffer;
    this.customSource.loop = true;
    this.customSource.playbackRate.value = 0.5;
    this.customSource.connect(this.masterGain);
    this.customSource.start();

    this.masterGain.gain.setValueAtTime(0, this.ctx.currentTime);
    this.masterGain.gain.linearRampToValueAtTime(this.volume * 0.7, this.ctx.currentTime + 0.6);
    this._startUpdateLoop();
  }

  // ── 엔진 타입 변경 ───────────────────────────────────────
  async changeEngine(type) {
    this.engineType = type;
    if (!this.running) return;
    if (type === 'custom') {
      // 기존 오실레이터 정지
      this.oscillators.forEach(o => { try { o.osc.stop(); } catch(e){} });
      this.oscillators = [];
      if (this.customBuffer) this._startCustomSound();
      return;
    }
    // 커스텀 소스 정지
    if (this.customSource) {
      try { this.customSource.stop(); } catch(e){}
      this.customSource = null;
    }
    await this._buildOscillators();
    this.oscillators.forEach(o => { try { o.osc.start(); } catch(e){} });
  }

  // ── RPM 설정 ─────────────────────────────────────────────
  setTargetRpm(rpm) {
    this.targetRpm = Math.max(this.idleRpm, Math.min(this.maxRpm, rpm));
  }

  // ── RPM 스무딩 (매 프레임 호출) ─────────────────────────
  smoothRpm(delta = 1/60) {
    const diff = this.targetRpm - this.rpm;
    const accelRate = diff > 0 ? 3500 : 2000;
    this.rpm += diff * accelRate * delta / 1000;
    this.rpm = Math.max(0, Math.min(this.maxRpm, this.rpm));
  }

  // ── 속도 → RPM 변환 (기어 시뮬레이션) ───────────────────
  speedToRpm(kmh) {
    if (kmh < 1) return this.idleRpm;
    const gears = [
      { max: 20,  ratio: 3.5 },
      { max: 45,  ratio: 2.2 },
      { max: 80,  ratio: 1.5 },
      { max: 120, ratio: 1.1 },
      { max: 160, ratio: 0.85 },
      { max: 300, ratio: 0.7 },
    ];
    let gear = gears.find(g => kmh <= g.max) || gears[gears.length - 1];
    const rpmCalc = kmh * gear.ratio * 100;
    return Math.max(this.idleRpm, Math.min(this.maxRpm, rpmCalc));
  }

  getGear(kmh) {
    if (kmh < 1)  return 'N';
    if (kmh < 20) return '1';
    if (kmh < 45) return '2';
    if (kmh < 80) return '3';
    if (kmh < 120)return '4';
    if (kmh < 160)return '5';
    return '6';
  }

  // ── 파라미터 업데이트 ────────────────────────────────────
  setVolume(v)      { this.volume      = v; }
  setExhaust(v)     { this.exhaustAmt  = v; }
  setTurbo(v)       { this.turboAmt    = v; }
  setBackfire(v)    { this.backfireAmt = v; }

  // ── 오디오 분석기 데이터 반환 ────────────────────────────
  getAnalyserData() {
    if (!this.analyser) return null;
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    return data;
  }
}

// 전역 인스턴스
const engineSound = new EngineSound();
