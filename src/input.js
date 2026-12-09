/**
 * 深渊热泉 — 统一指针/触屏输入控制器
 *
 * 真实移动端手势：
 *  - 轻点：放置当前工具（在 pointerup 判定，防止按下即误建）
 *  - 拖拽：跨格连续铺设（每格节流，一次手势最多 18 格）
 *  - 长按 480ms：查看地块详情，不执行建造（防误触）
 *  - 双击同一格：快速拆除（由 App 层判定）
 *  - 鼠标右键：立即拆除（保留桌面习惯）
 *
 * 所有手势在主线程外不产生额外内存分配；指针取消（旋转/切后台）会完整复位。
 */

const LONG_PRESS_MS = 480;
const DRAG_START_PX = 12;
const DRAG_CELL_MS = 70;
const DRAG_MAX_CELLS = 18;
const TAP_SLOP_PX = 14;

export class PointerInput {
  constructor(canvas, handlers) {
    this.canvas = canvas;
    this.handlers = handlers; // { toCell, canAct, tap, dragCell, longPress, inspect, hover }
    this.active = null;
    this.lockUntil = 0;
    this.lastCell = null;
    this.lastPaintAt = 0;
    this.paintCount = 0;

    this._onDown = this._onDown.bind(this);
    this._onMove = this._onMove.bind(this);
    this._onUp = this._onUp.bind(this);
    this._onCancel = this._onCancel.bind(this);
    this._onLeave = this._onLeave.bind(this);
    this._onContext = (e) => e.preventDefault();
  }

  attach() {
    this.canvas.addEventListener('pointerdown', this._onDown);
    this.canvas.addEventListener('pointermove', this._onMove);
    this.canvas.addEventListener('pointerup', this._onUp);
    this.canvas.addEventListener('pointercancel', this._onCancel);
    this.canvas.addEventListener('pointerleave', this._onLeave);
    this.canvas.addEventListener('contextmenu', this._onContext);
  }

  /** 开局/恢复/旋转后短暂锁定输入，过滤惯性连点 */
  lock(ms = 280) {
    this.lockUntil = performance.now() + ms;
    this.reset();
  }

  reset() {
    if (this.active?.timer) clearTimeout(this.active.timer);
    this.active = null;
    this.lastCell = null;
    this.paintCount = 0;
  }

  _locked() {
    return performance.now() < this.lockUntil;
  }

  _vibrate(ms) {
    if (navigator.vibrate) {
      try {
        navigator.vibrate(ms);
      } catch {
        // 部分浏览器禁用振动，忽略
      }
    }
  }

  _onDown(e) {
    if (e.pointerType === 'mouse' && e.button === 2) {
      e.preventDefault();
      if (!this.handlers.canAct() || this._locked()) return;
      const cell = this.handlers.toCell(e.clientX, e.clientY);
      if (cell) {
        this.canvas.setPointerCapture?.(e.pointerId);
        this.handlers.inspect(cell, 'demolish');
        this.handlers.tap(cell, { forceDemolish: true });
      }
      return;
    }
    if (e.button !== undefined && e.button !== 0) return;
    if (!this.handlers.canAct() || this._locked()) return;
    if (this.active) return; // 只跟随第一根手指，防双指误建

    const cell = this.handlers.toCell(e.clientX, e.clientY);
    if (!cell) return;

    e.preventDefault();
    this.canvas.setPointerCapture?.(e.pointerId);

    const rec = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startCell: cell,
      lastCell: cell,
      moved: false,
      dragging: false,
      longFired: false,
      pointerType: e.pointerType,
      timer: null,
    };
    this.lastCell = cell;
    this.lastPaintAt = 0;
    this.paintCount = 0;

    rec.timer = setTimeout(() => {
      if (!this.active || this.active.pointerId !== rec.pointerId) return;
      if (rec.moved) return;
      rec.longFired = true;
      this._vibrate(10);
      this.handlers.longPress(cell);
    }, LONG_PRESS_MS);

    this.active = rec;
  }

  _onMove(e) {
    if (this.handlers.hover) {
      const hoverCell = this.handlers.toCell(e.clientX, e.clientY);
      this.handlers.hover(hoverCell, e);
    }
    const rec = this.active;
    if (!rec || rec.pointerId !== e.pointerId) return;

    const dx = e.clientX - rec.startX;
    const dy = e.clientY - rec.startY;
    if (!rec.moved && Math.hypot(dx, dy) > DRAG_START_PX) {
      rec.moved = true;
      rec.dragging = true;
      if (rec.timer) {
        clearTimeout(rec.timer);
        rec.timer = null;
      }
      if (!rec.longFired) {
        this._paint(rec.startCell);
        // 允许同一帧的 pointermove 立即把起点到当前格之间补线，快速滑动不丢格
        this.lastPaintAt = 0;
      }
    }

    if (!rec.dragging || rec.longFired) return;
    const cell = this.handlers.toCell(e.clientX, e.clientY);
    if (!cell) return;
    if (cell.x === this.lastCell?.x && cell.y === this.lastCell?.y) return;
    this._paint(cell);
  }

  _paint(cell) {
    if (this.paintCount >= DRAG_MAX_CELLS) return;
    const now = performance.now();
    if (now - this.lastPaintAt < DRAG_CELL_MS) return;
    if (!this.handlers.canAct() || this._locked()) return;
    this.lastPaintAt = now;

    // 快速滑动时 pointermove 可能跳过中间格：沿网格补线，保证拖拽连续铺设
    const from = this.lastCell;
    const steps = [];
    if (from && (from.x !== cell.x || from.y !== cell.y)) {
      let x = from.x;
      let y = from.y;
      let guard = 0;
      while ((x !== cell.x || y !== cell.y) && guard < DRAG_MAX_CELLS) {
        if (x !== cell.x) x += Math.sign(cell.x - x);
        else y += Math.sign(cell.y - y);
        steps.push({ x, y });
        guard += 1;
      }
    } else {
      steps.push(cell);
    }

    for (const step of steps) {
      if (this.paintCount >= DRAG_MAX_CELLS) break;
      this.paintCount += 1;
      this.handlers.dragCell(step);
    }
    this.lastCell = cell;
  }

  _onUp(e) {
    const rec = this.active;
    if (!rec || rec.pointerId !== e.pointerId) return;
    if (rec.timer) clearTimeout(rec.timer);
    this.active = null;

    const dx = e.clientX - rec.startX;
    const dy = e.clientY - rec.startY;
    const isTap = !rec.longFired && !rec.dragging && Math.hypot(dx, dy) <= TAP_SLOP_PX;
    if (!isTap) return;
    if (!this.handlers.canAct() || this._locked()) return;

    const cell = this.handlers.toCell(e.clientX, e.clientY);
    if (cell) this.handlers.tap(cell, {});
  }

  _onCancel() {
    this.reset();
  }

  _onLeave() {
    if (!this.active) this.handlers.hover?.(null, null);
  }
}
