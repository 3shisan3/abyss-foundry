/**
 * 深渊热泉 — Canvas 2D 高清渲染器
 * 严格使用 assets/ 中真实 CC0 精灵图绘制生物、热泉、管道、地形、代谢物；
 * Canvas 程序化绘图仅用于深海背景氛围、光晕粒子、管道流光与浮字特效。
 */

import { ORGANISMS, METABOLITES } from '../data/organisms.js';
import { CONDUITS } from '../data/conduits.js';

export class CanvasRenderer {
  constructor(canvas, assetManager) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.assets = assetManager;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = 640;
    this.height = 420;
    this.tileSize = 64;
    this.offsetX = 0;
    this.offsetY = 0;

    this.hoverCell = null;
    this.selectedCell = null;

    // 屏幕反馈动效
    this.shakeTime = 0;
    this.shakeDuration = 0;
    this.shakeMag = 0;
    this.tickPulse = 0;
    this.chainFx = [];

    // 深海上升气泡粒子
    this.bubbles = Array.from({ length: 28 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 1.5 + Math.random() * 3.2,
      speed: 0.025 + Math.random() * 0.055,
      alpha: 0.12 + Math.random() * 0.25,
    }));
  }

  resize(engine) {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    if (!rect || rect.width < 10 || rect.height < 10) return;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.floor(rect.width);
    this.height = Math.floor(rect.height);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);

    const cols = engine?.cols || 7;
    const rows = engine?.rows || 5;
    const padX = 12;
    const padY = 12;
    const maxW = Math.max(120, this.width - padX * 2);
    const maxH = Math.max(120, this.height - padY * 2);

    this.tileSize = Math.floor(Math.min(maxW / cols, maxH / rows));
    this.tileSize = Math.max(24, Math.min(96, this.tileSize));

    const boardW = this.tileSize * cols;
    const boardH = this.tileSize * rows;
    this.offsetX = Math.floor((this.width - boardW) / 2);
    this.offsetY = Math.floor((this.height - boardH) / 2);
  }

  screenToGrid(clientX, clientY, engine) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left - this.offsetX;
    const y = clientY - rect.top - this.offsetY;
    const gx = Math.floor(x / this.tileSize);
    const gy = Math.floor(y / this.tileSize);
    if (gx < 0 || gy < 0 || gx >= engine.cols || gy >= engine.rows) return null;
    return { x: gx, y: gy };
  }

  /** 屏幕震动（失败、重击感） */
  shake(mag = 10, duration = 0.5) {
    this.shakeMag = Math.max(this.shakeMag, mag);
    this.shakeDuration = Math.max(this.shakeDuration, duration);
    this.shakeTime = this.shakeDuration;
  }

  /** 代谢节拍/结算脉冲，给棋盘描边加亮 */
  pulse(strength = 1) {
    this.tickPulse = Math.max(this.tickPulse, strength);
  }

  /** 连携达成时在棋盘上扩散的金色冲击环 */
  burst(x, y, color = '#fbbf24') {
    if (this.chainFx.length > 12) this.chainFx.shift();
    this.chainFx.push({ x, y, color, life: 1.0 });
  }

  render(engine, activeTool, dt) {
    const ctx = this.ctx;
    if (!engine?.layer) return;

    const theme = engine.layer.theme;
    const ts = this.tileSize;
    const ox = this.offsetX;
    const oy = this.offsetY;
    const t = engine.simTime;
    const fdt = dt > 0 ? dt : 1 / 60;

    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - fdt);
    if (this.tickPulse > 0) this.tickPulse = Math.max(0, this.tickPulse - fdt * 2.6);
    for (let i = this.chainFx.length - 1; i >= 0; i--) {
      this.chainFx[i].life -= fdt * 1.15;
      if (this.chainFx[i].life <= 0) this.chainFx.splice(i, 1);
    }

    const shakeK = this.shakeDuration > 0 ? this.shakeTime / this.shakeDuration : 0;
    const shakeX = shakeK > 0 ? Math.sin(t * 91) * this.shakeMag * shakeK : 0;
    const shakeY = shakeK > 0 ? Math.cos(t * 77) * this.shakeMag * 0.7 * shakeK : 0;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. 深海渐变背景 + 上升热泉气泡
    const bgGrad = ctx.createLinearGradient(0, 0, 0, this.height);
    bgGrad.addColorStop(0, theme.bgTop);
    bgGrad.addColorStop(1, theme.bgBottom);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    for (const b of this.bubbles) {
      b.y -= b.speed * (dt || 0.6);
      if (b.y < -0.05) {
        b.y = 1.05;
        b.x = Math.random();
      }
      const bx = b.x * this.width + Math.sin(t * 1.4 + b.r * 5) * 6;
      const by = b.y * this.height;
      ctx.beginPath();
      ctx.arc(bx, by, b.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(186, 230, 253, ${b.alpha})`;
      ctx.fill();
    }

    // 棋盘随震动偏移；背景保持稳定避免露边
    ctx.save();
    ctx.translate(shakeX, shakeY);

    // 2. 棋盘外框阴影
    const boardW = ts * engine.cols;
    const boardH = ts * engine.rows;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = 'rgba(2, 8, 16, 0.85)';
    ctx.fillRect(ox - 4, oy - 4, boardW + 8, boardH + 8);
    ctx.restore();

    // 3. 绘制海床地形格（真实 Kenney Retina Ground / Environment 贴图）
    const groundA = this.assets.getImage(theme.groundA);
    const groundB = this.assets.getImage(theme.groundB);
    const ventImg = this.assets.getImage(theme.ventSprite);
    const relicImg = this.assets.getImage(theme.relicSprite);
    const socketBase = this.assets.getImage('socket_base');

    for (let y = 0; y < engine.rows; y++) {
      for (let x = 0; x < engine.cols; x++) {
        const cell = engine.grid[y][x];
        const px = ox + x * ts;
        const py = oy + y * ts;

        const gImg = (x + y) % 2 === 0 ? groundA : groundB;
        if (gImg) {
          ctx.drawImage(gImg, px, py, ts, ts);
        }
        // 深海色罩统一层次感
        ctx.fillStyle = theme.tileTint;
        ctx.fillRect(px, py, ts, ts);

        // 细网格线
        ctx.strokeStyle = theme.gridLine;
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, ts - 1, ts - 1);

        // 富矿石板底座
        if (cell.terrain === 'relic_socket') {
          if (relicImg) {
            ctx.save();
            ctx.globalAlpha = 0.85;
            ctx.drawImage(relicImg, px + ts * 0.08, py + ts * 0.08, ts * 0.84, ts * 0.84);
            ctx.restore();
          }
          ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
          ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
        }

        // 岩脊障碍物
        if (cell.terrain === 'rock') {
          const rockKey = theme.rockSprites[cell.rockVariant % theme.rockSprites.length];
          const rockImg = this.assets.getImage(rockKey);
          if (rockImg) {
            ctx.drawImage(rockImg, px + ts * 0.06, py + ts * 0.06, ts * 0.88, ts * 0.88);
          }
        }

        // 地热喷口（呼吸光晕 + 真实热泉精灵）
        if (cell.terrain === 'vent') {
          const pulse = 0.65 + 0.35 * Math.sin(t * 3.2 + x + y);
          const rad = ctx.createRadialGradient(
            px + ts / 2, py + ts / 2, ts * 0.08,
            px + ts / 2, py + ts / 2, ts * 0.62
          );
          rad.addColorStop(0, theme.ventGlow);
          rad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = rad;
          ctx.fillRect(px - ts * 0.15, py - ts * 0.15, ts * 1.3, ts * 1.3);

          if (socketBase) {
            ctx.globalAlpha = 0.65;
            ctx.drawImage(socketBase, px + 3, py + 3, ts - 6, ts - 6);
            ctx.globalAlpha = 1;
          }
          if (ventImg) {
            const s = ts * (0.86 + pulse * 0.06);
            ctx.drawImage(ventImg, px + (ts - s) / 2, py + (ts - s) / 2, s, s);
          }
          // 硫流图标角标
          const h2sIcon = this.assets.getImage('gem_h2s');
          if (h2sIcon) {
            ctx.drawImage(h2sIcon, px + ts * 0.58, py + ts * 0.58, ts * 0.36, ts * 0.36);
          }
        }
      }
    }

    // 3.5 代谢节拍脉冲：棋盘外圈亮起再消退
    if (this.tickPulse > 0.01) {
      ctx.save();
      ctx.strokeStyle = `rgba(94, 234, 212, ${0.55 * this.tickPulse})`;
      ctx.shadowColor = 'rgba(45, 212, 191, 0.8)';
      ctx.shadowBlur = 18 * this.tickPulse;
      ctx.lineWidth = 3;
      ctx.strokeRect(ox - 2, oy - 2, boardW + 4, boardH + 4);
      ctx.restore();
    }

    // 4. 活跃食物链能量连线（底层柔和流光通道）
    for (const link of engine.links) {
      const meta = METABOLITES[link.metabolite];
      if (!meta || link.path.length < 2) continue;
      ctx.save();
      ctx.beginPath();
      link.path.forEach((pt, idx) => {
        const cx = ox + (pt.x + 0.5) * ts;
        const cy = oy + (pt.y + 0.5) * ts;
        if (idx === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      });
      ctx.strokeStyle = meta.glow;
      ctx.lineWidth = Math.max(4, ts * 0.14);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.strokeStyle = meta.color;
      ctx.lineWidth = Math.max(2, ts * 0.055);
      ctx.setLineDash([ts * 0.16, ts * 0.14]);
      ctx.lineDashOffset = -t * ts * 0.9;
      ctx.stroke();
      ctx.restore();
    }

    // 5. 绘制管道与热泉部件 + 深海生物（真实精灵 + 多帧动画）
    for (let y = 0; y < engine.rows; y++) {
      for (let x = 0; x < engine.cols; x++) {
        const cell = engine.grid[y][x];
        if (!cell.entity) continue;
        const px = ox + x * ts;
        const py = oy + y * ts;

        if (cell.entity.kind === 'conduit') {
          this._drawConduit(ctx, engine, cell, px, py, ts, t);
        } else if (cell.entity.kind === 'organism') {
          this._drawOrganism(ctx, cell, px, py, ts, t);
        }
      }
    }

    // 6. 绘制沿管道流动的代谢物结晶包（真实 Kenney 宝石/药瓶精灵）
    for (const pkt of engine.packets) {
      const idx = Math.floor(pkt.progress);
      const frac = pkt.progress - idx;
      const a = pkt.path[Math.min(idx, pkt.path.length - 1)];
      const b = pkt.path[Math.min(idx + 1, pkt.path.length - 1)];
      const cx = ox + (a.x + (b.x - a.x) * frac + 0.5) * ts;
      const cy = oy + (a.y + (b.y - a.y) * frac + 0.5) * ts;
      const meta = METABOLITES[pkt.metabolite];
      const gemImg = this.assets.getImage(meta?.gem || 'gem_h2s');

      ctx.save();
      ctx.shadowColor = meta?.color || '#38bdf8';
      ctx.shadowBlur = 10;
      const sz = ts * 0.34;
      if (gemImg) {
        ctx.drawImage(gemImg, cx - sz / 2, cy - sz / 2, sz, sz);
      }
      ctx.restore();
    }

    // 6.5 代谢产出：真实代谢物精灵从生物头顶缓缓升起
    for (const fx of engine.metabFx) {
      const img = this.assets.getImage(fx.key);
      if (!img) continue;
      const cx = ox + fx.x * ts;
      const cy = oy + fx.y * ts;
      const sz = ts * 0.26;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, fx.life * 1.6));
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, cx - sz / 2, cy - sz / 2, sz, sz);
      ctx.restore();
    }

    // 7. 放置/脉动波纹特效
    for (const r of engine.ripples) {
      const cx = ox + (r.x + 0.5) * ts;
      const cy = oy + (r.y + 0.5) * ts;
      const radius = ts * (0.2 + (1 - r.life) * 0.65);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = Math.max(0, r.life * 0.85);
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }

    // 7.5 连携达成冲击环（金色扩散 + 内圈闪光）
    for (const fx of this.chainFx) {
      const cx = ox + (fx.x + 0.5) * ts;
      const cy = oy + (fx.y + 0.5) * ts;
      const k = 1 - fx.life;
      ctx.save();
      ctx.globalAlpha = Math.max(0, fx.life);
      ctx.strokeStyle = fx.color;
      ctx.lineWidth = 4 * fx.life + 1;
      ctx.beginPath();
      ctx.arc(cx, cy, ts * (0.25 + k * 1.6), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = Math.max(0, fx.life * 0.35);
      ctx.fillStyle = fx.color;
      ctx.beginPath();
      ctx.arc(cx, cy, ts * (0.5 + k * 0.7), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 8. 悬停/选中高亮与建造预览
    const focus = this.hoverCell || this.selectedCell;
    if (focus) {
      const px = ox + focus.x * ts;
      const py = oy + focus.y * ts;
      const check = activeTool ? engine.canPlace(focus.x, focus.y, activeTool) : { ok: false };
      ctx.save();
      ctx.fillStyle = activeTool
        ? (check.ok ? 'rgba(52, 211, 153, 0.22)' : 'rgba(248, 113, 113, 0.22)')
        : 'rgba(56, 189, 248, 0.16)';
      ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);

      const retImg = this.assets.getImage('reticle');
      if (retImg) {
        ctx.drawImage(retImg, px + 2, py + 2, ts - 4, ts - 4);
      }
      ctx.restore();
    }

    // 9. 新手首回合提示：如果场上还没有任何生物，高亮第一个热泉旁边的最佳空位
    if (engine.roundIndex === 0 && engine.stats.totalOrganisms === 0) {
      const v0 = engine.layer.vents[0];
      if (v0) {
        const hintCell = engine.getCell(v0.x + 1, v0.y);
        if (hintCell && !hintCell.entity && hintCell.terrain !== 'rock') {
          const px = ox + hintCell.x * ts;
          const py = oy + hintCell.y * ts;
          const blink = 0.45 + 0.45 * Math.sin(t * 5);
          ctx.save();
          ctx.strokeStyle = `rgba(52, 211, 153, ${blink})`;
          ctx.lineWidth = 3;
          ctx.strokeRect(px + 4, py + 4, ts - 8, ts - 8);
          ctx.restore();
        }
      }
    }

    // 10. 浮动产能数字弹出
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.max(11, Math.floor(ts * 0.21))}px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
    for (const pop of engine.popups) {
      const cx = ox + (pop.x + 0.5) * ts;
      const cy = oy + (pop.y + 0.25 - (1 - pop.life) * 0.55) * ts;
      ctx.globalAlpha = Math.max(0, Math.min(1, pop.life * 1.4));
      ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
      ctx.fillText(pop.text, cx + 1, cy + 1);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, cx, cy);
    }
    ctx.restore();

    ctx.restore();
    ctx.restore();
  }

  _drawConduit(ctx, engine, cell, px, py, ts, t) {
    const spec = CONDUITS[cell.entity.id];
    const cx = px + ts / 2;
    const cy = py + ts / 2;
    const active = cell.entity.activeFlowCount > 0;

    // 连接臂（连接到相邻导管、生物或热泉口）
    const arms = [
      { dx: 1, dy: 0 },
      { dx: -1, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: 0, dy: -1 },
    ];
    ctx.save();
    for (const { dx, dy } of arms) {
      const nb = engine.getCell(cell.x + dx, cell.y + dy);
      if (!nb) continue;
      if (nb.terrain === 'vent' || nb.entity) {
        ctx.strokeStyle = active ? spec.accent : 'rgba(148, 163, 184, 0.55)';
        ctx.lineWidth = Math.max(5, ts * 0.16);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + dx * (ts * 0.5), cy + dy * (ts * 0.5));
        ctx.stroke();
      }
    }
    ctx.restore();

    const img = this.assets.getImage(spec.sprite);
    if (img) {
      const scale = spec.id === 'pipe' ? 0.68 : 0.86;
      const s = ts * scale;
      ctx.drawImage(img, px + (ts - s) / 2, py + (ts - s) / 2, s, s);
    }

    if (active && spec.id !== 'pipe') {
      const glowA = 0.25 + 0.2 * Math.sin(t * 4.5 + cell.x);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, ts * 0.36, 0, Math.PI * 2);
      ctx.strokeStyle = spec.accent;
      ctx.globalAlpha = glowA;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawOrganism(ctx, cell, px, py, ts, t) {
    const ent = cell.entity;
    const spec = ORGANISMS[ent.id];
    const active = ent.status === 'active';
    const cx = px + ts / 2;
    const cy = py + ts / 2;

    // 底部生态底座光环
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy + ts * 0.05, ts * 0.37, 0, Math.PI * 2);
    ctx.fillStyle = active ? 'rgba(15, 23, 42, 0.72)' : 'rgba(30, 20, 20, 0.72)';
    ctx.fill();
    ctx.lineWidth = active ? 2.5 : 1.5;
    ctx.strokeStyle = active ? spec.accent : 'rgba(245, 158, 11, 0.7)';
    ctx.stroke();
    ctx.restore();

    // 多帧像素精灵动画 + 呼吸缩放
    const frameIdx = Math.floor(t * (active ? 3.2 : 1.2) + cell.x + cell.y) % spec.frames.length;
    const sprite = this.assets.getImage(spec.frames[frameIdx]) || this.assets.getImage(spec.frames[0]);
    if (sprite) {
      const bounce = ent.pulseAnim * 0.14;
      const breath = active ? Math.sin(t * 5 + cell.x * 1.9 + cell.y) * 0.04 : 0;
      const bob = active ? Math.sin(t * 4 + cell.x * 1.7 + cell.y) * ts * 0.035 : 0;
      const sw = ts * (0.68 + bounce + breath);
      const sh = ts * (0.68 + bounce - breath);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      if (!active) ctx.globalAlpha = 0.65;
      ctx.drawImage(sprite, cx - sw / 2, cy - sh / 2 + bob, sw, sh);
      ctx.restore();
    }

    // 右上角：产出代谢物图标（真实像素瓶）；若缺料则在左上角显示警告图标
    const outMeta = METABOLITES[spec.output];
    const outImg = this.assets.getImage(outMeta?.sprite || 'meta_biomat');
    if (outImg) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      const isz = ts * 0.28;
      ctx.drawImage(outImg, px + ts - isz - 2, py + 2, isz, isz);
      ctx.restore();
    }

    if (!active) {
      const warnImg = this.assets.getImage('ic_warn');
      if (warnImg) {
        const wsz = ts * 0.28;
        ctx.save();
        ctx.globalAlpha = 0.65 + 0.35 * Math.sin(t * 6);
        ctx.drawImage(warnImg, px + 3, py + 3, wsz, wsz);
        ctx.restore();
      }
    }
  }
}
