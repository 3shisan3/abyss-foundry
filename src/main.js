/**
 * 深渊热泉 (Abyss Foundry) — 主控入口
 * 连接按层懒加载素材、音频、代谢链引擎、Canvas 渲染、本地存档与三态界面。
 */

import { AssetManager } from './assets.js';
import { AudioManager } from './audio.js';
import { SaveStore } from './storage.js';
import { MetabolismEngine } from './engine/metabolism.js';
import { CanvasRenderer } from './engine/renderer.js';
import { UIController } from './ui.js';
import { getLayerConfig } from './data/layers.js';
import { ORGANISMS, ORGANISM_ORDER } from './data/organisms.js';
import { CONDUITS } from './data/conduits.js';

class AbyssFoundryApp {
  constructor() {
    this.store = new SaveStore();
    this.assets = new AssetManager();
    this.audio = new AudioManager(this.assets, this.store.get().muted);
    this.engine = new MetabolismEngine();
    this.canvas = document.getElementById('game-canvas');
    this.renderer = new CanvasRenderer(this.canvas, this.assets);

    this.state = 'start'; // 'start' | 'playing' | 'paused' | 'relic' | 'result'
    this.selectedLayerId = 1;
    this.activeTool = { kind: 'organism', id: 'polyp' };
    this.speedMult = 1;
    this.lastFrame = performance.now();
    this.hudSyncAccum = 0;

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
    });
  }

  async boot() {
    await this.assets.init();
    // 预加载第一层素材以便开始界面食物链预览与开局零等待
    await this.assets.loadPack('layer1');

    this.ui.updateMuteIcons(this.audio.isMuted());
    this.ui.renderStartScreen(this.store.get(), this.selectedLayerId);
    this.ui.setScreen('start');

    this._bindCanvasInput();
    this._bindGlobalEvents();

    // 暴露只读状态便于调试与验收
    window.__ABYSS__ = {
      app: this,
      engine: this.engine,
      assets: this.assets,
      store: this.store,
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
    this.audio.unlock();
    this.audio.play('click', 0.45);
    this.selectedLayerId = layerId;
    const layerCfg = getLayerConfig(layerId);

    this.ui.setScreen('play');
    this.ui.showPause(false);
    this.ui.showRelicModal(false);
    this.ui.setLoading(true, `正在按层加载「${layerCfg.name}」生态素材包...`);

    await this.assets.loadPack(layerCfg.pack);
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

    if (!this.store.get().tutorialSeen) {
      this.state = 'paused';
      this.ui.showGuide(true);
    } else {
      this.state = 'playing';
      this.ui.showToast(`进入 ${layerCfg.name} · 配额 ${roundCfg.quota}`);
    }
  }

  openGuide() {
    this.audio.play('click', 0.4);
    if (this.state === 'playing') {
      this.state = 'paused';
    }
    this.ui.showGuide(true);
  }

  closeGuide() {
    this.audio.play('click', 0.4);
    this.store.setTutorialSeen(true);
    this.ui.showGuide(false);
    if (this.state === 'paused' && document.getElementById('screen-play').classList.contains('active')) {
      this.state = 'playing';
    }
  }

  selectTool(tool) {
    this.audio.play('select', 0.35);
    this.activeTool = tool;
    this.ui.renderBuildDock(this.engine, this.activeTool);
    if (tool.kind === 'organism') {
      const spec = ORGANISMS[tool.id];
      this.ui.setInspector(spec.name, spec.desc);
    } else if (tool.kind === 'conduit') {
      const spec = CONDUITS[tool.id];
      this.ui.setInspector(spec.name, spec.desc);
    } else {
      this.ui.setInspector('拆除模式', '点击已放置的生物或管道可拆除并返还 80% 孢子（右键也可快速拆除）。');
    }
  }

  triggerSurge() {
    if (this.state !== 'playing') return;
    const res = this.engine.triggerSurge();
    if (!res.ok) {
      this.audio.play('error', 0.35);
      return;
    }
    this.audio.play('surge', 0.5);
    this.ui.showToast(`地热脉动爆发！+${res.gainedYield} 产能 / +${res.gainedSpores} 孢子`);
    this.ui.updateHud(this.engine, this.speedMult);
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
    this.state = 'start';
    this.ui.showPause(false);
    this.ui.showRelicModal(false);
    this.ui.showGuide(false);
    this.ui.renderStartScreen(this.store.get(), this.selectedLayerId);
    this.ui.setScreen('start');
  }

  pickRelic(relicId) {
    const relic = this.engine.applyRelic(relicId);
    this.audio.play('relic', 0.5);
    this.ui.showRelicModal(false);
    this.ui.renderRelicBar(this.engine.relics);

    const nextRound = this.engine.roundIndex + 1;
    this.engine.startRound(nextRound);
    this.ui.renderBuildDock(this.engine, this.activeTool);
    this.ui.updateHud(this.engine, this.speedMult);

    const rCfg = this.engine.getCurrentRoundConfig();
    this.ui.setInspector(`第 ${nextRound + 1} 回合 · ${rCfg.name}`, rCfg.hint);
    if (relic) {
      this.ui.showToast(`已装备「${relic.name}」· 第 ${nextRound + 1} 回合开始！`);
    }
    this.state = 'playing';
    this.lastFrame = performance.now();
  }

  finishLayer(victory, reason) {
    this.state = 'result';
    this.ui.showPause(false);
    this.ui.showRelicModal(false);

    const layer = this.engine.layer;
    let stars = 0;
    if (victory) {
      stars = this.engine.maxChainEver >= 4 ? 3 : this.engine.maxChainEver >= 3 ? 2 : 1;
      this.audio.play(layer.id === 3 ? 'sfx_l3_victory' : 'winLayer', 0.55);
    } else {
      this.audio.play('fail', 0.5);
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

  _handleCellAction(x, y, forceDemolish = false) {
    if (this.state !== 'playing') return;
    this.audio.unlock();

    const tool = forceDemolish ? { kind: 'demolish', id: 'demolish' } : this.activeTool;
    const prevChain = this.engine.stats.maxChainDepth;
    const res = this.engine.applyTool(x, y, tool);

    if (!res.ok) {
      this.audio.play('error', 0.35);
      const info = this.engine.getTileInfo(x, y);
      this.ui.setInspector(info?.badge || '不可建造', res.reason);
      this.ui.showToast(res.reason);
      return;
    }

    if (res.action === 'demolish') {
      this.audio.play('remove', 0.45);
      this.ui.setInspector('已拆除', `回收 +${res.refund} 生物孢子`);
    } else if (res.action === 'organism') {
      this.audio.play('placeOrg', 0.5);
      if (res.chainDepth > prevChain && res.chainDepth >= 2) {
        this.audio.play('chain', 0.55);
        this.ui.showToast(`达成 ${res.chainDepth} 阶食物链！全局倍率 ×${this.engine.stats.chainMultiplier.toFixed(2)}`);
      } else if (!res.activeNow) {
        const spec = ORGANISMS[res.id];
        this.ui.showToast(`「${spec.name}」待接入上游代谢物，可用生态导管连通！`);
      }
      const info = this.engine.getTileInfo(x, y);
      if (info) this.ui.setInspector(info.badge, info.desc);
    } else if (res.action === 'conduit') {
      this.audio.play('placePipe', 0.45);
      if (res.chainDepth > prevChain && res.chainDepth >= 2) {
        this.audio.play('chain', 0.55);
        this.ui.showToast(`导管接通 ${res.chainDepth} 阶食物链！`);
      }
      const info = this.engine.getTileInfo(x, y);
      if (info) this.ui.setInspector(info.badge, info.desc);
    }

    this.ui.renderBuildDock(this.engine, this.activeTool);
    this.ui.updateHud(this.engine, this.speedMult);
  }

  _bindCanvasInput() {
    this.canvas.addEventListener('pointermove', (e) => {
      if (this.state !== 'playing') return;
      const g = this.renderer.screenToGrid(e.clientX, e.clientY, this.engine);
      this.renderer.hoverCell = g;
      if (g) {
        const info = this.engine.getTileInfo(g.x, g.y);
        if (info) this.ui.setInspector(info.badge, `${info.title} · ${info.desc}`);
      }
    });

    this.canvas.addEventListener('pointerleave', () => {
      this.renderer.hoverCell = null;
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.state !== 'playing') return;
      const g = this.renderer.screenToGrid(e.clientX, e.clientY, this.engine);
      if (!g) return;
      this.renderer.selectedCell = g;
      if (e.button === 2) {
        this._handleCellAction(g.x, g.y, true);
      } else {
        this._handleCellAction(g.x, g.y, false);
      }
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _bindGlobalEvents() {
    window.addEventListener('resize', () => {
      if (this.engine.layer) {
        this.renderer.resize(this.engine);
      }
    });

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
        this.startLayer(this.selectedLayerId);
      }
    });
  }

  _loop(now) {
    const dt = Math.min((now - this.lastFrame) / 1000, 0.05);
    this.lastFrame = now;

    if (this.state === 'playing') {
      const events = this.engine.update(dt, this.speedMult);
      for (const ev of events) {
        if (ev.type === 'tick') {
          if (ev.gainedYield > 0) {
            this.audio.play('pulse', 0.22, 420);
          }
        } else if (ev.type === 'round_clear') {
          const isLastRound = this.engine.roundIndex >= this.engine.layer.rounds.length - 1;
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
