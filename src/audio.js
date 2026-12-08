/**
 * 深渊热泉 — 真实素材音频管理器（OGG / WAV，零合成蜂鸣）
 * 支持自动解锁、同类别多音效轮换防听觉疲劳、以及全局静音开关。
 */

const SFX_GROUPS = {
  click: ['sfx_click_1', 'sfx_click_2', 'sfx_click_3'],
  select: ['sfx_select_1', 'sfx_select_2'],
  placeOrg: ['sfx_place_org_1', 'sfx_place_org_2', 'sfx_place_org_3'],
  placePipe: ['sfx_place_pipe_1', 'sfx_place_pipe_2', 'sfx_place_pipe_3'],
  remove: ['sfx_remove_1', 'sfx_remove_2'],
  error: ['sfx_error_1', 'sfx_error_2'],
  pulse: ['sfx_pulse_1', 'sfx_pulse_2', 'sfx_pulse_3'],
  chain: ['sfx_chain_1', 'sfx_chain_2', 'sfx_chain_3'],
  harvest: ['sfx_harvest_1', 'sfx_harvest_2'],
  pause: ['sfx_pause'],
  resume: ['sfx_resume'],
  winRound: ['sfx_win_round'],
  winLayer: ['sfx_win_layer'],
  fail: ['sfx_fail'],
  relic: ['sfx_relic'],
  surge: ['sfx_surge'],
};

export class AudioManager {
  constructor(assetManager, initialMuted = false) {
    this.assets = assetManager;
    this.muted = Boolean(initialMuted);
    this.ctx = null;
    this.buffers = new Map();
    this.loading = new Map();
    this.lastPlayed = new Map();
  }

  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        try {
          this.ctx = new AudioCtx();
        } catch {
          this.ctx = null;
        }
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (!this.muted) this.unlock();
  }

  isMuted() {
    return this.muted;
  }

  async _getBuffer(key) {
    if (this.buffers.has(key)) return this.buffers.get(key);
    if (this.loading.has(key)) return this.loading.get(key);
    const url = this.assets.getAudioUrl(key);
    if (!url || !this.ctx) return null;

    const p = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((ab) => (ab && this.ctx ? this.ctx.decodeAudioData(ab) : null))
      .then((buf) => {
        if (buf) this.buffers.set(key, buf);
        return buf;
      })
      .catch(() => null)
      .finally(() => this.loading.delete(key));

    this.loading.set(key, p);
    return p;
  }

  play(groupOrKey, volume = 0.45, cooldownMs = 45) {
    if (this.muted) return;
    const now = performance.now();
    const prev = this.lastPlayed.get(groupOrKey) || 0;
    if (now - prev < cooldownMs) return;
    this.lastPlayed.set(groupOrKey, now);

    const list = SFX_GROUPS[groupOrKey] || [groupOrKey];
    const key = list[Math.floor(Math.random() * list.length)];
    const url = this.assets.getAudioUrl(key);
    if (!url) return;

    this.unlock();
    if (this.ctx && this.ctx.state === 'running') {
      this._getBuffer(key).then((buf) => {
        if (!buf || this.muted || !this.ctx) return;
        try {
          const src = this.ctx.createBufferSource();
          const gain = this.ctx.createGain();
          src.buffer = buf;
          src.playbackRate.value = 0.96 + Math.random() * 0.08;
          gain.gain.value = volume;
          src.connect(gain);
          gain.connect(this.ctx.destination);
          src.start(0);
        } catch {
          // 忽略浏览器音频自动播放拦截
        }
      });
    }
  }
}
