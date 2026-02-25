/* ════════════════════════════════════════════
   gps.js  —  GPS 속도 측정 모듈
   Geolocation API + 필터링/스무딩
════════════════════════════════════════════ */

class GPSTracker {
  constructor() {
    this.watchId     = null;
    this.running     = false;
    this.speed       = 0;       // km/h (스무딩)
    this.rawSpeed    = 0;       // km/h (raw)
    this.maxSpeed    = 0;
    this.accuracy    = null;
    this.latitude    = null;
    this.longitude   = null;
    this.heading     = null;

    // 스무딩 버퍼
    this._speedBuffer = [];
    this._bufferSize  = 4;

    // 콜백
    this.onSpeedUpdate = null;   // (kmh) => void
    this.onStatusChange = null;  // ('searching'|'active'|'error'|'off') => void
    this.onError        = null;  // (msg) => void
  }

  // ── GPS 시작 ────────────────────────────────────────────
  start() {
    if (!('geolocation' in navigator)) {
      this._emitStatus('error');
      this._emitError('이 기기는 GPS를 지원하지 않습니다.');
      return false;
    }

    this.running = true;
    this._emitStatus('searching');

    const options = {
      enableHighAccuracy: true,
      timeout:            8000,
      maximumAge:         500,
    };

    this.watchId = navigator.geolocation.watchPosition(
      pos => this._onPosition(pos),
      err => this._onError(err),
      options
    );
    return true;
  }

  // ── GPS 정지 ────────────────────────────────────────────
  stop() {
    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
    this.running = false;
    this.speed   = 0;
    this._emitStatus('off');
    if (this.onSpeedUpdate) this.onSpeedUpdate(0);
  }

  // ── 초기화 ──────────────────────────────────────────────
  reset() {
    this.maxSpeed    = 0;
    this._speedBuffer = [];
  }

  // ── 위치 수신 콜백 ──────────────────────────────────────
  _onPosition(pos) {
    const { speed, accuracy, latitude, longitude, heading } = pos.coords;

    this.accuracy   = accuracy ? Math.round(accuracy) : null;
    this.latitude   = latitude;
    this.longitude  = longitude;
    this.heading    = heading;

    // 속도 계산 (m/s → km/h)
    let kmh = 0;
    if (speed !== null && speed !== undefined) {
      kmh = speed * 3.6;
    }

    // 정확도 낮으면 노이즈 처리
    if (accuracy && accuracy > 50) {
      kmh = this.speed;  // 이전 값 유지
    }

    this.rawSpeed = kmh;
    this._speedBuffer.push(kmh);
    if (this._speedBuffer.length > this._bufferSize) {
      this._speedBuffer.shift();
    }

    // 이동 평균 스무딩
    const avg = this._speedBuffer.reduce((a, b) => a + b, 0) / this._speedBuffer.length;
    this.speed = Math.max(0, avg);

    if (this.speed > this.maxSpeed) this.maxSpeed = this.speed;

    this._emitStatus('active');
    if (this.onSpeedUpdate) this.onSpeedUpdate(this.speed);
  }

  // ── 에러 처리 ───────────────────────────────────────────
  _onError(err) {
    let msg = 'GPS 오류가 발생했습니다.';
    switch (err.code) {
      case err.PERMISSION_DENIED:
        msg = '위치 권한이 거부되었습니다. 브라우저 설정에서 허용해 주세요.';
        break;
      case err.POSITION_UNAVAILABLE:
        msg = '위치 정보를 가져올 수 없습니다.';
        break;
      case err.TIMEOUT:
        msg = 'GPS 신호 타임아웃. 다시 시도합니다...';
        break;
    }
    this._emitStatus('error');
    this._emitError(msg);
  }

  _emitStatus(s) {
    if (this.onStatusChange) this.onStatusChange(s);
  }
  _emitError(msg) {
    if (this.onError) this.onError(msg);
  }

  // ── 좌표 포맷 ───────────────────────────────────────────
  getCoordsString() {
    if (this.latitude === null) return '—';
    const lat = this.latitude.toFixed(4);
    const lon = this.longitude.toFixed(4);
    return `${lat}, ${lon}`;
  }
}

const gpsTracker = new GPSTracker();
