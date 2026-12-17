"""로컬/live 화면 검증 + 스크린샷 (390x844 안드로이드 세로)"""
import asyncio, json, sys, os
from playwright.async_api import async_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8099/"
OUT = sys.argv[2] if len(sys.argv) > 2 else "work/shots"
TAG = sys.argv[3] if len(sys.argv) > 3 else "local"

os.makedirs(OUT, exist_ok=True)


async def main():
    report = {"url": URL, "console": [], "pageerrors": [], "tabs": {}}
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(
            viewport={"width": 390, "height": 844},
            device_scale_factor=2,
            is_mobile=True,
            has_touch=True,
            locale="ko-KR",
            timezone_id="Asia/Seoul",
            user_agent="Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
        )
        page = await ctx.new_page()
        page.on("console", lambda m: report["console"].append({"type": m.type, "text": m.text[:300]}))
        page.on("pageerror", lambda e: report["pageerrors"].append(str(e)[:300]))

        resp = await page.goto(URL, wait_until="domcontentloaded")
        report["status"] = resp.status if resp else None
        try:
            await page.wait_for_selector(".msg", timeout=20000)
        except Exception as e:
            report["wait_msg_error"] = str(e)[:200]
        await page.wait_for_timeout(2500)

        # 기본 지표
        report["metrics"] = await page.evaluate("""() => ({
            title: document.title,
            msgCount: document.querySelectorAll('#chat-meeting .msg').length,
            chips: document.getElementById('stats').innerText.replace(/\\n/g,' | '),
            conn: document.getElementById('connText').innerText,
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            viewH: window.innerHeight,
            tableView: document.getElementById('toast').innerText
        })""")
        await page.screenshot(path=f"{OUT}/{TAG}-meeting.png")
        report["tabs"]["meeting"] = "ok"

        # 대원 상태
        await page.click('.tab[data-tab="members"]')
        await page.wait_for_timeout(600)
        report["metrics"]["memberCards"] = await page.evaluate("document.querySelectorAll('.mcard').length")
        report["metrics"]["memberOverflow"] = await page.evaluate(
            "document.documentElement.scrollWidth > document.documentElement.clientWidth")
        await page.screenshot(path=f"{OUT}/{TAG}-members.png")

        # 막힘·토론
        await page.click('.tab[data-tab="debate"]')
        await page.wait_for_timeout(600)
        await page.screenshot(path=f"{OUT}/{TAG}-debate.png")

        # 사단 허브
        await page.click('.tab[data-tab="hub"]')
        await page.wait_for_timeout(6000)
        report["metrics"]["hubState"] = await page.evaluate("document.getElementById('hubState').innerText")
        report["metrics"]["hubFrameVisible"] = await page.evaluate(
            "!document.getElementById('hubFrame').hidden")
        await page.screenshot(path=f"{OUT}/{TAG}-hub.png")

        # PWA 지표
        await page.click('.tab[data-tab="meeting"]')
        report["pwa"] = await page.evaluate("""async () => {
            const out = {};
            out.manifestLink = document.querySelector('link[rel=manifest]')?.href || null;
            const mf = await fetch('manifest.json').then(r => r.json()).catch(e => ({error: String(e)}));
            out.manifest = mf;
            out.hasSW = 'serviceWorker' in navigator;
            out.swController = !!navigator.serviceWorker.controller;
            out.robotsMeta = document.querySelector('meta[name=robots]')?.content || null;
            out.standalone = matchMedia('(display-mode: standalone)').matches;
            return out;
        }""")
        try:
            await page.evaluate("navigator.serviceWorker.ready.then(()=>true)")
            await page.wait_for_timeout(1500)
            report["pwa"]["swControllerAfterReady"] = await page.evaluate("!!navigator.serviceWorker.controller")
            report["pwa"]["swRegistrations"] = await page.evaluate(
                "navigator.serviceWorker.getRegistrations().then(r => r.map(x => x.active && x.active.state))")
        except Exception as e:
            report["pwa"]["swError"] = str(e)[:200]

        await browser.close()
    print(json.dumps(report, ensure_ascii=False, indent=1))


asyncio.run(main())
