/**
 * 深渊热泉 — 本地存档与最高分持久化模块
 */

const STORAGE_KEY = 'abyss_foundry_save_v1';

const DEFAULT_SAVE = {
  bestScore: 0,
  layerBest: { 1: 0, 2: 0, 3: 0 },
  layerStars: { 1: 0, 2: 0, 3: 0 },
  unlockedLayer: 1,
  totalRoundsCleared: 0,
  muted: false,
  tutorialSeen: false,
  coachSeen: false,
};

export class SaveStore {
  constructor() {
    this.data = this._load();
  }

  _load() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_SAVE);
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULT_SAVE),
        ...parsed,
        layerBest: { ...DEFAULT_SAVE.layerBest, ...(parsed.layerBest || {}) },
        layerStars: { ...DEFAULT_SAVE.layerStars, ...(parsed.layerStars || {}) },
      };
    } catch {
      return structuredClone(DEFAULT_SAVE);
    }
  }

  _save() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // 隐私模式或禁用存储时优雅降级
    }
  }

  recordRun({ layerId, score, clearedLayer, stars = 0, roundsCleared = 0 }) {
    const s = Math.max(0, Math.floor(score));
    let isNewBest = false;
    if (s > this.data.bestScore) {
      this.data.bestScore = s;
      isNewBest = true;
    }
    if (s > (this.data.layerBest[layerId] || 0)) {
      this.data.layerBest[layerId] = s;
    }
    if (stars > (this.data.layerStars[layerId] || 0)) {
      this.data.layerStars[layerId] = stars;
    }
    if (clearedLayer && layerId < 3 && this.data.unlockedLayer < layerId + 1) {
      this.data.unlockedLayer = layerId + 1;
    }
    this.data.totalRoundsCleared += Math.max(0, roundsCleared);
    this._save();
    return isNewBest;
  }

  setMuted(muted) {
    this.data.muted = Boolean(muted);
    this._save();
  }

  setTutorialSeen(seen = true) {
    this.data.tutorialSeen = Boolean(seen);
    this._save();
  }

  setCoachSeen(seen = true) {
    this.data.coachSeen = Boolean(seen);
    this._save();
  }

  get() {
    return this.data;
  }
}
