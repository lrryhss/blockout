# Always-on Blockout host page (Mojo 2026-12-10): headless Chromium on mojohome holding the shared session (?host=1),
# so the world and Mojo's remote control stay up when nobody has a browser open. Restarts the page if it dies.
import asyncio, time
from playwright.async_api import async_playwright
URL='http://127.0.0.1:8770/?host=1'
async def main():
    async with async_playwright() as p:
        while True:
            b=await p.chromium.launch(args=['--use-angle=vulkan','--enable-features=Vulkan','--enable-gpu','--ignore-gpu-blocklist','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows'])
            pg=await b.new_page(viewport={'width':1600,'height':900})
            pg.on('console',lambda m: print(time.strftime('%H:%M:%S'),'console',m.type,m.text[:300],flush=True) if m.type in ('error','warning') else None)
            pg.on('pageerror',lambda e: print(time.strftime('%H:%M:%S'),'pageerror',str(e)[:300],flush=True))
            await pg.goto(URL); print(time.strftime('%H:%M:%S'),'host page up',flush=True)
            try:
                while not pg.is_closed() and b.is_connected():
                    await asyncio.sleep(10)
                    if int(time.time())%600<10: await pg.screenshot(path='./host_last.png')
            except Exception as e: print('host loop error',e,flush=True)
            print(time.strftime('%H:%M:%S'),'host page died, restarting',flush=True)
            try: await b.close()
            except Exception: pass
            await asyncio.sleep(5)
asyncio.run(main())
