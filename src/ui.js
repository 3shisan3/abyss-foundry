/**
 * 深渊热泉 — UI 状态与交互视图控制器
 * 管理三态界面切换（开始/对局/结算）、建造工具坞、实时 HUD、遗物三选一、暂停与新手引导。
 */

import { ORGANISMS, ORGANISM_ORDER } from './data/organisms.js';
import { CONDUITS, CONDUIT_ORDER } from './data/conduits.js';
import { LAYERS } from './data/layers.js';

export class UIController {
  constructor(assetManager, callbacks) {
    this.assets = assetManager;
    this.cb = callbacks;
    this.toastTimer = null;
    this.tipTimer = null;
    this.bannerTimer = null;
    this.countRaf = null;
    this._lastHud = { spores: null, score: null, chain: null, quotaPct: null };

    this.el = {
      screenStart: document.getElementById('screen-start'),
      screenPlay: document.getElementById('screen-play'),
      screenResult: document.getElementById('screen-result'),

      layerSelector: document.getElementById('layer-selector'),
      startBest: document.getElementById('start-best-score'),
      startRounds: document.getElementById('start-rounds-cleared'),
      btnStart: document.getElementById('btn-start'),
      btnStartGuide: document.getElementById('btn-start-guide'),
      btnStartMute: document.getElementById('btn-start-mute'),

      hudLayerName: document.getElementById('hud-layer-name'),
      hudRound: document.getElementById('hud-round'),
      hudQuota: document.getElementById('hud-quota'),
      hudQuotaBar: document.getElementById('hud-quota-bar'),
      hudTimer: document.getElementById('hud-timer'),
      hudSpores: document.getElementById('hud-spores'),
      hudChain: document.getElementById('hud-chain'),
      hudRate: document.getElementById('hud-rate'),
      hudScore: document.getElementById('hud-score'),

      btnSurge: document.getElementById('btn-surge'),
      surgeLabel: document.getElementById('surge-label'),
      btnSpeed: document.getElementById('btn-speed'),
      speedLabel: document.getElementById('speed-label'),
      btnPause: document.getElementById('btn-pause'),
      btnMute: document.getElementById('btn-mute'),
      btnHelp: document.getElementById('btn-help'),
      btnRestart: document.getElementById('btn-restart'),

      inspectorBadge: document.getElementById('inspector-badge'),
      inspectorMsg: document.getElementById('inspector-msg'),
      relicBar: document.getElementById('relic-bar'),
      toastBanner: document.getElementById('toast-banner'),
      loadingOverlay: document.getElementById('loading-overlay'),
      tileTip: document.getElementById('tile-tip'),
      chainBanner: document.getElementById('chain-banner'),
      fxFlash: document.getElementById('fx-flash'),
      coachLayer: document.getElementById('coach-layer'),
      coachMark: document.getElementById('coach-mark'),
      coachBubble: document.getElementById('coach-bubble'),
      coachStep: document.getElementById('coach-step'),
      coachText: document.getElementById('coach-text'),
      btnCoachSkip: document.getElementById('btn-coach-skip'),
      hudFps: document.getElementById('hud-fps'),
      resultFx: document.getElementById('result-fx'),
      resultShell: document.querySelector('#screen-result .result-shell'),

      orgTools: document.getElementById('organism-tools'),
      conduitTools: document.getElementById('conduit-tools'),

      resultBadge: document.getElementById('result-badge'),
      resultTitle: document.getElementById('result-title'),
      resultDesc: document.getElementById('result-desc'),
      resultStars: document.getElementById('result-stars'),
      resScore: document.getElementById('res-score'),
      resBest: document.getElementById('res-best'),
      resRounds: document.getElementById('res-rounds'),
      resChain: document.getElementById('res-chain'),
      btnResultNext: document.getElementById('btn-result-next'),
      btnResultRestart: document.getElementById('btn-result-restart'),
      btnResultMenu: document.getElementById('btn-result-menu'),

      modalRelic: document.getElementById('modal-relic'),
      relicModalSub: document.getElementById('relic-modal-sub'),
      relicChoices: document.getElementById('relic-choices'),

      modalPause: document.getElementById('modal-pause'),
      pauseReason: document.getElementById('pause-reason'),
      btnResume: document.getElementById('btn-resume'),
      btnPauseRestart: document.getElementById('btn-pause-restart'),
      btnAbandon: document.getElementById('btn-abandon'),
      btnPauseMenu: document.getElementById('btn-pause-menu'),

      modalGuide: document.getElementById('modal-guide'),
      btnGuideClose: document.getElementById('btn-guide-close'),
    };

    this._bindEvents();
  }

  _bindEvents() {
    this.el.btnStart.addEventListener('click', () => this.cb.onStartGame());
    this.el.btnStartGuide.addEventListener('click', () => this.showGuide(true));
    this.el.btnStartMute.addEventListener('click', () => this.cb.onToggleMute());

    this.el.btnSurge.addEventListener('click', () => this.cb.onSurge());
    this.el.btnSpeed.addEventListener('click', () => this.cb.onToggleSpeed());
    this.el.btnPause.addEventListener('click', () => this.cb.onTogglePause());
    this.el.btnMute.addEventListener('click', () => this.cb.onToggleMute());
    this.el.btnHelp.addEventListener('click', () => this.cb.onOpenGuide());
    this.el.btnRestart.addEventListener('click', () => this.cb.onRestartLayer());

    this.el.btnResultNext.addEventListener('click', () => this.cb.onNextLayer());
    this.el.btnResultRestart.addEventListener('click', () => this.cb.onRestartLayer());
    this.el.btnResultMenu.addEventListener('click', () => this.cb.onReturnMenu());

    this.el.btnResume.addEventListener('click', () => this.cb.onResume());
    this.el.btnPauseRestart.addEventListener('click', () => this.cb.onRestartLayer());
    this.el.btnAbandon.addEventListener('click', () => this.cb.onAbandon());
    this.el.btnPauseMenu.addEventListener('click', () => this.cb.onReturnMenu());

    this.el.btnGuideClose.addEventListener('click', () => this.cb.onCloseGuide());
    this.el.btnCoachSkip.addEventListener('click', () => this.cb.onSkipCoach());
  }

  setScreen(name) {
    this.el.screenStart.classList.toggle('active', name === 'start');
    this.el.screenPlay.classList.toggle('active', name === 'play');
    this.el.screenResult.classList.toggle('active', name === 'result');
    if (name !== 'play') {
      this.showPause(false);
      this.showRelicModal(false);
      this.hideCoach();
      this.hideTileTip();
    }
  }

  setLoading(visible, text = '正在按层加载深海生态素材包...') {
    this.el.loadingOverlay.classList.toggle('hidden', !visible);
    const box = this.el.loadingOverlay.querySelector('.loading-box');
    if (box) box.textContent = text;
  }

  renderStartScreen(saveData, selectedLayerId) {
    this.el.startBest.textContent = String(saveData.bestScore || 0);
    this.el.startRounds.textContent = String(saveData.totalRoundsCleared || 0);

    this.el.layerSelector.innerHTML = '';
    for (const layer of LAYERS) {
      const unlocked = layer.id <= (saveData.unlockedLayer || 1);
      const selected = layer.id === selectedLayerId;
      const best = saveData.layerBest?.[layer.id] || 0;
      const stars = saveData.layerStars?.[layer.id] || 0;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `layer-card${selected ? ' selected' : ''}${unlocked ? '' : ' locked'}`;
      btn.dataset.layerId = String(layer.id);

      const starHtml = [1, 2, 3]
        .map((n) => `<img src="${n <= stars ? 'assets/core/ui/star.png' : 'assets/core/ui/star_outline.png'}" alt="">`)
        .join('');

      btn.innerHTML = `
        <div class="layer-card-top">
          <strong>L${layer.id} · ${layer.name}</strong>
          <img src="assets/core/icons/${unlocked ? 'unlocked.png' : 'locked.png'}" alt="">
        </div>
        <div class="layer-card-sub">${layer.subtitle}</div>
        <div class="layer-card-meta">
          <span>${unlocked ? `最高 ${best}` : `通关 L${layer.id - 1} 解锁`}</span>
          <span class="mini-stars">${starHtml}</span>
        </div>
      `;

      btn.addEventListener('click', () => {
        if (!unlocked) {
          this.cb.onLockedLayerClick(layer.id);
          return;
        }
        this.cb.onSelectLayer(layer.id);
      });
      this.el.layerSelector.appendChild(btn);
    }
  }

  renderBuildDock(engine, activeTool) {
    const layerId = engine.layer?.id || 1;
    this.el.orgTools.innerHTML = '';
    this.el.conduitTools.innerHTML = '';

    ORGANISM_ORDER.forEach((id, idx) => {
      const spec = ORGANISMS[id];
      const unlocked = spec.unlockLayer <= layerId;
      const cost = engine.getBuildCost('organism', id);
      const canAfford = engine.spores >= cost;
      const isSelected = activeTool?.kind === 'organism' && activeTool.id === id;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.toolKind = 'organism';
      btn.dataset.toolId = id;
      btn.className = `tool-btn${isSelected ? ' selected' : ''}${unlocked ? '' : ' locked'}${!canAfford && unlocked ? ' unaffordable' : ''}`;
      const spriteUrl = unlocked
        ? (this.assets.getImageUrl(spec.frames[0]) || 'assets/core/sprites/meta_biomat.png')
        : 'assets/core/icons/locked.png';

      btn.innerHTML = `
        <img class="tool-icon pixel" src="${spriteUrl}" alt="${spec.name}">
        <div class="tool-meta">
          <span class="tool-name">${idx + 1}.${spec.name}</span>
          <span class="tool-sub">${unlocked ? spec.shortRule : `L${spec.unlockLayer} 解锁`}</span>
          <span class="tool-cost">${unlocked ? `${cost} 孢子` : '未解锁'}</span>
        </div>
      `;
      btn.addEventListener('click', () => {
        if (!unlocked) {
          this.showToast(`「${spec.name}」将在第 ${spec.unlockLayer} 热泉层解锁`);
          return;
        }
        this.cb.onSelectTool({ kind: 'organism', id });
      });
      this.el.orgTools.appendChild(btn);
    });

    CONDUIT_ORDER.forEach((id) => {
      const spec = CONDUITS[id];
      const cost = engine.getBuildCost('conduit', id);
      const canAfford = engine.spores >= cost;
      const isSelected = activeTool?.kind === 'conduit' && activeTool.id === id;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.toolKind = 'conduit';
      btn.dataset.toolId = id;
      btn.className = `tool-btn${isSelected ? ' selected' : ''}${!canAfford ? ' unaffordable' : ''}`;
      const spriteUrl = this.assets.getImageUrl(spec.sprite);

      btn.innerHTML = `
        <img class="tool-icon" src="${spriteUrl}" alt="${spec.name}">
        <div class="tool-meta">
          <span class="tool-name">${spec.name}</span>
          <span class="tool-sub">${spec.shortRule}</span>
          <span class="tool-cost">${cost} 孢子</span>
        </div>
      `;
      btn.addEventListener('click', () => this.cb.onSelectTool({ kind: 'conduit', id }));
      this.el.conduitTools.appendChild(btn);
    });

    // 拆除回收工具
    const delSelected = activeTool?.kind === 'demolish';
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.dataset.toolKind = 'demolish';
    delBtn.className = `tool-btn demolish-btn${delSelected ? ' selected' : ''}`;
    delBtn.innerHTML = `
      <img class="tool-icon" src="assets/core/icons/trashcan.png" alt="拆除">
      <div class="tool-meta">
        <span class="tool-name">拆除回收</span>
        <span class="tool-sub">返还 80% 孢子</span>
        <span class="tool-cost">免费</span>
      </div>
    `;
    delBtn.addEventListener('click', () => this.cb.onSelectTool({ kind: 'demolish', id: 'demolish' }));
    this.el.conduitTools.appendChild(delBtn);
  }

  updateHud(engine, speedMult) {
    if (!engine?.layer) return;
    this.el.hudLayerName.textContent = engine.layer.name;
    this.el.hudRound.textContent = `${engine.roundIndex + 1} / ${engine.layer.rounds.length}`;

    const yld = Math.floor(engine.roundYield);
    const quota = engine.roundQuota;
    const pct = Math.min(100, Math.round((yld / Math.max(1, quota)) * 100));
    this.el.hudQuota.textContent = `${yld} / ${quota}`;
    this.el.hudQuotaBar.style.width = `${pct}%`;

    this.el.hudTimer.textContent = `${engine.roundTimeLeft.toFixed(1)}s`;
    const timerPill = this.el.hudTimer.closest('.hud-pill');
    if (timerPill) {
      timerPill.classList.toggle('urgent', engine.roundTimeLeft <= 10 && yld < quota);
    }

    this.el.hudSpores.textContent = String(Math.floor(engine.spores));
    this.el.hudChain.textContent = `${engine.stats.maxChainDepth}阶 ×${engine.stats.chainMultiplier.toFixed(2)}`;
    this.el.hudRate.textContent = `+${engine.stats.yieldPerTick}/拍`;
    this.el.hudScore.textContent = String(Math.floor(engine.totalScore));

    // 数值跳动反馈：增量变化时给对应 HUD 模块一个短促放大
    const nextHud = {
      spores: Math.floor(engine.spores),
      score: Math.floor(engine.totalScore),
      chain: `${engine.stats.maxChainDepth}:${engine.stats.chainMultiplier}`,
      quotaPct: pct,
    };
    if (this._lastHud.spores !== null && nextHud.spores > this._lastHud.spores) {
      this._bump(this.el.hudSpores.closest('.hud-pill'));
    }
    if (this._lastHud.score !== null && nextHud.score > this._lastHud.score) {
      this._bump(this.el.hudScore.closest('.hud-pill'));
    }
    if (this._lastHud.chain !== null && nextHud.chain !== this._lastHud.chain) {
      this._bump(this.el.hudChain.closest('.hud-pill'));
    }
    if (this._lastHud.quotaPct !== null && pct > this._lastHud.quotaPct) {
      this._bump(this.el.hudQuotaBar.closest('.quota-metric'));
    }
    this._lastHud = nextHud;

    // 地热脉动冷却状态
    if (engine.surgeCooldown > 0.05) {
      this.el.btnSurge.disabled = true;
      this.el.surgeLabel.textContent = `${Math.ceil(engine.surgeCooldown)}s`;
    } else {
      this.el.btnSurge.disabled = false;
      this.el.surgeLabel.textContent = '脉动';
    }

    this.el.speedLabel.textContent = `${speedMult}×`;
    this.el.btnSpeed.classList.toggle('active-toggle', speedMult > 1);

    // 实时刷新按钮可负担状态
    this.el.orgTools.querySelectorAll('.tool-btn').forEach((btn) => {
      if (btn.classList.contains('locked')) return;
      const cost = engine.getBuildCost('organism', btn.dataset.toolId);
      btn.classList.toggle('unaffordable', engine.spores < cost);
    });
    this.el.conduitTools.querySelectorAll('.tool-btn').forEach((btn) => {
      if (btn.dataset.toolKind !== 'conduit') return;
      const cost = engine.getBuildCost('conduit', btn.dataset.toolId);
      btn.classList.toggle('unaffordable', engine.spores < cost);
    });
  }

  renderRelicBar(relics) {
    this.el.relicBar.innerHTML = '';
    for (const r of relics) {
      const chip = document.createElement('span');
      chip.className = 'relic-chip';
      chip.title = `${r.name}：${r.desc}`;
      const iconUrl = this.assets.getImageUrl(r.icon) || 'assets/core/icons/star.png';
      chip.innerHTML = `<img src="${iconUrl}" alt=""><span>${r.name}</span>`;
      this.el.relicBar.appendChild(chip);
    }
  }

  setInspector(badge, message) {
    this.el.inspectorBadge.textContent = badge;
    this.el.inspectorMsg.textContent = message;
  }

  updateMuteIcons(muted) {
    const src = muted ? 'assets/core/icons/audioOff.png' : 'assets/core/icons/audioOn.png';
    this.el.btnMute.querySelector('img').src = src;
    this.el.btnStartMute.querySelector('img').src = src;
    this.el.btnMute.classList.toggle('active-toggle', muted);
    this.el.btnStartMute.classList.toggle('active-toggle', muted);
  }

  showToast(msg) {
    this.el.toastBanner.textContent = msg;
    this.el.toastBanner.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.el.toastBanner.classList.remove('show');
    }, 2400);
  }

  showRelicModal(visible, roundInfo = null, choices = []) {
    this.el.modalRelic.classList.toggle('hidden', !visible);
    if (!visible) return;
    this._relicPicked = false;
    if (roundInfo) {
      this.el.relicModalSub.textContent = `已完成「${roundInfo.name}」（时间奖励 +${roundInfo.timeBonus} 分）！选一块石板进入下一回合。`;
    }
    this.el.relicChoices.innerHTML = '';
    for (const relic of choices) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'relic-card';
      card.dataset.relicId = relic.id;
      const iconUrl = this.assets.getImageUrl(relic.icon) || 'assets/core/icons/star.png';
      card.innerHTML = `
        <img src="${iconUrl}" alt="">
        <span class="relic-tag">${relic.tag}</span>
        <strong>${relic.name}</strong>
        <p>${relic.desc}</p>
      `;
      card.addEventListener('click', () => {
        if (this._relicPicked) return;
        this._relicPicked = true;
        this.el.relicChoices.querySelectorAll('.relic-card').forEach((c) => {
          c.disabled = true;
          c.classList.add('picked');
        });
        this.cb.onPickRelic(relic.id);
      });
      this.el.relicChoices.appendChild(card);
    }
  }

  showPause(visible, reasonText = '生态代谢与倒计时已冻结。') {
    this.el.modalPause.classList.toggle('hidden', !visible);
    if (visible) {
      this.el.pauseReason.textContent = reasonText;
    }
  }

  showGuide(visible) {
    this.el.modalGuide.classList.toggle('hidden', !visible);
  }

  renderResultScreen({ victory, layer, score, bestScore, isNewBest, roundsCleared, maxChain, stars, reason, hasNextLayer }) {
    this.el.resultBadge.textContent = victory ? (isNewBest ? '热泉突破 · 新纪录' : '热泉层突破') : '生态崩溃 · 失败';
    this.el.resultBadge.classList.toggle('fail', !victory);
    this.el.resultTitle.textContent = victory ? `${layer.name} 征服成功！` : `${layer.name} 配额未达标`;
    this.el.resultDesc.textContent = reason;

    this.el.resultStars.innerHTML = [1, 2, 3]
      .map(
        (n) =>
          `<img class="star-pop" style="--i:${n}" src="${n <= stars ? 'assets/core/ui/star.png' : 'assets/core/ui/star_outline.png'}" alt="">`
      )
      .join('');

    this.el.resScore.textContent = '0';
    this.el.resBest.textContent = String(Math.floor(bestScore));
    this.el.resRounds.textContent = `${roundsCleared} / ${layer.rounds.length}`;
    this.el.resChain.textContent = `${maxChain} 阶`;

    this.el.btnResultNext.classList.toggle('hidden', !(victory && hasNextLayer));
    this.setScreen('result');

    // 结算视觉状态：胜利金光 / 失败红潮
    this.el.resultShell.classList.remove('victory', 'defeat', 'new-best');
    this.el.resultShell.classList.add(victory ? 'victory' : 'defeat');
    if (isNewBest) this.el.resultShell.classList.add('new-best');
    this._spawnResultParticles(victory);
    this._countUp(this.el.resScore, Math.floor(score), 720);
    if (!victory) {
      this.flash('red');
      this.el.resultShell.classList.remove('defeat-shake');
      void this.el.resultShell.offsetWidth;
      this.el.resultShell.classList.add('defeat-shake');
    } else {
      this.flash('gold');
    }
  }

  /** HUD 数字短促放大 */
  _bump(el) {
    if (!el) return;
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  setFps(fps) {
    if (!this.el.hudFps) return;
    this.el.hudFps.textContent = `${fps}`;
    this.el.hudFps.classList.toggle('low', fps < 45);
    this.el.hudFps.classList.toggle('mid', fps >= 45 && fps < 55);
  }

  /** 全屏闪光：gold 胜利 / red 失败 / teal 节拍 */
  flash(kind = 'gold') {
    const el = this.el.fxFlash;
    if (!el) return;
    el.className = `fx-flash flash-${kind}`;
    void el.offsetWidth;
    el.classList.add('on');
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => el.classList.remove('on'), 520);
  }

  /** 连携达成横幅 */
  showChainBanner(depth, multiplier) {
    const el = this.el.chainBanner;
    if (!el) return;
    el.innerHTML = `<strong>${depth} 阶食物链</strong><span>全局产能 ×${multiplier.toFixed(2)}</span>`;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  /** 长按 / 点击查看地块卡片 */
  showTileTip(info, clientX, clientY) {
    const el = this.el.tileTip;
    if (!el || !info) return;
    el.innerHTML = `<div class="tip-head"><span class="tip-badge" style="--tip-color:${info.color}">${info.badge}</span><strong>${info.title}</strong></div><p>${info.desc}</p>`;
    const stage = el.parentElement.getBoundingClientRect();
    const x = Math.min(Math.max(8, clientX - stage.left), Math.max(8, stage.width - 228));
    const y = Math.min(Math.max(8, clientY - stage.top - 70), Math.max(8, stage.height - 110));
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.classList.add('show');
    clearTimeout(this.tipTimer);
    this.tipTimer = setTimeout(() => this.hideTileTip(), 3200);
  }

  hideTileTip() {
    this.el.tileTip?.classList.remove('show');
    clearTimeout(this.tipTimer);
  }

  showCoach(visible, { step = 1, text = '', x = 0, y = 0, onSurge = false } = {}) {
    const layer = this.el.coachLayer;
    if (!layer) return;
    layer.classList.toggle('hidden', !visible);
    if (!visible) return;
    this.el.coachStep.textContent = step === 3 ? '最后一步' : `第 ${step} 步 / 3`;
    this.el.coachText.textContent = text;
    this.el.coachMark.classList.toggle('on-surge', onSurge);
    this.el.coachMark.style.left = `${x}px`;
    this.el.coachMark.style.top = `${y}px`;
    const bubbleX = Math.min(Math.max(10, x - 110), window.innerWidth - 240);
    const bh = this.el.coachBubble.offsetHeight || 132;
    let bubbleY = y + 62;
    if (bubbleY + bh > window.innerHeight - 8) bubbleY = y - bh - 24;
    bubbleY = Math.min(Math.max(8, bubbleY), window.innerHeight - bh - 8);
    this.el.coachBubble.style.left = `${bubbleX}px`;
    this.el.coachBubble.style.top = `${bubbleY}px`;
  }

  hideCoach() {
    this.el.coachLayer?.classList.add('hidden');
  }

  _countUp(el, target, duration) {
    if (this.countRaf) cancelAnimationFrame(this.countRaf);
    const start = performance.now();
    const tick = (now) => {
      const k = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - k, 3);
      el.textContent = String(Math.round(target * eased));
      if (k < 1) this.countRaf = requestAnimationFrame(tick);
    };
    this.countRaf = requestAnimationFrame(tick);
  }

  _spawnResultParticles(victory) {
    const layer = this.el.resultFx;
    if (!layer) return;
    layer.innerHTML = '';
    const colors = victory
      ? ['#fbbf24', '#5eead4', '#38bdf8', '#c084fc', '#fde68a']
      : ['#fb7185', '#f97316', '#94a3b8', '#fecaca'];
    const count = window.innerWidth < 480 ? 20 : 32;
    for (let i = 0; i < count; i++) {
      const p = document.createElement('span');
      p.className = 'res-particle';
      p.style.setProperty('--px', `${(Math.random() - 0.5) * 320}px`);
      p.style.setProperty('--py', `${-80 - Math.random() * 260}px`);
      p.style.setProperty('--pd', `${0.7 + Math.random() * 0.9}s`);
      p.style.setProperty('--pc', colors[i % colors.length]);
      p.style.left = `${45 + Math.random() * 10}%`;
      p.style.top = `${45 + Math.random() * 10}%`;
      layer.appendChild(p);
    }
  }
}
