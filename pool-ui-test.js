"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), net = require("node:net");
const { once } = require("node:events"), { spawn } = require("node:child_process");
let playwright; try { playwright = require("playwright"); } catch { playwright = require(path.resolve(path.dirname(process.execPath), "../node_modules/playwright")); }
async function main() {
  const probe = net.createServer(); probe.listen(0, "127.0.0.1"); await once(probe, "listening");
  const port = probe.address().port; await new Promise((resolve) => probe.close(resolve));
  const child = spawn(process.execPath, ["server.js"], { cwd: __dirname, windowsHide: true, env: { ...process.env, PORT: String(port), LOCAL_ONLY: "1", AUTO_OPEN: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  let browser, logs = ""; child.stdout.on("data", (c) => logs += c); child.stderr.on("data", (c) => logs += c);
  const base = `http://127.0.0.1:${port}`, errors = [], out = path.join(__dirname, "test-results");
  try {
    let ready = false;
    for (let n = 0; n < 100; n++) { try { ready = (await fetch(base + "/index.html")).ok; } catch {} if (ready) break; await new Promise((r) => setTimeout(r, 100)); }
    assert(ready, logs);
    browser = await playwright.chromium.launch({ headless: true, args:["--enable-unsafe-swiftshader","--use-gl=angle","--use-angle=swiftshader"], executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
    fs.mkdirSync(out, { recursive: true });
    async function table(width,height){
      const page=await browser.newPage({viewport:{width,height},hasTouch:width<600});
      page.setDefaultTimeout(10000);
      page.on("pageerror",e=>{errors.push(e.message);console.error(e);});
      page.on("console",m=>{if(m.type()==="error")console.error(m.text());});
      page.on("response",r=>{if(r.status()>=400)console.error(r.status(),r.url());});
      await page.goto(base+"/pool.html");
      await page.waitForSelector("#degree:not(:empty)");
      return page;
    }
    async function pixels(page){
      return page.evaluate(()=>{
        const canvas=document.querySelector("#table"), gl=canvas.getContext("webgl2")||canvas.getContext("webgl");
        document.querySelector("#power").dispatchEvent(new Event("input"));
        const a=new Uint8Array(canvas.width*canvas.height*4);
        gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,a);
        let green=0,bright=0,checksum=0;
        for(let i=0;i<a.length;i+=16){
          if(a[i+1]>a[i]+20 && a[i+1]>a[i+2])green++;
          if(a[i]>165 && a[i+1]>150 && a[i+2]>130)bright++;
          checksum+=a[i]+a[i+1]*2+a[i+2]*3;
        }
        return {green,bright,checksum,overflow:document.documentElement.scrollWidth-innerWidth};
      });
    }
    const home=await browser.newPage();
    await home.goto(base+"/index.html");
    assert.equal(await home.locator('a.club-game[href*="gomoku"]').count(),1);
    assert.equal(await home.locator('a.club-game[href="pool.html"]').count(),1);
    await home.locator('a.club-game[href*="gomoku"]').click();
    await home.locator('[data-variant="gomoku3"]').click();
    await home.waitForURL(/game=gomoku3/);
    await home.close();
    for(const [width,height] of [[1440,900],[390,844]]){
      const p=await table(width,height);
      const screenshot=name=>p.screenshot({path:path.join(out,"pool-"+width+"-"+name+".png"),fullPage:true});
      await screenshot("top");
      const a=await pixels(p);console.log(width,"Top",a);assert(a.green>500 && a.bright>20 && a.overflow<=1);
      await p.click("#plus");const degree=await p.inputValue("#power");
      await p.locator("#power").fill("77");
      await p.locator("#spot").click({position:{x:20,y:19}});
      assert.notEqual(await p.textContent("#spinText"),"中杆");
      const aim=await p.textContent("#degree");
      await p.click("#first");await screenshot("first");
      const b=await pixels(p);console.log(width,"First",b);
      assert(b.checksum!==a.checksum && b.green>500 && b.bright>20 && b.overflow<=1);
      assert.equal(await p.inputValue("#power"),"77");assert.equal(await p.textContent("#degree"),aim);
      await p.click("#place");await p.locator("#table").click();
      assert.equal(await p.getAttribute("#place","aria-pressed"),"true");
      await p.click("#place");await p.click("#resetSpin");await p.click("#minus");
      const rect=await p.locator("#table").boundingBox();
      if(width<600){
        await p.tap("#place");
        await p.touchscreen.tap(rect.x+rect.width*.53,rect.y+rect.height*.8);
        assert.equal(await p.getAttribute("#place","aria-pressed"),"false");
        assert.equal(await p.getAttribute("#first","aria-pressed"),"true");
        const cdp=await p.context().newCDPSession(p);
        for(const [type,dx] of [["touchStart",0],["touchMove",35],["touchEnd",0]]){
          await cdp.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:rect.x+160+dx,y:rect.y+100}]});
        }
        await p.waitForFunction(()=>Math.abs(parseFloat(document.querySelector("#degree").value))>1);
        await p.reload();await p.waitForSelector("#degree:not(:empty)");await p.click("#first");
      }
      await p.locator("#power").fill(degree);
      if(width>600)await p.click("#above");
      const before=await pixels(p);
      await p.click("#shoot");await p.waitForTimeout(420);
      assert.notEqual((await pixels(p)).checksum,before.checksum);
      await p.waitForFunction(()=>!document.querySelector("#shoot").disabled);
      await screenshot("after");
      const last=await p.textContent("#outcome");assert(last.length>0);
      await p.reload();await p.waitForSelector("#degree:not(:empty)");assert.equal(await p.textContent("#outcome"),last);
      await p.click("#download");const download=p.waitForEvent("download");
      await p.click('[data-archive="prepare"]');assert((await download).suggestedFilename().startsWith("boardclub-pool-"));
      await p.click('[data-archive="cancel"]');
      if(width<600){await p.setViewportSize({width:844,height:390});await screenshot("landscape");assert((await pixels(p)).overflow<=1);}
      await p.close();
    }
    const a=await table(1280,800), b=await table(390,844);
    for(const p of [a,b]){await p.click("#mode");await p.click("#online");}
    await a.fill("#name","Alice");await a.click("#create");await a.waitForSelector("#copy");
    const code=(await a.textContent("#copy")).trim();assert.match(code,/^H[A-F0-9]{5}$/);
    await a.click("#addBot");await a.click("#roster [data-social-target]");
    await a.click(".reaction-menu [data-reaction]");
    await a.waitForSelector(".avatar-reaction");
    await a.click("#removeBot");await a.click('[data-room-action="confirmKick"]');await a.click('[data-room-action="executeKick"]');
    await a.waitForSelector("#addBot");
    await b.fill("#name","Ben");await b.fill("#code",code);await b.click("#join button");await b.click("#ready");await a.click("#start");
    await a.waitForSelector("#setup",{state:"hidden"});await b.waitForSelector("#setup",{state:"hidden"});
    await b.click("#first");assert(await b.isDisabled("#shoot"));
    await a.click("#shoot");await b.waitForSelector("#turn:text('In play')");
    await a.waitForSelector("#outcome:not(:empty)");await b.waitForSelector("#outcome:not(:empty)");
    assert.equal(await a.textContent("#turn"),await b.textContent("#turn"));
    assert.equal(await a.textContent("#outcome"),await b.textContent("#outcome"));
    assert.notEqual(await a.isDisabled("#shoot"),await b.isDisabled("#shoot"));
    await b.screenshot({path:path.join(out,"pool-online.png"),fullPage:true});
    await a.click("#resign");await a.click("#yes");await b.waitForSelector("#turn:text('Ben')");
    await a.click("#rematch");await b.click("#yes");await b.waitForSelector("#shoot:enabled");
    assert.deepEqual(errors,[]);console.log("Pool UI passed");
  } catch(e){console.error(logs);throw e;} finally{await browser?.close();child.kill();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
