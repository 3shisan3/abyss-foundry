/**
 * 深渊热泉 — 按层分包懒加载素材管理器
 * core + audio_core 在启动时加载；layer1 / layer2 / layer3 在进入对应热泉层时按需懒加载。
 */

export class AssetManager {
  constructor() {
    this.manifest = null;
    this.images = new Map();
    this.audioUrls = new Map();
    this.loadedPacks = new Set();
    this.loadingPromises = new Map();
  }

  async init() {
    if (this.manifest) return this.manifest;
    const res = await fetch('assets/packs.json');
    if (!res.ok) throw new Error(`无法加载素材清单 assets/packs.json (${res.status})`);
    this.manifest = await res.json();
    await Promise.all([
      this.loadPack('core'),
      this.loadPack('audio_core'),
    ]);
    return this.manifest;
  }

  async loadPack(packName) {
    if (this.loadedPacks.has(packName)) return;
    if (this.loadingPromises.has(packName)) {
      return this.loadingPromises.get(packName);
    }
    const entries = this.manifest?.[packName];
    if (!entries) return;

    const promise = (async () => {
      const tasks = [];
      for (const [key, url] of Object.entries(entries)) {
        if (url.endsWith('.png') || url.endsWith('.webp') || url.endsWith('.jpg')) {
          tasks.push(this._loadImage(key, url));
        } else if (url.endsWith('.ogg') || url.endsWith('.wav') || url.endsWith('.mp3')) {
          this.audioUrls.set(key, url);
        }
      }
      await Promise.all(tasks);
      this.loadedPacks.add(packName);
    })();

    this.loadingPromises.set(packName, promise);
    try {
      await promise;
    } finally {
      this.loadingPromises.delete(packName);
    }
  }

  _loadImage(key, url) {
    if (this.images.has(key)) return Promise.resolve(this.images.get(key));
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.images.set(key, img);
        resolve(img);
      };
      img.onerror = () => reject(new Error(`素材图片加载失败: ${url}`));
      img.src = url;
    });
  }

  getImage(key) {
    return this.images.get(key) || null;
  }

  getImageUrl(key) {
    if (!this.manifest) return '';
    for (const pack of Object.values(this.manifest)) {
      if (pack[key]) return pack[key];
    }
    return '';
  }

  getAudioUrl(key) {
    return this.audioUrls.get(key) || '';
  }

  getLoadedPacks() {
    return Array.from(this.loadedPacks);
  }
}
