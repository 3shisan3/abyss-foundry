/**
 * 深渊热泉 — 生态代谢链模拟引擎（食物链即生产链）
 * 负责网格状态、连通性 BFS、多阶食物链传播、遗物增益、代谢包流动与节拍结算。
 */

import { ORGANISMS, METABOLITES, getChainMultiplier } from '../data/organisms.js';
import { CONDUITS, RELICS } from '../data/conduits.js';

const DIRS = [
  { dx: 1, dy: 0 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: 0, dy: -1 },
];

export class MetabolismEngine {
  constructor() {
    this.layer = null;
    this.cols = 7;
    this.rows = 5;
    this.grid = [];
    this.links = [];
    this.packets = [];
    this.popups = [];
    this.ripples = [];
    this.metabFx = [];
    this.relics = [];
    this.relicEffects = this._emptyEffects();

    // 运行期数值
    this.roundIndex = 0; // 0..4
    this.spores = 120;
    this.roundYield = 0;
    this.roundQuota = 240;
    this.roundTimeLeft = 50;
    this.roundDuration = 50;
    this.totalScore = 0;
    this.maxChainEver = 0;
    this.totalBuilt = 0;
    this.roundsCleared = 0;

    // 实时网络统计
    this.stats = {
      yieldPerTick: 0,
      sporesPerTick: 4,
      maxChainDepth: 0,
      chainMultiplier: 1.0,
      activeOrganisms: 0,
      starvedOrganisms: 0,
      totalOrganisms: 0,
      tickInterval: 1.0,
    };

    this.tickAccum = 0;
    this.surgeCooldown = 0;
    this.surgeMaxCooldown = 8;
    this.simTime = 0;
  }

  _emptyEffects() {
    return {
      tier1YieldMult: 0,
      tier1SporeAdd: 0,
      midYieldMult: 0,
      extraConsumers: 0,
      chain3GlobalBonus: 0,
      conduitBoostMult: 1.0,
      pipeDiscount: 0,
      roundSporeBonus: 0,
      tickRateBonus: 0,
      extraRoundTime: 0,
      apexYieldMult: 0,
      apexDiscount: 0,
      perCrabGlobalBonus: 0,
    };
  }

  initLayer(layerConfig) {
    this.layer = layerConfig;
    this.cols = layerConfig.cols;
    this.rows = layerConfig.rows;
    this.grid = [];
    this.links = [];
    this.packets = [];
    this.popups = [];
    this.ripples = [];
    this.metabFx = [];
    this.relics = [];
    this.relicEffects = this._emptyEffects();

    for (let y = 0; y < this.rows; y++) {
      const row = [];
      for (let x = 0; x < this.cols; x++) {
        row.push({
          x,
          y,
          terrain: 'empty',
          ventPower: 1.0,
          socketBonus: 0,
          socketLabel: '',
          rockVariant: (x * 7 + y * 13) % 2,
          entity: null,
        });
      }
      this.grid.push(row);
    }

    for (const v of layerConfig.vents) {
      const cell = this.getCell(v.x, v.y);
      if (cell) {
        cell.terrain = 'vent';
        cell.ventPower = v.power ?? 1.0;
      }
    }
    for (const r of layerConfig.rocks) {
      const cell = this.getCell(r.x, r.y);
      if (cell && cell.terrain === 'empty') {
        cell.terrain = 'rock';
      }
    }
    for (const s of layerConfig.relicSockets || []) {
      const cell = this.getCell(s.x, s.y);
      if (cell && cell.terrain === 'empty') {
        cell.terrain = 'relic_socket';
        cell.socketBonus = s.bonus ?? 0.35;
        cell.socketLabel = s.label || '富矿石板';
      }
    }

    this.spores = layerConfig.startSpores;
    this.totalScore = 0;
    this.maxChainEver = 0;
    this.totalBuilt = 0;
    this.roundsCleared = 0;
    this.surgeCooldown = 0;
    this.tickAccum = 0;
    this.simTime = 0;

    this.startRound(0);
    this.recalculateNetwork();
  }

  startRound(index) {
    this.roundIndex = index;
    const cfg = this.layer.rounds[index];
    this.roundYield = 0;
    this.roundQuota = cfg.quota;
    this.roundDuration = cfg.time + this.relicEffects.extraRoundTime;
    this.roundTimeLeft = this.roundDuration;
    this.tickAccum = 0;
    if (index > 0) {
      this.spores += cfg.grantSpores + this.relicEffects.roundSporeBonus;
    }
    this.recalculateNetwork();
  }

  getCurrentRoundConfig() {
    return this.layer?.rounds[this.roundIndex] || null;
  }

  getCell(x, y) {
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return null;
    return this.grid[y][x];
  }

  getBuildCost(kind, id) {
    if (kind === 'organism') {
      const spec = ORGANISMS[id];
      if (!spec) return 9999;
      let cost = spec.cost;
      if ((id === 'squid' || id === 'manta') && this.relicEffects.apexDiscount > 0) {
        cost = Math.round(cost * (1 - this.relicEffects.apexDiscount));
      }
      return Math.max(5, cost);
    }
    if (kind === 'conduit') {
      const spec = CONDUITS[id];
      if (!spec) return 9999;
      let cost = spec.cost;
      if (this.relicEffects.pipeDiscount > 0) {
        cost = Math.round(cost * (1 - this.relicEffects.pipeDiscount));
      }
      return Math.max(4, cost);
    }
    return 0;
  }

  canPlace(x, y, tool) {
    const cell = this.getCell(x, y);
    if (!cell || !tool) return { ok: false, reason: '无效地块' };

    if (tool.kind === 'demolish') {
      if (!cell.entity) return { ok: false, reason: '此处没有可拆除的生物或部件' };
      return { ok: true, reason: '拆除并返还 80% 孢子' };
    }

    if (cell.terrain === 'vent') {
      return { ok: false, reason: '热泉喷口不可覆盖，请在旁侧布置生物或导管' };
    }
    if (cell.entity) {
      return { ok: false, reason: '该格已有建筑，请先拆除' };
    }

    const cost = this.getBuildCost(tool.kind, tool.id);
    if (this.spores < cost) {
      return { ok: false, reason: `生物孢子不足（需要 ${cost}）` };
    }

    if (tool.kind === 'conduit') {
      const spec = CONDUITS[tool.id];
      if (!spec) return { ok: false, reason: '未知部件' };
      if (cell.terrain === 'rock' && !spec.canBridgeRock) {
        return { ok: false, reason: '岩脊地形仅可架设「催化浓缩阀」跨障导流' };
      }
      return { ok: true, cost };
    }

    if (tool.kind === 'organism') {
      const spec = ORGANISMS[tool.id];
      if (!spec) return { ok: false, reason: '未知生物' };
      if (cell.terrain === 'rock') {
        return { ok: false, reason: '岩脊上无法寄生生物' };
      }
      return { ok: true, cost };
    }

    return { ok: false, reason: '无效操作' };
  }

  applyTool(x, y, tool, opts = {}) {
    const check = this.canPlace(x, y, tool);
    if (!check.ok) return { ok: false, reason: check.reason };

    const cell = this.getCell(x, y);
    if (tool.kind === 'demolish') {
      const refund = Math.round((cell.entity.costPaid || 0) * 0.8);
      cell.entity = null;
      this.spores += refund;
      this._addPopup(x, y, `+${refund} 孢子`, '#94a3b8');
      this._addRipple(x, y, '#94a3b8');
      if (!opts.deferRecalc) this.recalculateNetwork();
      return { ok: true, action: 'demolish', refund };
    }

    const cost = check.cost;
    this.spores -= cost;
    this.totalBuilt += 1;

    if (tool.kind === 'organism') {
      cell.entity = {
        kind: 'organism',
        id: tool.id,
        costPaid: cost,
        pulseAnim: 1.0,
        status: 'starved',
        chainTier: 0,
        effectiveYield: 0,
        effectiveSpores: 0,
        feedCount: 0,
        ventPower: 1.0,
        auraMult: 1.0,
        passMult: 1.0,
        sourceName: '',
      };
      this._addRipple(x, y, ORGANISMS[tool.id].accent);
    } else if (tool.kind === 'conduit') {
      cell.entity = {
        kind: 'conduit',
        id: tool.id,
        costPaid: cost,
        pulseAnim: 0.8,
        activeFlowCount: 0,
      };
      this._addRipple(x, y, CONDUITS[tool.id].accent);
    }

    if (!opts.deferRecalc) this.recalculateNetwork();
    return {
      ok: true,
      action: tool.kind,
      id: tool.id,
      cost,
      activeNow: cell.entity?.status === 'active',
      chainDepth: this.stats.maxChainDepth,
      chainMultiplier: this.stats.chainMultiplier,
    };
  }

  getRelicChoices(count = 3) {
    const owned = new Set(this.relics.map((r) => r.id));
    const pool = RELICS.filter((r) => !owned.has(r.id) || r.id === 'spore_bloom' || r.id === 'vent_fissure');
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, Math.min(count, shuffled.length));
  }

  applyRelic(relicId) {
    const relic = RELICS.find((r) => r.id === relicId);
    if (!relic) return null;
    this.relics.push(relic);

    const ef = relic.effect || {};
    if (ef.tier1YieldMult) this.relicEffects.tier1YieldMult += ef.tier1YieldMult;
    if (ef.tier1SporeAdd) this.relicEffects.tier1SporeAdd += ef.tier1SporeAdd;
    if (ef.midYieldMult) this.relicEffects.midYieldMult += ef.midYieldMult;
    if (ef.extraConsumers) this.relicEffects.extraConsumers += ef.extraConsumers;
    if (ef.chain3GlobalBonus) this.relicEffects.chain3GlobalBonus += ef.chain3GlobalBonus;
    if (ef.conduitBoostMult) this.relicEffects.conduitBoostMult *= ef.conduitBoostMult;
    if (ef.pipeDiscount) this.relicEffects.pipeDiscount = Math.min(0.65, this.relicEffects.pipeDiscount + ef.pipeDiscount);
    if (ef.instantSpores) this.spores += ef.instantSpores;
    if (ef.roundSporeBonus) this.relicEffects.roundSporeBonus += ef.roundSporeBonus;
    if (ef.tickRateBonus) this.relicEffects.tickRateBonus += ef.tickRateBonus;
    if (ef.extraRoundTime) this.relicEffects.extraRoundTime += ef.extraRoundTime;
    if (ef.apexYieldMult) this.relicEffects.apexYieldMult += ef.apexYieldMult;
    if (ef.apexDiscount) this.relicEffects.apexDiscount = Math.min(0.5, this.relicEffects.apexDiscount + ef.apexDiscount);
    if (ef.perCrabGlobalBonus) this.relicEffects.perCrabGlobalBonus += ef.perCrabGlobalBonus;

    if (ef.addVent) {
      const empties = [];
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.grid[y][x];
          if (c.terrain === 'empty' && !c.entity) empties.push(c);
        }
      }
      if (empties.length > 0) {
        const pick = empties[Math.floor(Math.random() * empties.length)];
        pick.terrain = 'vent';
        pick.ventPower = 1.25;
        this._addRipple(pick.x, pick.y, '#fbbf24');
        this._addPopup(pick.x, pick.y, '新热泉开启!', '#fbbf24');
      }
    }

    this.recalculateNetwork();
    return relic;
  }

  /**
   * 从 (sx, sy) 出发通过四邻或导管网络寻找可达目标格，保留最短/最高催化倍率路径
   */
  _findReachableTargets(sx, sy) {
    const results = new Map(); // "x,y" -> { path, passMult, dist }
    const visitedConduit = new Map();
    const queue = [{ x: sx, y: sy, path: [{ x: sx, y: sy }], passMult: 1.0, dist: 0 }];
    visitedConduit.set(`${sx},${sy}`, 0);

    while (queue.length > 0) {
      const cur = queue.shift();
      for (const { dx, dy } of DIRS) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const cell = this.getCell(nx, ny);
        if (!cell) continue;
        if (nx === sx && ny === sy) continue;

        const key = `${nx},${ny}`;
        const nextDist = cur.dist + 1;
        const nextPath = [...cur.path, { x: nx, y: ny }];

        if (cell.entity && cell.entity.kind === 'conduit') {
          const cspec = CONDUITS[cell.entity.id];
          const rawBonus = (cspec.passThroughMultiplier - 1) * this.relicEffects.conduitBoostMult;
          const nextMult = Math.min(2.6, cur.passMult * (1 + rawBonus));
          const prevDist = visitedConduit.get(key);
          if (prevDist === undefined || nextDist < prevDist) {
            visitedConduit.set(key, nextDist);
            queue.push({ x: nx, y: ny, path: nextPath, passMult: nextMult, dist: nextDist });
          }
        } else if (cell.entity && cell.entity.kind === 'organism') {
          const prev = results.get(key);
          if (!prev || nextMultBetter(cur.passMult, nextDist, prev.passMult, prev.dist)) {
            results.set(key, { path: nextPath, passMult: cur.passMult, dist: nextDist });
          }
        }
      }
    }
    return results;
  }

  recalculateNetwork() {
    this.links = [];
    const organisms = [];
    const vents = [];
    const conduits = [];

    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const cell = this.grid[y][x];
        if (cell.terrain === 'vent') vents.push(cell);
        if (cell.entity?.kind === 'organism') {
          cell.entity.status = 'starved';
          cell.entity.chainTier = 0;
          cell.entity.effectiveYield = 0;
          cell.entity.effectiveSpores = 0;
          cell.entity.feedCount = 0;
          cell.entity.ventPower = 1.0;
          cell.entity.passMult = 1.0;
          cell.entity.auraMult = 1.0;
          cell.entity.sourceName = '';
          organisms.push(cell);
        } else if (cell.entity?.kind === 'conduit') {
          cell.entity.activeFlowCount = 0;
          conduits.push(cell);
        }
      }
    }

    // 1. 热泉口直接供给所有需求 h2s 的生物（硫菌管虫 / 熔岩蠕虫）
    for (const v of vents) {
      const targets = this._findReachableTargets(v.x, v.y);
      for (const [key, info] of targets.entries()) {
        const [tx, ty] = key.split(',').map(Number);
        const target = this.getCell(tx, ty);
        const spec = ORGANISMS[target.entity.id];
        if (spec.input !== 'h2s') continue;

        const candidateScore = (v.ventPower || 1.0) * info.passMult;
        const currentScore = target.entity.status === 'active'
          ? target.entity.ventPower * target.entity.passMult
          : -1;

        if (candidateScore > currentScore) {
          target.entity.status = 'active';
          target.entity.chainTier = spec.id === 'worm' ? 2 : 1;
          target.entity.ventPower = v.ventPower || 1.0;
          target.entity.passMult = info.passMult;
          target.entity.sourceName = '热泉口';
          target.entity._link = {
            fromX: v.x,
            fromY: v.y,
            toX: tx,
            toY: ty,
            path: info.path,
            metabolite: 'h2s',
          };
        }
      }
    }

    // 2. 多轮食物链代谢传播：高阶生物寻找已激活且产出匹配的上游生物
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      const activeProducers = organisms
        .filter((c) => c.entity.status === 'active')
        .sort((a, b) => a.entity.chainTier - b.entity.chainTier);

      for (const prod of activeProducers) {
        const pSpec = ORGANISMS[prod.entity.id];
        if (!pSpec.output) continue;
        // 避免冥鳐自循环
        if (pSpec.id === 'manta') continue;

        const targets = this._findReachableTargets(prod.x, prod.y);
        for (const [key, info] of targets.entries()) {
          const [tx, ty] = key.split(',').map(Number);
          const target = this.getCell(tx, ty);
          const cSpec = ORGANISMS[target.entity.id];
          if (cSpec.input !== pSpec.output) continue;
          if (prod.x === tx && prod.y === ty) continue;
          if (target.entity.status === 'active') continue;

          const cap = pSpec.maxConsumers + this.relicEffects.extraConsumers;
          const overloadFactor = prod.entity.feedCount < cap ? 1.0 : 0.65;
          prod.entity.feedCount += 1;

          target.entity.status = 'active';
          target.entity.chainTier = Math.min(5, Math.max(cSpec.tier, prod.entity.chainTier + 1));
          target.entity.ventPower = prod.entity.ventPower;
          target.entity.passMult = info.passMult * overloadFactor;
          target.entity.sourceName = pSpec.name;
          target.entity._link = {
            fromX: prod.x,
            fromY: prod.y,
            toX: tx,
            toY: ty,
            path: info.path,
            metabolite: cSpec.input,
          };
          changed = true;
        }
      }
      if (!changed) break;
    }

    // 3. 收集所有激活链路并标记导流中的导管
    for (const c of organisms) {
      if (c.entity.status === 'active' && c.entity._link) {
        this.links.push(c.entity._link);
        for (const pt of c.entity._link.path) {
          const pCell = this.getCell(pt.x, pt.y);
          if (pCell?.entity?.kind === 'conduit') {
            pCell.entity.activeFlowCount += 1;
          }
        }
      }
      delete c.entity._link;
    }

    // 4. 统计相邻增幅（增压泵 / 聚能槽 / 熔岩蠕虫 / 冥鳐 / 富矿石板）与遗物全局加成
    let maxDepth = 0;
    let activeCount = 0;
    let starvedCount = 0;
    let activeCrabs = 0;

    for (const c of organisms) {
      if (c.entity.status === 'active') {
        activeCount += 1;
        if (c.entity.chainTier > maxDepth) maxDepth = c.entity.chainTier;
        if (c.entity.id === 'crab') activeCrabs += 1;
      } else {
        starvedCount += 1;
      }
    }

    if (maxDepth > this.maxChainEver) this.maxChainEver = maxDepth;

    const chainMult = getChainMultiplier(maxDepth);
    let globalBonus = 1.0;
    if (maxDepth >= 3 && this.relicEffects.chain3GlobalBonus > 0) {
      globalBonus += this.relicEffects.chain3GlobalBonus;
    }
    if (activeCrabs > 0 && this.relicEffects.perCrabGlobalBonus > 0) {
      globalBonus += activeCrabs * this.relicEffects.perCrabGlobalBonus;
    }

    let totalYieldPerTick = 0;
    let totalSporesPerTick = 4; // 基础热泉自然孢子恢复

    for (const c of organisms) {
      if (c.entity.status !== 'active') continue;
      const spec = ORGANISMS[c.entity.id];

      // 邻接增益
      let auraBonus = 0;
      for (const { dx, dy } of DIRS) {
        const nb = this.getCell(c.x + dx, c.y + dy);
        if (!nb || !nb.entity) continue;
        if (nb.entity.kind === 'conduit') {
          const cspec = CONDUITS[nb.entity.id];
          if (cspec.neighborYieldBonus > 0) {
            auraBonus += cspec.neighborYieldBonus * this.relicEffects.conduitBoostMult;
          }
        } else if (nb.entity.kind === 'organism' && nb.entity.status === 'active') {
          const nspec = ORGANISMS[nb.entity.id];
          if (nspec.auraBoost) auraBonus += nspec.auraBoost;
        }
      }
      if (c.terrain === 'relic_socket' && c.socketBonus > 0) {
        auraBonus += c.socketBonus;
      }

      // 遗物分阶增益
      let relicTierMult = 1.0;
      let extraSpore = 0;
      if (spec.id === 'polyp' || spec.id === 'worm') {
        relicTierMult += this.relicEffects.tier1YieldMult;
        extraSpore += this.relicEffects.tier1SporeAdd;
      } else if (spec.id === 'hydra' || spec.id === 'crab') {
        relicTierMult += this.relicEffects.midYieldMult;
      } else if (spec.id === 'squid' || spec.id === 'manta') {
        relicTierMult += this.relicEffects.apexYieldMult;
      }

      const auraMult = 1 + auraBonus;
      c.entity.auraMult = auraMult;
      const effYield = Math.round(
        spec.baseYield * c.entity.ventPower * c.entity.passMult * auraMult * relicTierMult
      );
      const effSpores = Math.round((spec.baseSpores + extraSpore) * (1 + auraBonus * 0.35));

      c.entity.effectiveYield = effYield;
      c.entity.effectiveSpores = effSpores;
      totalYieldPerTick += effYield;
      totalSporesPerTick += effSpores;
    }

    // 热泉聚能槽额外孢子产出
    for (const cd of conduits) {
      const cspec = CONDUITS[cd.entity.id];
      if (cspec.sporeBonus) {
        // 至少有 1 个相邻运转生物才产出余热孢子
        const hasActiveNb = DIRS.some(({ dx, dy }) => {
          const nb = this.getCell(cd.x + dx, cd.y + dy);
          return nb?.entity?.kind === 'organism' && nb.entity.status === 'active';
        });
        if (hasActiveNb) {
          totalSporesPerTick += Math.round(cspec.sporeBonus * this.relicEffects.conduitBoostMult);
        }
      }
    }

    const finalYield = Math.round(totalYieldPerTick * chainMult * globalBonus);
    const tickInterval = Math.max(0.45, (this.layer?.baseTickInterval || 1.0) / (1 + this.relicEffects.tickRateBonus));

    this.stats = {
      yieldPerTick: finalYield,
      sporesPerTick: totalSporesPerTick,
      maxChainDepth: maxDepth,
      chainMultiplier: Number((chainMult * globalBonus).toFixed(2)),
      activeOrganisms: activeCount,
      starvedOrganisms: starvedCount,
      totalOrganisms: organisms.length,
      totalConduits: conduits.length,
      tickInterval,
    };
  }

  triggerSurge() {
    if (this.surgeCooldown > 0) return { ok: false };
    this.surgeCooldown = this.surgeMaxCooldown;
    const result = this._executeMetabolicTick(1.5, true);
    return { ok: true, ...result };
  }

  _executeMetabolicTick(mult = 1.0, isSurge = false) {
    const gainedYield = Math.round(this.stats.yieldPerTick * mult);
    const gainedSpores = Math.round(this.stats.sporesPerTick * mult);

    this.roundYield += gainedYield;
    this.totalScore += gainedYield;
    this.spores += gainedSpores;

    // 触发所有运转生物的代谢动画与数字浮窗
    let fxBudget = 16;
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const cell = this.grid[y][x];
        if (cell.entity?.kind === 'organism' && cell.entity.status === 'active') {
          cell.entity.pulseAnim = 1.0;
          const displayVal = Math.round(cell.entity.effectiveYield * this.stats.chainMultiplier * mult);
          if (displayVal > 0) {
            const spec = ORGANISMS[cell.entity.id];
            this._addPopup(x, y, `+${displayVal}`, isSurge ? '#fde047' : spec.accent);
          }
          if (isSurge) {
            this._addRipple(x, y, '#fde047');
          }
          // 真实代谢物精灵从生物头顶升起（限量，避免大场面刷爆粒子）
          if (fxBudget > 0 && this.metabFx.length < 64) {
            const outMeta = METABOLITES[ORGANISMS[cell.entity.id].output];
            this.metabFx.push({
              x: x + 0.25 + Math.random() * 0.5,
              y: y + 0.15,
              key: outMeta?.sprite || 'meta_biomat',
              life: 1.0,
              vy: 0.55 + Math.random() * 0.35,
            });
            fxBudget -= 1;
          }
        }
      }
    }

    // 沿食物链路径生成可视化的代谢物流动包
    for (const link of this.links) {
      if (this.packets.length > 90) break;
      this.packets.push({
        path: link.path,
        metabolite: link.metabolite,
        progress: 0,
        speed: isSurge ? 2.4 : 1.35,
      });
    }

    return { gainedYield, gainedSpores };
  }

  _addPopup(x, y, text, color) {
    if (this.popups.length > 48) this.popups.shift();
    this.popups.push({
      x,
      y,
      text,
      color,
      life: 1.0,
      vy: 0.75,
    });
  }

  _addRipple(x, y, color) {
    if (this.ripples.length > 28) this.ripples.shift();
    this.ripples.push({
      x,
      y,
      color,
      life: 1.0,
    });
  }

  /**
   * 推进模拟一帧，返回事件数组：'tick' | 'round_clear' | 'round_fail'
   */
  update(dt, speedMult = 1) {
    const scaledDt = dt * speedMult;
    this.simTime += scaledDt;
    const events = [];

    if (this.surgeCooldown > 0) {
      this.surgeCooldown = Math.max(0, this.surgeCooldown - scaledDt);
    }

    // 更新生物脉动动画
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const ent = this.grid[y][x].entity;
        if (ent && ent.pulseAnim > 0) {
          ent.pulseAnim = Math.max(0, ent.pulseAnim - dt * 2.4);
        }
      }
    }

    // 更新流动包
    for (let i = this.packets.length - 1; i >= 0; i--) {
      const p = this.packets[i];
      p.progress += scaledDt * p.speed;
      if (p.progress >= p.path.length - 1) {
        this.packets.splice(i, 1);
      }
    }

    // 更新浮字与波纹
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life -= dt * 1.1;
      if (pop.life <= 0) this.popups.splice(i, 1);
    }
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.life -= dt * 1.8;
      if (r.life <= 0) this.ripples.splice(i, 1);
    }
    for (let i = this.metabFx.length - 1; i >= 0; i--) {
      const f = this.metabFx[i];
      f.life -= dt * 1.25;
      f.y -= f.vy * dt;
      if (f.life <= 0) this.metabFx.splice(i, 1);
    }

    // 倒计时与代谢节拍
    this.roundTimeLeft = Math.max(0, this.roundTimeLeft - scaledDt);
    this.tickAccum += scaledDt;

    const interval = this.stats.tickInterval || 1.0;
    while (this.tickAccum >= interval) {
      this.tickAccum -= interval;
      const tickRes = this._executeMetabolicTick(1.0, false);
      events.push({ type: 'tick', ...tickRes });
    }

    // 判定回合达标
    if (this.roundYield >= this.roundQuota) {
      const timeBonus = Math.round(this.roundTimeLeft * 18 * this.layer.id);
      this.totalScore += timeBonus;
      this.roundsCleared += 1;
      events.push({ type: 'round_clear', timeBonus });
      return events;
    }

    // 判定回合超时失败
    if (this.roundTimeLeft <= 0 && this.roundYield < this.roundQuota) {
      events.push({ type: 'round_fail' });
    }

    return events;
  }

  getTileInfo(x, y) {
    const cell = this.getCell(x, y);
    if (!cell) return null;
    if (cell.terrain === 'vent') {
      return {
        title: `地热喷口 (热流倍率 ×${cell.ventPower.toFixed(2)})`,
        desc: '持续喷涌「地热硫流」。在上下左右放置硫菌管虫、熔岩蠕虫或生态导管即可引流。',
        badge: '热源',
        color: '#fbbf24',
      };
    }
    if (cell.entity?.kind === 'organism') {
      const spec = ORGANISMS[cell.entity.id];
      const inName = METABOLITES[spec.input]?.name || spec.input;
      const outName = METABOLITES[spec.output]?.name || spec.output;
      const active = cell.entity.status === 'active';
      return {
        title: `${spec.name}（${spec.tier} 阶生物）`,
        desc: active
          ? `运转中（原料来自${cell.entity.sourceName}）· 输出 ${outName} · +${Math.round(cell.entity.effectiveYield * this.stats.chainMultiplier)} 产能/拍 · +${cell.entity.effectiveSpores} 孢子/拍`
          : `缺料停机！需要邻接或用导管接入「${inName}」来源。`,
        badge: active ? '运转中' : '缺原料',
        color: active ? '#34d399' : '#f59e0b',
      };
    }
    if (cell.entity?.kind === 'conduit') {
      const spec = CONDUITS[cell.entity.id];
      return {
        title: spec.name,
        desc: `${spec.desc}（当前通过链路：${cell.entity.activeFlowCount} 条）`,
        badge: cell.entity.activeFlowCount > 0 ? '导流中' : '待连接',
        color: spec.accent,
      };
    }
    if (cell.terrain === 'rock') {
      return {
        title: '深海玄武岩脊',
        desc: '普通生物与导管无法建造；可使用「催化浓缩阀」直接架桥跨越并催化下游 +35%！',
        badge: '岩脊',
        color: '#94a3b8',
      };
    }
    if (cell.terrain === 'relic_socket') {
      return {
        title: cell.socketLabel || '富矿石板',
        desc: `在此处布置任意生物，其代谢产能额外 +${Math.round(cell.socketBonus * 100)}%。`,
        badge: '增幅地格',
        color: '#fbbf24',
      };
    }
    return {
      title: '深海沉积床',
      desc: '可铺设深海生物、生态导管或增压部件。串联多阶食物链可获得高额倍率！',
      badge: '空地',
      color: '#38bdf8',
    };
  }
}

function nextMultBetter(newMult, newDist, oldMult, oldDist) {
  if (Math.abs(newMult - oldMult) > 0.01) return newMult > oldMult;
  return newDist < oldDist;
}
