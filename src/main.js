/**
 * 深渊热泉 (Abyss Foundry) — 主控入口
 * 连接按层懒加载素材、音频、代谢链引擎、Canvas 渲染、本地存档与三态界面。
 * P2：真实触屏手势、分步教练、性能采样、视觉反馈与边界加固。
 */

import { AssetManager } from './assets.js';
import { AudioManager } from './audio.js';
import { SaveStore } from './storage.js';
import { MetabolismEngine } from './engine/metabolism.js';
import { CanvasRenderer } from './engine/renderer.js';
import { UIController } from './ui.js';
import { PointerInput } from './input.js';
import { getLayerConfig } from './data/layers.js';
import { ORGANISMS, ORGANISM_ORDER } from './data/organisms.js';
import { CONDUITS } from './data/conduits.js';

const DIRS = [
  { dx: 1, dy: 0 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: 0, dy: -1 },
];

class AbyssFoundryApp {
  constructor() {
    this.store = new SaveStore();
    this.assets = new AssetManager();
    this.audio = new AudioManager(this.assets, this.store.get().muted);
    this.engine = new MetabolismEngine();
    this.canvas = document.getElementById('game-canvas');
    this.renderer = new CanvasRenderer(this.canvas, this.assets);

    this.state = 'start'; // 'start' | 'loading' | 'playing' | 'paused' | 'relic' | 'result'
    this.selectedLayerId = 1;
    this.activeTool = { kind: 'organism', id: 'polyp' };
    this.speedMult = 1;
    this.lastFrame = performance.now();
    this.hudSyncAccum = 0;

    // 边界加固：启动令牌 / 连点节流 / 双击判定
    this._runToken = 0;
    this._lastTap = null;
    this._lastPlaceAt = 0;
    this._lastSurgeAt = 0;
    this._coach = { active: false, step: 0, targetCell: null, posAt: 0 };

    // 性能采样
    this._frameTimes = [];
    this._fpsBuckets = [];
    this._perf = { fps: 60, minFps: 60, p95ms: 16.7, samples: 0 };
    this._lastPerfAt = 0;

    this.ui = new UIController(this.assets, {
      onSelectLayer: (id) => this.selectLayer(id),
      onLockedLayerClick: (id) => {
        this.audio.play('error', 0.4);
        this.ui.showToast(`请先完成第 ${id - 1} 热泉层以解锁！`);
      },
      onStartGame: () => this.startLayer(this.selectedLayerId),
      onSelectTool: (tool) => this.selectTool(tool),
      onSurge: () => this.triggerSurge(),
      onToggleSpeed: () => this.toggleSpeed(),
      onTogglePause: () => this.togglePause(),
      onResume: () => this.resumeGame(),
      onToggleMute: () => this.toggleMute(),
      onRestartLayer: () => this.startLayer(this.selectedLayerId),
      onNextLayer: () => {
        const nextId = Math.min(3, this.selectedLayerId + 1);
        this.selectedLayerId = nextId;
        this.startLayer(nextId);
      },
      onAbandon: () => this.finishLayer(false, '你主动终止了本次深潜生态作业，点击下方按钮可立即重开。'),
      onReturnMenu: () => this.returnToMenu(),
      onPickRelic: (relicId) => this.pickRelic(relicId),
      onOpenGuide: () => this.openGuide(),
      onCloseGuide: () => this.closeGuide(),
      onSkipCoach: () => this._skipCoach(),
    });

    this.input = new PointerInput(this.canvas, {
      toCell: (clientX, clientY) => (this.engine.layer ? this.renderer.screenToGrid(clientX, clientY, this.engine) : null),
      canAct: () => this.state === 'playing',
      tap: (cell, opts) => this._onTapCell(cell, opts),
      dragCell: (cell) => this._onDragCell(cell),
      longPress: (cell) => this._onInspectCell(cell),
      inspect: (cell) => this._onInspectCell(cell),
      hover: (cell) => this._onHover(cell),
    });
  }

  async boot() {
    await this.assets.init();
    // 预加载第一层素材以便开始界面食物链预览与开局零等待
    await this.assets.loadPack('layer1');

    if (new URLSearchParams(location.search).has('debug')) {
      document.body.classList.add('perf-on');
    }

    this.ui.updateMuteIcons(this.audio.isMuted());
    this.ui.renderStartScreen(this.store.get(), this.selectedLayerId);
    this.ui.setScreen('start');

    this.input.attach();
    this._bindGlobalEvents();

    // 暴露只读状态与压测入口便于调试与验收
    window.__ABYSS__ = {
      app: this,
      engine: this.engine,
      assets: this.assets,
      store: this.store,
      perf: () => this.getPerf(),
      stress: (count = 64) => this.stressPopulate(count),
    };

    this.lastFrame = performance.now();
    requestAnimationFrame((ts) => this._loop(ts));
  }

  selectLayer(layerId) {
    this.audio.play('select', 0.4);
    this.selectedLayerId = layerId;
    this.ui.renderStartScreen(this.store.get(), this.selectedLayerId);
  }

  async startLayer(layerId) {
    const token = ++this._runToken;
    this.audio.unlock();
    this.audio.play('click', 0.45);
    this.selectedLayerId = layerId;
    const layerCfg = getLayerConfig(layerId);

    this.state = 'loading';
    this.input.reset();
    this._lastTap = null;
    this._coach.active = false;
    this.ui.hideCoach();
    this.ui.hideTileTip();
    this.ui.setScreen('play');
    this.ui.showPause(false);
    this.ui.showRelicModal(false);
    this.ui.setLoading(true, `正在按层加载「${layerCfg.name}」生态素材包...`);

    await this.assets.loadPack(layerCfg.pack);
    if (token !== this._runToken) return; // 快速重开/返回菜单时丢弃过期启动

    this.ui.setLoading(false);

    this.engine.initLayer(layerCfg);
    this.speedMult = 1;
    this.activeTool = { kind: 'organism', id: 'polyp' };
    this.renderer.hoverCell = null;
    this.renderer.selectedCell = null;
    this.renderer.resize(this.engine);

    this.ui.renderBuildDock(this.engine, this.activeTool);
    this.ui.renderRelicBar(this.engine.relics);
    this.ui.updateHud(this.engine, this.speedMult);

    const roundCfg = this.engine.getCurrentRoundConfig();
    this.ui.setInspector(`第 1 回合 · ${roundCfg.name}`, roundCfg.hint);
    this.audio.play(layerCfg.theme.enterSfx, 0.45);
    this.input.lock(420);

    if (!this.store.get().tutorialSeen) {
      this.state = 'paused';
      this.ui.showGuide(true);
    } else {
      this.state = 'playing';
      this.ui.showToast(`进入 ${layerCfg.name} · 配额 ${roundCfg.quota}`);
      if (!this.store.get().coachSeen) this._startCoach();
    }
    this.lastFrame = performance.now();
  }

  openGuide() {
    this.audio.play('click', 0.4);
    if (this.state === 'playing') {
      this.state = 'paused';
    }
    this._coach.active = false;
    this.ui.hideCoach();
    this.ui.showGuide(true);
  }

  closeGuide() {
    this.audio.play('click', 0.4);
    this.store.setTutorialSeen(true);
    this.ui.showGuide(false);
    if (document.getElementById('screen-play').classList.contains('active')) {
      this.state = 'playing';
      this.lastFrame = performance.now();
      this.input.lock(320);
      if (!this.store.get().coachSeen) this._startCoach();
    }
  }

  selectTool(tool, silent = false) {
    if (!silent) this.audio.play('select', 0.35);
    this.activeTool = tool;
    this.ui.renderBuildDock(this.engine, this.activeTool);
    if (tool.kind === 'organism') {
      const spec = ORGANISMS[tool.id];
      this.ui.setInspector(spec.name, spec.desc);
    } else if (tool.kind === 'conduit') {
      const spec = CONDUITS[tool.id];
      this.ui.setInspector(spec.name, spec.desc);
    } else {
      this.ui.setInspector('拆除模式', '点击已放置的生物或管道可拆除并返还 80% 孢子（右键 / 双击也可快速拆除）。');
    }
  }

  triggerSurge() {
    if (this.state !== 'playing') return;
    const now = performance.now();
    if (now - this._lastSurgeAt < 180) return;
    this._lastSurgeAt = now;

    const res = this.engine.triggerSurge();
    if (!res.ok) {
      this.audio.play('error', 0.35);
      return;
    }
    this.audio.play('surge', 0.5);
    this.renderer.pulse(1.2);
    this.renderer.shake(5, 0.32);
    this.ui.flash('gold');
    this.ui.showToast(`地热脉动爆发！+${res.gainedYield} 产能 / +${res.gainedSpores} 孢子`);
    this.ui.updateHud(this.engine, this.speedMult);
    if (this._coach.active && this._coach.step === 2) this._completeCoach();
  }

  toggleSpeed() {
    this.audio.play('click', 0.35);
    this.speedMult = this.speedMult === 1 ? 2 : 1;
    this.ui.updateHud(this.engine, this.speedMult);
  }

  togglePause(autoReason = null) {
    if (this.state === 'playing') {
      this.state = 'paused';
      this.audio.play('pause', 0.4);
      this.ui.showPause(true, autoReason || '生态代谢与倒计时已冻结。');
      this.input.reset();
      this.ui.hideTileTip();
    } else if (this.state === 'paused' && !autoReason) {
      this.resumeGame();
    }
  }

  resumeGame() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.audio.play('resume', 0.4);
    this.ui.showPause(false);
    this.lastFrame = performance.now();
    this.input.lock(320);
    if (this._coach.active) this._refreshCoach();
  }

  toggleMute() {
    const nextMuted = !this.audio.isMuted();
    this.audio.setMuted(nextMuted);
    this.store.setMuted(nextMuted);
    this.ui.updateMuteIcons(nextMuted);
    if (!nextMuted) this.audio.play('click', 0.4);
  }

  returnToMenu() {
    this.audio.play('click', 0.4);
    this._runToken += 1; // 取消尚未完成的异步开局
    this.state = 'start';
    this._coach.active = false;
    this.input.reset();
    this._lastTap = null;
    this.ui.hideCoach();
    this.ui.hideTileTip();
    this.ui.showPause(false);
    this.ui.showRelicModal(false);
    this.ui.showGuide(false);
    this.ui.renderStartScreen(this.store.get(), this.selectedLayerId);
    this.ui.setScreen('start');
  }

  pickRelic(relicId) {
    if (this.state !== 'relic') return;
    const relic = this.engine.applyRelic(relicId);
    if (!relic) return;
    this.audio.play('relic', 0.5);
    this.ui.showRelicModal(false);
    this.ui.renderRelicBar(this.engine.relics);

    const nextRound = this.engine.roundIndex + 1;
    this.engine.startRound(nextRound);
    this.ui.renderBuildDock(this.engine, this.activeTool);
    this.ui.updateHud(this.engine, this.speedMult);

    const rCfg = this.engine.getCurrentRoundConfig();
    this.ui.setInspector(`第 ${nextRound + 1} 回合 · ${rCfg.name}`, rCfg.hint);
    this.ui.showToast(`已装备「${relic.name}」· 第 ${nextRound + 1} 回合开始！`);
    this.state = 'playing';
    this.lastFrame = performance.now();
    this.input.lock(320);
    if (this._coach.active) this._refreshCoach();
  }

  finishLayer(victory, reason) {
    if (this.state === 'result') return;
    this.state = 'result';
    this._coach.active = false;
    this.input.reset();
    this.ui.hideCoach();
    this.ui.hideTileTip();
    this.ui.showPause(false);
    this.ui.showRelicModal(false);

    const layer = this.engine.layer;
    let stars = 0;
    if (victory) {
      stars = this.engine.maxChainEver >= 4 ? 3 : this.engine.maxChainEver >= 3 ? 2 : 1;
      this.audio.play(layer.id === 3 ? 'sfx_l3_victory' : 'winLayer', 0.55);
      this.renderer.pulse(1.4);
      this.renderer.shake(6, 0.4);
    } else {
      this.audio.play('fail', 0.5);
      this.renderer.shake(16, 0.75);
    }

    const isNewBest = this.store.recordRun({
      layerId: layer.id,
      score: this.engine.totalScore,
      clearedLayer: victory,
      stars,
      roundsCleared: this.engine.roundsCleared,
    });

    this.ui.renderResultScreen({
      victory,
      layer,
      score: this.engine.totalScore,
      bestScore: this.store.get().bestScore,
      isNewBest,
      roundsCleared: this.engine.roundsCleared,
      maxChain: this.engine.maxChainEver,
      stars,
      reason,
      hasNextLayer: layer.id < 3,
    });
  }

  // ======================= 输入与建造 =======================

  _onHover(cell) {
    if (cell && this.state === 'playing') {
      this.renderer.hoverCell = cell;
      const info = this.engine.getTileInfo(cell.x, cell.y);
      if (info) this.ui.setInspector(info.badge, `${info.title} · ${info.desc}`);
    } else if (!cell) {
      this.renderer.hoverCell = null;
    }
  }

  _onInspectCell(cell) {
    if (this.state !== 'playing' || !cell) return;
    const info = this.engine.getTileInfo(cell.x, cell.y);
    if (!info) return;
    this.renderer.selectedCell = cell;
    this.ui.setInspector(info.badge, `${info.title} · ${info.desc}`);
    const rect = this.canvas.getBoundingClientRect();
    const cx = rect.left + this.renderer.offsetX + (cell.x + 0.5) * this.renderer.tileSize;
    const cy = rect.top + this.renderer.offsetY + (cell.y + 0.5) * this.renderer.tileSize;
    this.ui.showTileTip(info, cx, cy);
  }

  _onTapCell(cell, opts = {}) {
    if (this.state !== 'playing' || !cell) return;

    if (opts.forceDemolish || this.activeTool.kind === 'demolish') {
      this._handleCellAction(cell.x, cell.y, true);
      return;
    }

    const target = this.engine.getCell(cell.x, cell.y);
    if (target?.entity) {
      const now = performance.now();
      const last = this._lastTap;
      if (last && last.x === cell.x && last.y === cell.y && now - last.t < 340) {
        this._lastTap = null;
        this.audio.play('remove', 0.5);
        this._handleCellAction(cell.x, cell.y, true);
        this.ui.showToast('双击拆除 · 返还 80% 孢子');
        this.input.lock(140);
        return;
      }
      this._lastTap = { x: cell.x, y: cell.y, t: now };
      this._onInspectCell(cell);
      return;
    }

    this._lastTap = null;
    const res = this._handleCellAction(cell.x, cell.y, false);
    if (res.ok) this.renderer.selectedCell = cell;
  }

  _onDragCell(cell) {
    if (this.state !== 'playing') return;
    if (this.activeTool.kind === 'demolish') {
      this._handleCellAction(cell.x, cell.y, true, true);
      return;
    }
    this._handleCellAction(cell.x, cell.y, false, true);
  }

  _handleCellAction(x, y, forceDemolish = false, silent = false) {
    if (this.state !== 'playing') return { ok: false };
    this.audio.unlock();

    const tool = forceDemolish ? { kind: 'demolish', id: 'demolish' } : this.activeTool;
    const prevChain = this.engine.stats.maxChainDepth;
    const res = this.engine.applyTool(x, y, tool);

    if (!res.ok) {
      if (silent) return res; // 拖拽经过不可建格时静默跳过，防刷屏与误触
      this.audio.play('error', 0.35);
      const info = this.engine.getTileInfo(x, y);
      this.ui.setInspector(info?.badge || '不可建造', res.reason);
      this.ui.showToast(res.reason);
      return res;
    }

    if (res.action === 'demolish') {
      this.audio.play('remove', 0.45);
      this.renderer.pulse(0.25);
      this.ui.setInspector('已拆除', `回收 +${res.refund} 生物孢子`);
    } else if (res.action === 'organism') {
      this.audio.play('placeOrg', 0.5);
      this.renderer.pulse(0.3);
      if (res.chainDepth > prevChain && res.chainDepth >= 2) {
        this.audio.play('chain', 0.55);
        this.renderer.burst(x, y, '#fbbf24');
        this.renderer.shake(6, 0.32);
        this.ui.flash('teal');
        this.ui.showChainBanner(res.chainDepth, this.engine.stats.chainMultiplier);
        this.ui.showToast(`达成 ${res.chainDepth} 阶食物链！全局倍率 ×${this.engine.stats.chainMultiplier.toFixed(2)}`);
      } else if (!res.activeNow && !silent) {
        const spec = ORGANISMS[res.id];
        this.ui.showToast(`「${spec.name}」待接入上游代谢物，可用生态导管连通！`);
      }
      const info = this.engine.getTileInfo(x, y);
      if (info && !silent) this.ui.setInspector(info.badge, info.desc);
    } else if (res.action === 'conduit') {
      this.audio.play('placePipe', 0.45);
      this.renderer.pulse(0.3);
      if (res.chainDepth > prevChain && res.chainDepth >= 2) {
        this.audio.play('chain', 0.55);
        this.renderer.burst(x, y, '#fbbf24');
        this.ui.flash('teal');
        this.ui.showChainBanner(res.chainDepth, this.engine.stats.chainMultiplier);
        this.ui.showToast(`导管接通 ${res.chainDepth} 阶食物链！`);
      }
      const info = this.engine.getTileInfo(x, y);
      if (info && !silent) this.ui.setInspector(info.badge, info.desc);
    }

    this.ui.renderBuildDock(this.engine, this.activeTool);
    this.ui.updateHud(this.engine, this.speedMult);
    this._maybeCoachAdvance();
    return res;
  }

  // ======================= 新手教练 =======================

  _startCoach() {
    if (this.store.get().coachSeen) return;
    this._coach.active = true;
    this._coach.step = 0;
    this._refreshCoach();
  }

  _refreshCoach() {
    if (!this._coach.active || this.state !== 'playing' || !this.engine.layer) {
      this.ui.hideCoach();
      return;
    }
    const step = this._coach.step;
    let targetCell = null;
    let text = '';
    let onSurge = false;

    if (step === 0) {
      targetCell = this._coachCellNearVent('polyp');
      this.selectTool({ kind: 'organism', id: 'polyp' }, true);
      text = '发光的是热泉口。点一下闪动的格子，放下「硫菌管虫」吸收地热硫流。';
    } else if (step === 1) {
      targetCell = this._coachCellNearOrganism('polyp', 'hydra') || this._coachCellNearVent('hydra');
      this.selectTool({ kind: 'organism', id: 'hydra' }, true);
      text = '在管虫旁边放「蓝磷水螅」：菌丝→磷光，2 阶食物链会立刻提高全局倍率。';
    } else {
      onSurge = true;
      text = '点击「脉动」立刻结算 1.5× 产能。之后可拖拽连续建造、长按查看、双击拆除。';
    }

    this._coach.targetCell = targetCell;
    this._coach.onSurge = onSurge;
    this.ui.showCoach(true, { step: step + 1, text, x: 0, y: 0, onSurge });
    this._positionCoach();
  }

  _positionCoach() {
    if (!this._coach.active) return;
    let x = 0;
    let y = 0;
    if (this._coach.onSurge) {
      const r = this.ui.el.btnSurge.getBoundingClientRect();
      x = r.left + r.width / 2;
      y = r.top + r.height / 2;
    } else if (this._coach.targetCell) {
      const r = this.canvas.getBoundingClientRect();
      x = r.left + this.renderer.offsetX + (this._coach.targetCell.x + 0.5) * this.renderer.tileSize;
      y = r.top + this.renderer.offsetY + (this._coach.targetCell.y + 0.5) * this.renderer.tileSize;
    }
    this.ui.showCoach(true, {
      step: this._coach.step + 1,
      text: this.ui.el.coachText.textContent,
      x,
      y,
      onSurge: this._coach.onSurge,
    });
    this._coach.posAt = performance.now();
  }

  _coachCellNearVent(organismId) {
    for (const v of this.engine.layer.vents) {
      for (const { dx, dy } of DIRS) {
        const cell = this.engine.getCell(v.x + dx, v.y + dy);
        if (cell && this.engine.canPlace(cell.x, cell.y, { kind: 'organism', id: organismId }).ok) return cell;
      }
    }
    return this._anyBuildableCell(organismId);
  }

  _coachCellNearOrganism(sourceId, organismId) {
    for (let y = 0; y < this.engine.rows; y++) {
      for (let x = 0; x < this.engine.cols; x++) {
        const cell = this.engine.grid[y][x];
        if (cell.entity?.kind !== 'organism' || cell.entity.id !== sourceId) continue;
        for (const { dx, dy } of DIRS) {
          const nb = this.engine.getCell(x + dx, y + dy);
          if (nb && this.engine.canPlace(nb.x, nb.y, { kind: 'organism', id: organismId }).ok) return nb;
        }
      }
    }
    return null;
  }

  _anyBuildableCell(organismId) {
    for (let y = 0; y < this.engine.rows; y++) {
      for (let x = 0; x < this.engine.cols; x++) {
        if (this.engine.canPlace(x, y, { kind: 'organism', id: organismId }).ok) return this.engine.grid[y][x];
      }
    }
    return null;
  }

  _maybeCoachAdvance() {
    if (!this._coach.active) return;
    const step = this._coach.step;
    if (step === 0 && this.engine.stats.totalOrganisms >= 1) {
      this._coach.step = 1;
      this._refreshCoach();
    } else if (step === 1 && this.engine.stats.maxChainDepth >= 2) {
      this._coach.step = 2;
      this._refreshCoach();
    }
  }

  _completeCoach() {
    if (!this._coach.active) return;
    this._coach.active = false;
    this.ui.hideCoach();
    this.store.setCoachSeen(true);
    this.store.setTutorialSeen(true);
    this.ui.showToast('引导完成：拖拽连续建造 · 长按查看 · 双击拆除');
  }

  _skipCoach() {
    this._coach.active = false;
    this.ui.hideCoach();
    this.store.setCoachSeen(true);
    this.store.setTutorialSeen(true);
    this.ui.showToast('已跳过引导，可在暂停菜单重看玩法说明');
  }

  // ======================= 性能 =======================

  _recordFrame(rawMs) {
    if (rawMs > 0 && rawMs < 500) {
      this._frameTimes.push(rawMs);
      if (this._frameTimes.length > 240) this._frameTimes.shift();
    }
    const now = performance.now();
    if (now - this._lastPerfAt >= 500 && this._frameTimes.length >= 10) {
      this._lastPerfAt = now;
      const recent = this._frameTimes.slice(-30);
      const avg = recent.reduce((a, b) => a + b, 0) / recent.length;
      const fps = Math.round(1000 / avg);
      this._fpsBuckets.push(fps);
      if (this._fpsBuckets.length > 24) this._fpsBuckets.shift();
      this.ui.setFps(fps);
    }
  }

  getPerf() {
    const frames = this._frameTimes.slice(-180);
    if (!frames.length) return { ...this._perf, samples: 0, organisms: this.engine.stats.totalOrganisms };
    const sorted = [...frames].sort((a, b) => a - b);
    const avg = frames.reduce((a, b) => a + b, 0) / frames.length;
    this._perf = {
      fps: Number((1000 / avg).toFixed(1)),
      minFps: this._fpsBuckets.length ? Math.min(...this._fpsBuckets) : Math.round(1000 / avg),
      p95ms: Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(1)),
      avgFrameMs: Number(avg.toFixed(1)),
      samples: frames.length,
      organisms: this.engine.stats.totalOrganisms,
      conduits: this.engine.stats.totalConduits || 0,
      entities: this.engine.stats.totalOrganisms + (this.engine.stats.totalConduits || 0),
    };
    return this._perf;
  }

  async stressPopulate(count = 64) {
    this.store.setTutorialSeen(true);
    this.store.setCoachSeen(true);
    this.selectedLayerId = 3;
    await this.startLayer(3);
    if (this.state !== 'playing') {
      this.ui.showGuide(false);
      this.ui.showPause(false);
      this.ui.showRelicModal(false);
      this.state = 'playing';
    }
    this._coach.active = false;
    this.ui.hideCoach();
    document.body.classList.add('perf-on');

    this.engine.spores = 99999;
    this.engine.roundQuota = 999999;
    this.engine.roundTimeLeft = 9999;
    this.engine.roundDuration = 9999;

    const cells = [];
    for (let y = 0; y < this.engine.rows; y++) {
      for (let x = 0; x < this.engine.cols; x++) {
        const cell = this.engine.grid[y][x];
        if (!cell.entity && cell.terrain !== 'vent' && cell.terrain !== 'rock') cells.push(cell);
      }
    }
    // 优先靠近热泉口，保证更多生物处于运转状态（真实代谢负载）
    const ventDist = (cell) =>
      Math.min(...this.engine.layer.vents.map((v) => Math.abs(v.x - cell.x) + Math.abs(v.y - cell.y)));
    cells.sort((a, b) => ventDist(a) - ventDist(b));

    const ids = ['polyp', 'hydra', 'crab', 'squid', 'worm', 'manta', 'polyp', 'hydra'];
    let placed = 0;
    for (const cell of cells) {
      if (placed >= count) break;
      const res = this.engine.applyTool(cell.x, cell.y, { kind: 'organism', id: ids[placed % ids.length] }, { deferRecalc: true });
      if (res.ok) placed += 1;
    }
    this.engine.recalculateNetwork();
    this.ui.renderBuildDock(this.engine, this.activeTool);
    this.ui.updateHud(this.engine, this.speedMult);
    this.lastFrame = performance.now();
    return {
      placed,
      organisms: this.engine.stats.totalOrganisms,
      active: this.engine.stats.activeOrganisms,
      grid: `${this.engine.cols}x${this.engine.rows}`,
    };
  }

  // ======================= 全局事件 =======================

  _bindGlobalEvents() {
    const onViewport = () => {
      if (!this.engine.layer) return;
      this.renderer.resize(this.engine);
      this.input.lock(360);
      if (this._coach.active) this._positionCoach();
    };
    let resizeTimer = null;
    const debouncedResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(onViewport, 140);
    };
    window.addEventListener('resize', debouncedResize);
    window.addEventListener('orientationchange', () => setTimeout(onViewport, 220));
    if (window.ResizeObserver) {
      this._resizeObserver = new ResizeObserver(() => onViewport());
      const stage = document.getElementById('stage-wrap');
      if (stage) this._resizeObserver.observe(stage);
    }

    // 切后台或失焦自动暂停（防止倒计时在后台流失）
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') {
        this.togglePause('检测到切换后台，已自动暂停对局。');
      }
    });
    window.addEventListener('blur', () => {
      if (this.state === 'playing') {
        this.togglePause('窗口失去焦点，已自动暂停对局。');
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const key = e.key.toLowerCase();

      if (key === 'm') {
        this.toggleMute();
        return;
      }

      if (this.state === 'playing' || this.state === 'paused') {
        if (e.code === 'Space' || key === 'escape' || key === 'p') {
          e.preventDefault();
          if (!document.getElementById('modal-guide').classList.contains('hidden')) {
            this.closeGuide();
          } else {
            this.togglePause();
          }
          return;
        }
      }

      if (this.state !== 'playing') return;

      if (key >= '1' && key <= '6') {
        const idx = Number(key) - 1;
        const id = ORGANISM_ORDER[idx];
        const spec = ORGANISMS[id];
        if (spec && spec.unlockLayer <= this.engine.layer.id) {
          this.selectTool({ kind: 'organism', id });
        }
      } else if (key === '7') {
        this.selectTool({ kind: 'conduit', id: 'pipe' });
      } else if (key === '8') {
        this.selectTool({ kind: 'conduit', id: 'pump' });
      } else if (key === '9') {
        this.selectTool({ kind: 'conduit', id: 'catalyst' });
      } else if (key === '0') {
        this.selectTool({ kind: 'conduit', id: 'collector' });
      } else if (key === 'x' || key === 'backspace') {
        this.selectTool({ kind: 'demolish', id: 'demolish' });
      } else if (key === 'e') {
        this.triggerSurge();
      } else if (key === 'f') {
        this.toggleSpeed();
      } else if (key === 'r') {
        const now = performance.now();
        if (now - this._lastPlaceAt > 400) {
          this._lastPlaceAt = now;
          this.startLayer(this.selectedLayerId);
        }
      }
    });
  }

  _loop(now) {
    const raw = now - this.lastFrame;
    const dt = Math.min(raw / 1000, 0.05);
    this.lastFrame = now;
    this._recordFrame(raw);

    if (this.state === 'playing') {
      const events = this.engine.update(dt, this.speedMult);
      for (const ev of events) {
        if (ev.type === 'tick') {
          this.renderer.pulse(0.35);
          if (ev.gainedYield > 0) {
            this.audio.play('pulse', 0.22, 420);
          }
        } else if (ev.type === 'round_clear') {
          const isLastRound = this.engine.roundIndex >= this.engine.layer.rounds.length - 1;
          this.renderer.pulse(1.3);
          this.ui.flash('gold');
          if (isLastRound) {
            this.finishLayer(
              true,
              `圆满完成 ${this.engine.layer.name} 全部 5 场生态回合，最高食物链达 ${this.engine.maxChainEver} 阶！`
            );
          } else {
            this.state = 'relic';
            this.audio.play('winRound', 0.5);
            const rCfg = this.engine.getCurrentRoundConfig();
            const choices = this.engine.getRelicChoices(3);
            this.ui.showRelicModal(true, { name: rCfg.name, timeBonus: ev.timeBonus }, choices);
          }
          break;
        } else if (ev.type === 'round_fail') {
          const rCfg = this.engine.getCurrentRoundConfig();
          this.finishLayer(
            false,
            `第 ${this.engine.roundIndex + 1} 回合「${rCfg.name}」倒计时结束，产能 ${Math.floor(this.engine.roundYield)} / ${this.engine.roundQuota} 未达配额，热泉生态崩溃。`
          );
          break;
        }
      }

      this.hudSyncAccum += dt;
      if (this.hudSyncAccum >= 0.08) {
        this.hudSyncAccum = 0;
        this.ui.updateHud(this.engine, this.speedMult);
      }
    }

    if (this._coach.active && now - this._coach.posAt > 180) {
      this._positionCoach();
    }

    if (this.engine.layer && (this.state === 'playing' || this.state === 'paused' || this.state === 'relic')) {
      this.renderer.render(this.engine, this.activeTool, this.state === 'playing' ? dt : 0);
    }

    requestAnimationFrame((ts) => this._loop(ts));
  }
}

const app = new AbyssFoundryApp();
app.boot().catch((err) => {
  console.error('深渊热泉启动失败:', err);
});
