#!/usr/bin/env python3
"""
P3 线上最终回归：GitHub Pages 200 + 移动端/桌面端各完整打通一层。

运行：python tools/verify_p3_online.py
"""

import json
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ONLINE = "https://3shisan3.github.io/abyss-foundry/"
SHOTS = Path(__file__).resolve().parent.parent / "shots"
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
FAILS = []
REPORT = {}


def check(cond, label, detail=""):
    print(("  PASS " if cond else "  FAIL ") + label + (f" {detail}" if not cond and detail else ""))
    if not cond:
        FAILS.append(f"{label} {detail}".strip())


def http_status(url):
    req = urllib.request.Request(url, headers={"Cache-Control": "no-cache", "User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.status, r.read()


def plan_js():
    return """() => {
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
        return {kind:'none', state:a.state};
    }"""


def cell_xy(page, cx, cy):
    return page.evaluate(
        """([cx,cy]) => {
            const a = window.__ABYSS__.app, r = a.canvas.getBoundingClientRect();
            return { x: r.left+a.renderer.offsetX+(cx+0.5)*a.renderer.tileSize,
                     y: r.top+a.renderer.offsetY+(cy+0.5)*a.renderer.tileSize };
        }""",
        [cx, cy],
    )


def play_full(page, mode, touch, timeout_s=150):
    started = time.time()
    last_round = -1
    while time.time() - started < timeout_s:
        st = page.evaluate(
            """() => {
                const a = window.__ABYSS__.app;
                return { state:a.state, round:a.engine.roundIndex,
                    result:document.getElementById('screen-result').classList.contains('active'),
                    relic:!document.getElementById('modal-relic').classList.contains('hidden'),
                    pause:!document.getElementById('modal-pause').classList.contains('hidden'),
                    quota:a.engine.roundQuota, spores:Math.floor(a.engine.spores),
                    orgs:a.engine.stats.totalOrganisms, chain:a.engine.stats.maxChainDepth };
            }"""
        )
        if st["round"] != last_round and not st["result"]:
            last_round = st["round"]
            print(f"    {mode} 回合 {st['round']+1} 配额 {st['quota']} 生物 {st['orgs']} 链 {st['chain']} 孢子 {st['spores']}")
        if st["result"]:
            REPORT[f"{mode}_result"] = st
            return True
        if st["relic"]:
            try:
                page.locator(".relic-card").first.click(timeout=1500)
            except Exception:
                pass
            page.wait_for_timeout(320)
            continue
        if st["pause"]:
            try:
                page.locator("#btn-resume").click(timeout=1000)
            except Exception:
                pass
            page.wait_for_timeout(200)
            continue
        if st["state"] != "playing":
            page.wait_for_timeout(250)
            continue
        try:
            if page.locator("#btn-surge").is_enabled():
                page.locator("#btn-surge").click(timeout=800)
        except Exception:
            pass
        plan = page.evaluate(plan_js())
        if plan.get("kind") == "place":
            try:
                page.locator(f'button[data-tool-kind="organism"][data-tool-id="{plan["id"]}"]').first.click(timeout=900)
            except Exception:
                pass
            p = cell_xy(page, plan["x"], plan["y"])
            if touch:
                page.touchscreen.tap(p["x"], p["y"])
            else:
                page.mouse.click(p["x"], p["y"])
            page.wait_for_timeout(90)
        else:
            page.wait_for_timeout(180)
    return False


def run_mode(browser, mode, width, height, touch):
    ctx = browser.new_context(
        viewport={"width": width, "height": height},
        has_touch=touch,
        is_mobile=touch,
        device_scale_factor=2 if touch else 1,
    )
    page = ctx.new_page()
    console_errors = []
    page_errors = []
    external = []
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(str(e)))
    page.on("request", lambda r: external.append(r.url) if not r.url.startswith(ONLINE) and not r.url.startswith("data:") else None)

    resp = page.goto(f"{ONLINE}?v={int(time.time()*1000)}&p3={mode}", wait_until="domcontentloaded", timeout=60000)
    check(resp is not None and resp.status == 200, f"{mode}: 线上入口 HTTP 200", str(resp.status if resp else None))
    page.wait_for_function("() => Boolean(window.__ABYSS__)", timeout=45000)
    check(page.evaluate("document.getElementById('version-badge').textContent") == "v1.0.0", f"{mode}: 页面版本 v1.0.0")
    page.evaluate("([k,v])=>localStorage.setItem(k, JSON.stringify(v))", [SAVE_KEY, SAVE_CLEAN])
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("() => Boolean(window.__ABYSS__)", timeout=45000)
    page.wait_for_timeout(600)
    page.locator("#btn-start").click()
    page.wait_for_timeout(1000)
    check(page.evaluate("window.__ABYSS__.app.state") == "playing", f"{mode}: 线上开局进入对局")
    page.locator("#btn-speed").click()
    page.wait_for_timeout(150)

    ok = play_full(page, mode, touch)
    check(ok, f"{mode}: 线上完整打通一层")
    check("征服成功" in page.evaluate("document.getElementById('result-title').textContent"), f"{mode}: 线上结算显示征服成功")
    page.wait_for_timeout(1200)
    overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    check(overflow <= 0, f"{mode}: 无横向溢出", str(overflow))
    page.screenshot(path=str(SHOTS / f"online-{mode}.png"))
    check(not console_errors, f"{mode}: 0 console error", str(console_errors[:3]))
    check(not page_errors, f"{mode}: 0 pageerror", str(page_errors[:3]))
    check(not external, f"{mode}: 全部请求同源", str(external[:3]))
    REPORT[f"{mode}_errors"] = {"console": console_errors[:5], "page": page_errors[:5], "external": external[:5]}
    ctx.close()


def main():
    print("[1/2] 线上静态资源检查")
    for path in ["", "LICENSES.md", "README.md", "promo/portrait-chain.png", "promo/landscape-chain.png", "promo/desktop-chain.png"]:
        try:
            status, body = http_status(ONLINE + path)
            check(status == 200 and len(body) > 0, f"线上 /{path or ''} 200", f"{status} {len(body)}")
        except Exception as e:
            check(False, f"线上 /{path or ''} 200", f"{type(e).__name__}: {e}")
    if not FAILS:
        print("  线上资源全部 200")

    print("\n[2/2] 线上完整通关（移动端 + 桌面端）")
    with sync_playwright() as p:
        browser = p.chromium.launch()
        run_mode(browser, "mobile", 390, 844, True)
        run_mode(browser, "desktop", 1280, 800, False)
        browser.close()

    print("\n" + json.dumps(REPORT, ensure_ascii=False, indent=2))
    if FAILS:
        print(f"\n失败 {len(FAILS)} 项：")
        for f in FAILS:
            print(" -", f)
        sys.exit(1)
    print("\nP3 线上最终回归通过")


if __name__ == "__main__":
    main()
