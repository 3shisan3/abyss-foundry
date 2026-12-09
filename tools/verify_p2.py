#!/usr/bin/env python3
"""
P2 验收：390×844 竖屏 + 844×390 横屏完整打通一层、真实触屏手势、
性能压测（同屏 ≥60 生物）、边界加固（连点/快速重开/切后台/旋转）。

运行：python tools/verify_p2.py
依赖：playwright（python 版），本机 Chromium。
"""

import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 8141
BASE = f"http://127.0.0.1:{PORT}/"
SHOTS = ROOT / "shots"
SHOTS.mkdir(exist_ok=True)

SAVE_KEY = "abyss_foundry_save_v1"
SAVE_CLEAN = {
    "bestScore": 0,
    "layerBest": {"1": 0, "2": 0, "3": 0},
    "layerStars": {"1": 0, "2": 0, "3": 0},
    "unlockedLayer": 1,
    "totalRoundsCleared": 0,
    "muted": True,
    "tutorialSeen": True,
    "coachSeen": True,
}

FAILURES = []
REPORT = {}


def check(cond, label, detail=""):
    if cond:
        print(f"  PASS {label}")
    else:
        msg = f"{label} {detail}".strip()
        print(f"  FAIL {msg}")
        FAILURES.append(msg)


class PageAudit:
    def __init__(self, page, name):
        self.page = page
        self.name = name
        self.console_errors = []
        self.page_errors = []
        self.external = []
        self.failed_requests = []
        page.on("console", self._console)
        page.on("pageerror", lambda e: self.page_errors.append(str(e)))
        page.on("request", self._request)
        page.on("requestfailed", lambda r: self.failed_requests.append(f"{r.method} {r.url} {r.failure}"))

    def _console(self, msg):
        if msg.type == "error":
            self.console_errors.append(msg.text)

    def _request(self, req):
        url = req.url
        if url.startswith("data:") or url.startswith("blob:"):
            return
        if "127.0.0.1" not in url and "localhost" not in url:
            self.external.append(url)

    def reset(self):
        self.console_errors.clear()
        self.page_errors.clear()
        self.external.clear()
        self.failed_requests.clear()

    def assert_clean(self):
        check(not self.console_errors, f"{self.name}: 0 console error", str(self.console_errors[:3]))
        check(not self.page_errors, f"{self.name}: 0 pageerror", str(self.page_errors[:3]))
        check(not self.external, f"{self.name}: 0 外链请求", str(self.external[:3]))


def wait_boot(page):
    page.wait_for_function("() => Boolean(window.__ABYSS__)", timeout=20000)
    page.wait_for_timeout(250)


def goto_fresh(page, audit, query="verify"):
    page.goto(f"{BASE}?v={int(time.time() * 1000)}&{query}", wait_until="load")
    page.evaluate("localStorage.clear()")
    page.reload(wait_until="load")
    wait_boot(page)
    audit.reset()
    check(page.evaluate("Boolean(window.__ABYSS__)"), "游戏启动并暴露运行时")


def set_save(page, save):
    page.evaluate("([k,v])=>localStorage.setItem(k, JSON.stringify(v))", [SAVE_KEY, save])
    page.reload(wait_until="load")
    wait_boot(page)


def safe_click(page, selector, timeout=1200):
    try:
        page.locator(selector).first.click(timeout=timeout)
        return True
    except Exception:
        return False


def dismiss_modals(page):
    if page.locator("#modal-relic").is_visible():
        page.locator(".relic-card").first.click()
        page.wait_for_timeout(320)
    if page.locator("#modal-pause").is_visible():
        page.locator("#btn-resume").click()
        page.wait_for_timeout(220)


def no_overflow(page, label):
    delta = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    body_delta = page.evaluate("document.body.scrollWidth - window.innerWidth")
    check(delta <= 0 and body_delta <= 0, f"{label}: 无横向溢出", f"html+{delta} body+{body_delta}")


def cell_xy(page, cx, cy):
    return page.evaluate(
        """([cx,cy]) => {
            const a = window.__ABYSS__.app;
            const r = a.canvas.getBoundingClientRect();
            return {
                x: r.left + a.renderer.offsetX + (cx + 0.5) * a.renderer.tileSize,
                y: r.top + a.renderer.offsetY + (cy + 0.5) * a.renderer.tileSize,
            };
        }""",
        [cx, cy],
    )


def tap_cell(page, cx, cy):
    p = cell_xy(page, cx, cy)
    page.touchscreen.tap(p["x"], p["y"])


def touch_hold(page, cdp, cx, cy, ms):
    p = cell_xy(page, cx, cy)
    cdp.send(
        "Input.dispatchTouchEvent",
        {"type": "touchStart", "touchPoints": [{"x": p["x"], "y": p["y"], "radiusX": 6, "radiusY": 6, "force": 1}]},
    )
    page.wait_for_timeout(ms)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(120)


def touch_drag(page, cdp, path):
    pts = [cell_xy(page, x, y) for x, y in path]
    first = pts[0]
    cdp.send(
        "Input.dispatchTouchEvent",
        {"type": "touchStart", "touchPoints": [{"x": first["x"], "y": first["y"], "radiusX": 6, "radiusY": 6, "force": 1}]},
    )
    page.wait_for_timeout(80)
    for pt in pts[1:]:
        cdp.send(
            "Input.dispatchTouchEvent",
            {"type": "touchMove", "touchPoints": [{"x": pt["x"], "y": pt["y"], "radiusX": 6, "radiusY": 6, "force": 1}]},
        )
        page.wait_for_timeout(90)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(220)


PLAN_JS = """() => {
    const a = window.__ABYSS__.app, e = a.engine;
    if (a.state !== 'playing') return { kind: 'none', state: a.state };
    const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
    const outMap = { polyp:'biomat', hydra:'lumen', crab:'chitin', squid:'essence', worm:'lumen', manta:'essence' };
    const consumers = { h2s:['polyp','worm'], biomat:['hydra'], lumen:['crab'], chitin:['squid'], essence:['manta'] };
    const tries = [];
    for (const v of e.layer.vents) for (const [dx,dy] of dirs) {
        const c = e.getCell(v.x+dx, v.y+dy);
        if (c && e.canPlace(c.x,c.y,{kind:'organism',id:'polyp'}).ok) tries.push({x:c.x,y:c.y,id:'polyp'});
    }
    for (let y=0;y<e.rows;y++) for (let x=0;x<e.cols;x++) {
        const c = e.grid[y][x];
        if (c.entity?.kind !== 'organism' || c.entity.status !== 'active') continue;
        const out = outMap[c.entity.id];
        if (!out) continue;
        for (const [dx,dy] of dirs) {
            const nb = e.getCell(x+dx, y+dy);
            if (!nb) continue;
            for (const id of consumers[out]) {
                if (e.canPlace(nb.x, nb.y, {kind:'organism',id}).ok) tries.push({x:nb.x,y:nb.y,id});
            }
        }
    }
    for (const t of tries) {
        const cost = e.getBuildCost('organism', t.id);
        if (e.spores >= cost) return {kind:'place', ...t, cost};
    }
    return {kind:'none', state:a.state, spores:Math.floor(e.spores), orgs:e.stats.totalOrganisms};
}"""


def play_full_layer(page, audit, label, timeout_s=120):
    started = time.time()
    last_round = -1
    rounds = []
    page.locator("#btn-speed").click()
    page.wait_for_timeout(150)

    while time.time() - started < timeout_s:
        st = page.evaluate(
            """() => {
                const a = window.__ABYSS__.app;
                return {
                    state: a.state,
                    round: a.engine.roundIndex,
                    roundsCleared: a.engine.roundsCleared,
                    result: document.getElementById('screen-result').classList.contains('active'),
                    relic: !document.getElementById('modal-relic').classList.contains('hidden'),
                    pause: !document.getElementById('modal-pause').classList.contains('hidden'),
                    yield: Math.floor(a.engine.roundYield),
                    quota: a.engine.roundQuota,
                    spores: Math.floor(a.engine.spores),
                    orgs: a.engine.stats.totalOrganisms,
                    chain: a.engine.stats.maxChainDepth,
                    score: Math.floor(a.engine.totalScore),
                };
            }"""
        )
        if st["round"] != last_round and not st["result"]:
            last_round = st["round"]
            rounds.append(st)
            print(f"    {label} 回合 {st['round'] + 1} 配额 {st['quota']} 孢子 {st['spores']} 生物 {st['orgs']} 链 {st['chain']}")

        if st["result"]:
            REPORT[f"{label}_rounds"] = rounds
            return True, st
        if st["relic"]:
            safe_click(page, ".relic-card", 1500)
            page.wait_for_timeout(320)
            continue
        if st["pause"]:
            safe_click(page, "#btn-resume", 1000)
            page.wait_for_timeout(180)
            continue
        if st["state"] != "playing":
            page.wait_for_timeout(200)
            continue

        if page.locator("#btn-surge").is_enabled():
            safe_click(page, "#btn-surge", 800)
            page.wait_for_timeout(90)

        plan = page.evaluate(PLAN_JS)
        if plan.get("kind") == "place":
            safe_click(page, f'button[data-tool-kind="organism"][data-tool-id="{plan["id"]}"]', 900)
            tap_cell(page, plan["x"], plan["y"])
            page.wait_for_timeout(90)
        else:
            page.wait_for_timeout(180)

    return False, {"state": page.evaluate("window.__ABYSS__.app.state")}


def main():
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
        cwd=str(ROOT),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    for _ in range(40):
        try:
            urllib.request.urlopen(BASE, timeout=1)
            break
        except Exception:
            time.sleep(0.25)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ================= 竖屏 390×844 =================
            print("\n[1/6] 竖屏新手引导 + 真实触屏手势")
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, device_scale_factor=2)
            page = ctx.new_page()
            audit = PageAudit(page, "portrait")
            goto_fresh(page, audit)

            page.locator("#btn-start").click()
            page.wait_for_timeout(800)
            check(page.locator("#modal-guide").is_visible(), "首次进入弹出玩法说明")
            page.locator("#btn-guide-close").click()
            page.wait_for_timeout(350)
            check(page.locator("#coach-layer").is_visible(), "关闭说明后进入分步教练")

            target = page.evaluate("() => window.__ABYSS__.app._coach.targetCell")
            check(target is not None, "教练给出可建造目标格")
            if target:
                tap_cell(page, target["x"], target["y"])
                page.wait_for_timeout(450)
            check(page.evaluate("window.__ABYSS__.engine.stats.totalOrganisms") == 1, "轻点放置 1 只硫菌管虫")
            check(page.evaluate("window.__ABYSS__.app._coach.step") == 1, "教练推进到第 2 步")
            page.screenshot(path=str(SHOTS / "verify-portrait-coach.png"))

            target2 = page.evaluate("() => window.__ABYSS__.app._coach.targetCell")
            if target2:
                tap_cell(page, target2["x"], target2["y"])
                page.wait_for_timeout(450)
            check(page.evaluate("window.__ABYSS__.engine.stats.maxChainDepth") >= 2, "第二只生物接通 2 阶食物链")
            check(page.evaluate("window.__ABYSS__.app._coach.step") == 2, "教练推进到第 3 步")
            page.locator("#btn-surge").click()
            page.wait_for_timeout(350)
            check(not page.locator("#coach-layer").is_visible(), "完成脉动后教练关闭")
            check(page.evaluate("window.__ABYSS__.store.get().coachSeen"), "教练完成状态已持久化")

            # 真实手势：长按 / 拖拽 / 双击 / 双击防误触
            dismiss_modals(page)
            page.evaluate(
                """() => {
                    const a = window.__ABYSS__.app;
                    a.engine.spores = 5000;
                    a.engine.roundQuota = 9999999;
                    a.engine.roundTimeLeft = 9999;
                    a.engine.roundDuration = 9999;
                    a.ui.updateHud(a.engine, 1);
                }"""
            )
            cdp = ctx.new_cdp_session(page)
            dismiss_modals(page)
            page.locator('button[data-tool-kind="organism"][data-tool-id="polyp"]').first.click()
            before = page.evaluate("window.__ABYSS__.engine.stats.totalOrganisms")

            touch_hold(page, cdp, 3, 4, 700)
            check(page.locator("#tile-tip").evaluate("el => el.classList.contains('show')"), "长按显示地块详情卡")
            check(page.evaluate("window.__ABYSS__.engine.stats.totalOrganisms") == before, "长按不触发建造（防误触）")

            page.evaluate("window.__ABYSS__.app.ui.hideTileTip()")
            touch_drag(page, cdp, [(1, 0), (2, 0), (3, 0), (4, 0)])
            placed_row = page.evaluate("() => [0,1,2,3,4].map(x => window.__ABYSS__.engine.grid[0][x].entity?.id || null)")
            check(sum(1 for v in placed_row if v) >= 3, "拖拽连续铺设 ≥3 格", str(placed_row))
            page.screenshot(path=str(SHOTS / "verify-portrait-gestures.png"))

            # 双击拆除
            dismiss_modals(page)
            page.locator('button[data-tool-kind="organism"][data-tool-id="polyp"]').first.click()
            tap_cell(page, 2, 0)
            page.wait_for_timeout(90)
            tap_cell(page, 2, 0)
            page.wait_for_timeout(300)
            check(page.evaluate("!window.__ABYSS__.engine.grid[0][2].entity"), "双击已建格快速拆除")
            # 双击空格防误触：第一下建造，第二下不得立即拆除
            tap_cell(page, 6, 0)
            page.wait_for_timeout(80)
            tap_cell(page, 6, 0)
            page.wait_for_timeout(300)
            check(page.evaluate("!!window.__ABYSS__.engine.grid[0][6].entity"), "连点空格不会建了又拆（防误触）")
            no_overflow(page, "portrait 手势后")
            audit.assert_clean()
            ctx.close()

            # ================= 竖屏完整通关 =================
            print("\n[2/6] 竖屏完整打通浅层热泉（真实点击/触屏）")
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, device_scale_factor=2)
            page = ctx.new_page()
            audit = PageAudit(page, "portrait-full")
            page.goto(BASE, wait_until="load")
            set_save(page, SAVE_CLEAN)
            page.locator("#btn-start").click()
            page.wait_for_timeout(900)
            ok, st = play_full_layer(page, audit, "portrait")
            check(ok, "竖屏完整打通一层", json.dumps(st, ensure_ascii=False))
            check(page.evaluate("document.getElementById('result-title').textContent.includes('征服成功')"), "竖屏结算显示征服成功")
            page.wait_for_timeout(1400)
            check(page.locator(".result-stars .star-pop").count() == 3, "结算 3 星展示")
            check(page.evaluate("document.querySelectorAll('.result-shell.victory').length") == 1, "胜利结算视觉状态")
            REPORT["portrait_score"] = page.evaluate("Math.floor(window.__ABYSS__.app.engine.totalScore)")
            page.screenshot(path=str(SHOTS / "verify-portrait-result.png"))
            no_overflow(page, "portrait 结算")
            audit.assert_clean()

            # ================= 失败 / 快速重开 / 切后台 =================
            print("\n[3/6] 失败结算 + 快速重开 + 切后台暂停")
            page.locator("#btn-result-restart").click()
            page.wait_for_timeout(900)
            check(page.evaluate("window.__ABYSS__.app.state") == "playing", "结算一键重开进入对局")
            # 快速连点重开按钮 6 次
            for _ in range(6):
                try:
                    page.locator("#btn-restart").click(timeout=500)
                except Exception:
                    pass
            page.wait_for_timeout(1800)
            check(page.evaluate("window.__ABYSS__.app.state") == "playing", "连续快速重开后仍处于可玩状态")
            check(page.evaluate("window.__ABYSS__.engine.roundIndex") == 0, "快速重开后回合归零")
            # 切后台自动暂停
            page.evaluate(
                """() => {
                    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                    document.dispatchEvent(new Event('visibilitychange'));
                }"""
            )
            page.wait_for_timeout(250)
            check(page.evaluate("window.__ABYSS__.app.state") == "paused", "切后台自动暂停")
            check(page.locator("#modal-pause").is_visible(), "切后台显示暂停菜单")
            page.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })")
            page.locator("#btn-resume").click()
            page.wait_for_timeout(300)
            check(page.evaluate("window.__ABYSS__.app.state") == "playing", "恢复后继续对局")
            # 强制失败结算
            page.evaluate(
                """() => {
                    const a = window.__ABYSS__.app;
                    a.engine.roundTimeLeft = 0.01;
                    a.engine.roundYield = 0;
                }"""
            )
            page.wait_for_timeout(400)
            check(page.evaluate("document.getElementById('screen-result').classList.contains('active')"), "倒计时结束进入失败结算")
            check(page.evaluate("document.querySelectorAll('.result-shell.defeat').length") == 1, "失败结算视觉状态")
            page.wait_for_timeout(900)
            page.screenshot(path=str(SHOTS / "verify-defeat.png"))
            no_overflow(page, "portrait 失败结算")
            audit.assert_clean()
            ctx.close()

            # ================= 横屏 844×390 完整通关 =================
            print("\n[4/6] 横屏 844×390 完整打通浅层热泉")
            ctx = browser.new_context(viewport={"width": 844, "height": 390}, has_touch=True, is_mobile=True, device_scale_factor=2)
            page = ctx.new_page()
            audit = PageAudit(page, "landscape")
            page.goto(BASE, wait_until="load")
            set_save(page, SAVE_CLEAN)
            page.locator("#btn-start").click()
            page.wait_for_timeout(900)
            no_overflow(page, "landscape 开局")
            page.screenshot(path=str(SHOTS / "verify-landscape-play.png"))
            ok, st = play_full_layer(page, audit, "landscape")
            check(ok, "横屏完整打通一层", json.dumps(st, ensure_ascii=False))
            check(page.evaluate("document.getElementById('result-title').textContent.includes('征服成功')"), "横屏结算显示征服成功")
            page.wait_for_timeout(1200)
            no_overflow(page, "landscape 结算")
            page.screenshot(path=str(SHOTS / "verify-landscape-result.png"))
            audit.assert_clean()

            # 对局中旋转横竖屏
            print("\n[5/6] 对局中旋转横竖屏")
            page.locator("#btn-result-restart").click()
            page.wait_for_timeout(900)
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(900)
            no_overflow(page, "landscape→portrait")
            check(page.evaluate("window.__ABYSS__.app.state") == "playing", "旋转到竖屏后仍可玩")
            page.set_viewport_size({"width": 844, "height": 390})
            page.wait_for_timeout(900)
            no_overflow(page, "portrait→landscape")
            check(page.evaluate("window.__ABYSS__.app.state") == "playing", "旋转回横屏后仍可玩")
            audit.assert_clean()
            ctx.close()

            # ================= 性能压测 =================
            print("\n[6/6] 同屏 ≥60 生物性能压测")
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, device_scale_factor=2)
            page = ctx.new_page()
            audit = PageAudit(page, "perf")
            page.goto(BASE, wait_until="load")
            set_save(page, SAVE_CLEAN)
            stress = page.evaluate("window.__ABYSS__.stress(64)")
            REPORT["stress"] = stress
            check(stress.get("organisms", 0) >= 60, "同屏生物数 ≥60", json.dumps(stress, ensure_ascii=False))
            page.wait_for_timeout(1500)
            samples = []
            for _ in range(8):
                page.wait_for_timeout(500)
                samples.append(page.evaluate("window.__ABYSS__.perf()"))
            fps_values = [s["fps"] for s in samples]
            min_fps = min(s["minFps"] for s in samples)
            REPORT["perf_samples"] = samples
            check(min(fps_values) >= 45, "64 生物持续帧率 ≥45fps", f"min={min(fps_values)} avg={sum(fps_values)/len(fps_values):.1f}")
            check(min_fps >= 45, "帧率最低桶 ≥45fps", f"minBucket={min_fps}")
            check(samples[-1]["organisms"] >= 60, "压测期间生物数保持 ≥60", str(samples[-1]))
            page.screenshot(path=str(SHOTS / "verify-stress64.png"))
            audit.assert_clean()
            ctx.close()

            browser.close()

    finally:
        server.terminate()
        try:
            server.wait(timeout=3)
        except Exception:
            server.kill()

    print("\n================ 汇总 ================")
    print(json.dumps(REPORT, ensure_ascii=False, indent=2))
    if FAILURES:
        print(f"\n失败 {len(FAILURES)} 项：")
        for f in FAILURES:
            print(" -", f)
        sys.exit(1)
    print("\n全部 P2 验收通过")


if __name__ == "__main__":
    main()
