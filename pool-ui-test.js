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
      page.setDefaultTimeout(20000);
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
    async function checkLayout(page,minTableHeight){
      const layout=await page.evaluate(()=>{
        const rect=selector=>document.querySelector(selector).getBoundingClientRect();
        const table=rect("#table");
        const outside=["#minus","#plus","#power","#spot","#cancelShot","#nominate","#again"].filter(selector=>{
          const b=rect(selector);
          return b.width && (b.left<0 || b.right>innerWidth+1 || b.bottom>innerHeight+1 || b.top<0 ||
            (b.left<table.right && b.top<table.bottom && b.right>table.left && b.bottom>table.top));
        });
        return {outside,height:table.height/innerHeight,overflow:document.documentElement.scrollWidth-innerWidth};
      });
      assert.deepEqual(layout.outside,[]);
      assert(layout.height>=minTableHeight && layout.overflow<=1,JSON.stringify(layout));
    }
    async function checkNomination(p,width){
      // The nearest colour is blue. Yellow is half a radian to the left,
      // straight into a middle pocket. Check the call even with guides off.
      await p.evaluate(()=>{
        const key="boardclub-pool-local", state=JSON.parse(sessionStorage.getItem(key));
        const S=Pool.forGame("snooker"),g=state.game=S.createGame(3);
        state.guide="off";state.perspective="first";state.you=0;
        g.balls[0]=[S.W/2,.65];g.balls[16]=[S.W/2,.25];
        g.balls[19]=[S.W/2+.3*Math.sin(.5),.65-.3*Math.cos(.5)];
        const balls=g.balls.slice();balls[1]=null;
        S.settle(g,{first:1,potted:[1],balls});S.validate(g);
        sessionStorage.setItem(key,JSON.stringify(state));
      });
      await p.reload();await p.waitForSelector("#nominate:visible");
      if(width<600){
        const original=p.viewportSize();
        for(const [width,height] of [[844,390],[667,375],[568,320]]){
          await p.setViewportSize({width,height});
          await checkLayout(p,.50);
        }
        await p.setViewportSize(original);
      }
      await checkLayout(p,width<600?.60:.70);
      assert.equal(await p.inputValue("#nominate"),"19");
      const b=await p.locator("#table").boundingBox();
      async function aimYellow(){
        const x=b.x+b.width*.75,y=b.y+b.height*.4;
        await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x-125,y);await p.mouse.up();
        assert.equal(await p.inputValue("#nominate"),"16");
      }
      await aimYellow();
      assert.match(await p.textContent("#ballOn"),/自动切换.*Yellow/);
      assert(await p.isVisible("#colourPick.changed"));
      await p.screenshot({path:path.join(out,"pool-"+width+"-auto-colour.png"),fullPage:true});
      assert((await pixels(p)).overflow<=1);
      await p.selectOption("#nominate","19");
      assert.match(await p.textContent("#ballOn"),/已改选.*Blue/);
      await aimYellow();
      await p.evaluate(()=>{
        const power=document.querySelector("#power");
        power.value=27;power.dispatchEvent(new Event("input"));
      });
      await p.focus("#power");await p.keyboard.press("Enter");
      await p.waitForSelector("#power:enabled");
      const g=await p.evaluate(()=>JSON.parse(sessionStorage.getItem("boardclub-pool-local")).game);
      assert.equal(g.history.at(-1).ball,16);assert.equal(g.history.at(-1).foul,"");
      assert.deepEqual(g.scores,[3,0,0]);assert.equal(g.on,1);
      assert(await p.isHidden("#colourPick"));
    }
    async function checkCamera(page,width,variant){
      const bounds=await page.evaluate(variant=>{
        const table=Pool.forGame(variant), canvas=document.createElement("canvas");
        const original=THREE.WebGLRenderer, shots=[];
        let floor,background,pose;
        // Use the real view and camera, but skip GPU draws while sampling the whole orbit.
        THREE.WebGLRenderer=class extends original {
          constructor(options){
            super(options);
            const render=this.render.bind(this);
            this.render=(scene,camera)=>{
              if(canvas.dataset.pot)return render(scene,camera);
              camera.updateMatrixWorld();
              floor??=scene.getObjectByName("club-floor");
              background??=scene.background;
              if(!floor||scene.getObjectByName("club-floor")!==floor||scene.background!==background||
                  !floor.visible||floor.material.transparent||floor.material.opacity!==1){
                throw Error("Changing stance or perspective replaced the hall or faded out its floor");
              }
              if(!pose.first){
                if(!camera.isOrthographicCamera)throw Error("Top view lost its overhead camera");
                return;
              }
              const eye=camera.position;
              if(!camera.isPerspectiveCamera||eye.y>1||camera.getWorldDirection(new THREE.Vector3()).y<-.61){
                throw Error("First person left the player's eye level");
              }
              if(pose.lift!==1)return;
              if(eye.y<.8||(eye.x>-.2&&eye.x<table.W+.2&&eye.z>-.2&&eye.z<table.H+.2)){
                throw Error("Standing eye must stay outside the rails");
              }
              for(const well of table.wells){
                const p=new THREE.Vector3(well.x,0,well.y).project(camera);
                shots.push(Math.abs(p.x),Math.abs(p.y));
              }
            };
          }
        };
        canvas.id="test-camera";
        canvas.style.cssText="position:fixed;inset:0;z-index:9999;width:100vw;height:55vh";
        document.body.append(canvas);
        let view;
        try{view=createPoolView(canvas,table);}finally{THREE.WebGLRenderer=original;}
        pose={positions:table.createGame().balls,angle:0,lookAngle:0,eyeHeight:.245,zoom:1,first:false,lift:0,showAim:false};
        view.draw(pose);
        pose.first=true;
        for(const lift of [0,.1,.4,.7,.95])view.draw(pose={...pose,lift});
        for(let i=0;i<24;i++)view.draw(pose={...pose,lift:1,lookAngle:i*Math.PI/12});
        if(variant==="heyball"){
          const balls=Array(16).fill(null);balls[0]=[table.W/2,.65];balls[10]=[table.W/2,.24];
          const replay=table.simulate(balls,{angle:-Math.PI/2,power:.37,top:0,side:0});
          const frame=replay.frames.find(f=>f[10]?.[3]>3000);
          const positions=frame.map(p=>p&&p.map((v,i)=>v/(i===2?100:10000)));
          canvas.dataset.pot="true";
          view.draw({...pose,positions,origin:[table.W/2,.34],lift:0,lookAngle:-Math.PI/2,zoom:1.6});
          window.disposeSample=()=>{view.dispose();canvas.remove();};
        }else{view.dispose();canvas.remove();}
        return {length:shots.length,max:Math.max(...shots)};
      },variant);
      assert.equal(bounds.length,24*6*2);assert(bounds.max<.96,JSON.stringify(bounds));
      if(variant==="heyball"){
        await page.locator("#test-camera").screenshot({path:path.join(out,"pool-"+width+"-drop.png")});
        await page.evaluate(()=>window.disposeSample());
      }
    }
    async function pull(p,abort=false){
      const box=await p.locator("#power").boundingBox(), y=box.y+box.height/2;
      await p.mouse.move(box.x+9,y);await p.mouse.down();
      await p.mouse.move(box.x+box.width*.89,y,{steps:4});
      assert(Number(await p.inputValue("#power"))>70);
      if(abort){const b=await p.locator("#cancelShot").boundingBox();await p.mouse.move(b.x+10,b.y+10);}
      await p.mouse.up();
      assert.equal(await p.inputValue("#power"),"0");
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
      await p.click("#startLocal");
      await checkLayout(p,width<600?.68:.75);
      await screenshot("top");
      const a=await pixels(p);console.log(width,"Top",a);assert(a.green>500 && a.bright>20 && a.overflow<=1);
      assert.equal(await p.locator("#shoot,#ready").count(),0);
      if(width<600){
        const box=await p.locator("#table").boundingBox();
        const x=box.x+box.width/2,y=box.y+box.height*.88;
        await p.touchscreen.tap(x,y);
        assert(Math.abs(parseFloat(await p.textContent("#degree")))<1);
        const cdp=await p.context().newCDPSession(p);
        for(const [type,dx] of [["touchStart",0],["touchMove",55],["touchEnd",0]])
          await cdp.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:x+dx,y}]});
        assert(parseFloat(await p.textContent("#degree")) < -10);
        await screenshot("touch-aim");
      }
      await pull(p,true);
      assert(await p.isEnabled("#power"));
      await p.click("#mode");await p.click("#first");await p.selectOption("#guide","medium");
      await p.click("#startLocal");await p.click("#plus");
      assert.equal(await p.textContent("#degree"),"0.02°");
      await p.locator("#spot").click({position:{x:20,y:19}});
      assert.notEqual(await p.textContent("#spinText"),"中杆");
      const aim=await p.textContent("#degree");
      await screenshot("first");
      const b=await pixels(p);console.log(width,"First",b);
      assert(b.checksum!==a.checksum && b.green>500 && b.bright>20 && b.overflow<=1);
      const canvas=await p.locator("#table").boundingBox(), x=canvas.x+100;
      await p.mouse.move(x,canvas.y+220);await p.mouse.down();
      await p.mouse.move(x,canvas.y+60,{steps:3});const high=await pixels(p);
      await p.mouse.move(x,canvas.y+10);await p.mouse.up();
      assert.equal((await pixels(p)).checksum,high.checksum);assert.notEqual(b.checksum,high.checksum);
      assert.equal(await p.getAttribute("#aimMode","aria-pressed"),"true");
      const spin=await p.textContent("#spinText");
      await p.click("#orbitMode");
      assert(await p.isDisabled("#power")&&await p.isDisabled("#spot"));
      assert.equal(await p.getAttribute("#orbitMode","aria-pressed"),"true");
      await screenshot("standing");
      await p.mouse.move(x,canvas.y+110);await p.mouse.down();
      await p.mouse.move(x+canvas.width*.20,canvas.y+111,{steps:4});await p.mouse.up();
      assert.equal(await p.textContent("#degree"),aim);
      assert.notEqual((await pixels(p)).checksum,high.checksum);
      await screenshot("orbit");
      await p.mouse.move(canvas.x+canvas.width*.5,canvas.y+canvas.height*.52);
      await p.mouse.wheel(0,-240);await p.waitForTimeout(150);
      assert.notEqual((await pixels(p)).checksum,high.checksum);
      assert.equal(await p.textContent("#degree"),aim);
      await p.mouse.wheel(0,-900);await p.waitForTimeout(250);
      await screenshot("near");
      await p.mouse.wheel(0,1300);await p.waitForTimeout(250);
      assert.equal(await p.getAttribute("#orbitMode","aria-pressed"),"true");
      await p.click("#aimMode");
      assert.equal((await pixels(p)).checksum,high.checksum);
      assert.equal(await p.textContent("#spinText"),spin);
      await p.mouse.move(x,canvas.y+35);await p.mouse.down();
      await p.mouse.move(x,canvas.y+195,{steps:4});await p.mouse.up();
      assert.equal(await p.textContent("#degree"),aim);
      assert.equal(await p.getAttribute("#aimMode","aria-pressed"),"true");
      await p.click("#place");await screenshot("place");
      const placed=await pixels(p);
      await p.mouse.move(canvas.x+canvas.width/2,canvas.y+canvas.height/2);
      await p.mouse.wheel(0,-480);await p.waitForTimeout(180);
      assert.notEqual((await pixels(p)).checksum,placed.checksum);
      await p.mouse.down();await p.mouse.move(x,canvas.y+100,{steps:3});await p.mouse.up();
      assert.equal(await p.getAttribute("#place","aria-pressed"),"true");
      await screenshot("place-zoom");
      await p.mouse.wheel(0,1500);await p.waitForTimeout(180);
      await p.locator("#table").click({position:{x:canvas.width/2,y:10}});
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
        await p.reload();await p.waitForSelector("#degree:not(:empty)");
      }
      const before=await pixels(p);
      await p.evaluate(()=>{
        window.manualSamples=[];
        const original=THREE.Scene.prototype.onBeforeRender;
        THREE.Scene.prototype.onBeforeRender=function(...args){
          const cue=this.getObjectByName("pool-cue");
          if(cue?.visible&&document.querySelector("#turn").textContent.includes("In play"))
            window.manualSamples.push(cue.position.toArray());
          return original.apply(this,args);
        };
      });
      await pull(p);await p.waitForTimeout(450);await screenshot("watch");
      assert(await p.evaluate(()=>window.manualSamples.some(([x,y,z])=>{
        const [a,b,c]=window.manualSamples[0];return Math.hypot(x-a,y-b,z-c)>.025;
      })),"Manual stroke must advance after release: "+JSON.stringify(await p.evaluate(()=>window.manualSamples)));
      assert.notEqual((await pixels(p)).checksum,before.checksum);
      await p.waitForSelector("#power:enabled");
      await screenshot("after");
      const last=await p.textContent("#outcome");assert(last.length>0);
      await p.reload();await p.waitForSelector("#degree:not(:empty)");assert.equal(await p.textContent("#outcome"),last);
      await p.click("#download");const download=p.waitForEvent("download");
      await p.click('[data-archive="prepare"]');assert((await download).suggestedFilename().startsWith("boardclub-pool-"));
      await p.click('[data-archive="cancel"]');
      await p.click("#resign");await p.click("#yes");
      await p.waitForSelector("#rematch:visible");
      assert.equal(await p.locator("#rackList li").count(),1);
      const winner=await p.locator("#standings>span").filter({hasText:"1 胜"}).locator("b").textContent();
      await p.click("#rematch");
      await p.reload();await p.waitForSelector("#standings b");
      assert.equal(await p.locator("#standings>span").filter({hasText:"1 胜"}).locator("b").textContent(),winner);
      await p.waitForSelector("#rackList li");await screenshot("results");
      await p.click("#download");
      const saved=p.waitForEvent("download");await p.click('[data-archive="prepare"]');
      const record=JSON.parse(fs.readFileSync(await (await saved).path(),"utf8"));
      assert.equal(record.results.length,1);
      assert.deepEqual(record.results[0].players.map(p=>p.seat),[1,0]);
      await p.click('[data-archive="cancel"]');
      assert((await pixels(p)).overflow<=1);
      await checkCamera(p,width,"heyball");
      await checkCamera(p,width,"snooker");
      if(width<600){await p.setViewportSize({width:844,height:390});await screenshot("landscape");assert((await pixels(p)).overflow<=1);}
      await p.close();
    }
    for(const [width,height] of [[1440,900],[390,844]]){
      const p=await table(width,height);
      const snap=name=>p.screenshot({path:path.join(out,"pool-"+width+"-snooker-"+name+".png"),fullPage:true});
      await p.click("#snooker");await p.click("#three");await snap("setup");
      await p.click("#startLocal");
      assert.equal(await p.locator(".points").count(),3);
      await checkLayout(p,width<600?.60:.70);
      assert.match(await p.textContent("#ballOn"),/Red/);
      const top=await pixels(p);assert(top.green>500&&top.overflow<=1);await snap("top");
      await p.click("#mode");await p.click("#first");await p.click("#startLocal");
      await p.waitForTimeout(300);const first=await pixels(p);await snap("first");
      assert(first.green>500&&first.overflow<=1&&first.checksum!==top.checksum);
      const b=await p.locator("#table").boundingBox();
      await p.mouse.move(b.x+b.width/2,b.y+b.height/2);
      await p.click("#orbitMode");await p.waitForTimeout(220);
      await snap("standing");
      assert.equal(await p.getAttribute("#orbitMode","aria-pressed"),"true");
      await p.click("#aimMode");
      await p.focus("#power");await p.keyboard.press("ArrowRight");await p.keyboard.press("Enter");
      await p.waitForSelector("#again:visible");await snap("foul");
      await p.click("#scores");
      assert.equal(await p.locator("#history tbody td").count(),4);
      assert.equal(await p.locator("#history tbody td").nth(2).textContent(),"+4");
      assert.equal(await p.locator("#history tbody td").nth(1).textContent(),"+0");
      assert.equal(await p.locator("#history tbody td").nth(3).textContent(),"+4");
      assert.match(await p.locator("#history .penalty").first().textContent(),/罚 4/);
      assert.deepEqual(await p.locator("#history thead tr:last-child th").allTextContents(),["总分 / Total","0","4","4"]);
      await snap("scores");await p.keyboard.press("Escape");
      await p.click("#again");await p.reload();await p.waitForSelector("#snookerBar:visible");
      assert.equal(await p.locator(".points").count(),3);
      await checkNomination(p,width);
      await p.click("#mode");assert(await p.isHidden("#difficulty"));
      await p.click("#practice");assert.equal(await p.inputValue("#difficulty"),"hard");
      await p.selectOption("#difficulty","normal");await snap("difficulty");
      await p.click("#startAI");
      await p.waitForSelector("#setup:not([open])",{state:"attached"});
      await p.waitForFunction(()=>document.querySelector("#player2").textContent.includes("AI"));
      assert.equal(await p.locator(".points").count(),3);
      assert.equal(await p.locator(".scoreboard .player strong").filter({hasText:"AI"}).count(),2);
      await snap("ai");
      await p.evaluate(()=>{
        window.strokeSamples=[];
        const original=THREE.Scene.prototype.onBeforeRender;
        THREE.Scene.prototype.onBeforeRender=function(...args){
          const cue=this.getObjectByName("pool-cue");
          // The opening miss gives both bots four points. Ignore the human's
          // new forward stroke while the displayed pre-shot scores are zero.
          if(cue?.visible&&parseInt(document.querySelector("#player1 .points")?.textContent)===4&&
             document.querySelector("#turn").textContent.includes("In play")){
            window.strokeSamples.push(cue.position.toArray());
          }
          return original.apply(this,args);
        };
      });
      await p.focus("#power");await p.keyboard.press("ArrowRight");await p.keyboard.press("Enter");
      await p.waitForFunction(()=>window.strokeSamples.length>0);
      await snap("bot-stroke");
      await p.waitForFunction(()=>window.strokeSamples.some(([x,y,z])=>{
        const [u,v,w]=window.strokeSamples[0];
        return Math.hypot(x-u,y-v,z-w)>.025;
      }));
      assert(await p.isDisabled("#power"));
      await p.click("#mode");
      assert(!await p.isVisible("#first"));assert(!await p.isVisible("#guide"));
      assert.match(await p.textContent("#roomView"),/Medium/);
      await p.close();
    }
    const a=await table(1280,800), b=await table(390,844);
    for(const p of [a,b])await p.click("#online");
    await a.selectOption("#guide","off");await a.selectOption("#difficulty","easy");
    await a.fill("#name","Alice");await a.click("#create");await a.waitForSelector("#copy");
    const code=(await a.textContent("#copy")).trim();assert.match(code,/^H[A-F0-9]{5}$/);
    await a.click("#addBot");await a.click("#roster [data-social-target]");
    await a.click(".reaction-menu [data-reaction]");
    await a.waitForSelector(".avatar-reaction");
    await a.click("[data-remove]");await a.click('[data-room-action="confirmKick"]');await a.click('[data-room-action="executeKick"]');
    await a.waitForSelector("#addBot");
    await b.fill("#name","Ben");await b.fill("#code",code);await b.click("#join button");await b.waitForSelector("#roomView:text('Off')");
    assert.match(await b.textContent("#roomView"),/Easy/);await a.click("#start");
    await a.waitForSelector("#setup",{state:"hidden"});await b.waitForSelector("#setup",{state:"hidden"});
    assert(await b.isDisabled("#power"));
    await pull(a);await b.waitForSelector("#turn:text('In play')");
    await a.waitForSelector("#outcome:not(:empty)");await b.waitForSelector("#outcome:not(:empty)");
    assert.equal(await a.textContent("#turn"),await b.textContent("#turn"));
    assert.equal(await a.textContent("#outcome"),await b.textContent("#outcome"));
    assert.notEqual(await a.isDisabled("#power"),await b.isDisabled("#power"));
    await b.screenshot({path:path.join(out,"pool-online.png"),fullPage:true});
    await a.click("#resign");await a.click("#yes");await b.waitForSelector("#turn:text('Ben')");
    assert.match(await b.textContent("#standings"),/Ben1 胜/);
    await a.click("#rematch");await b.click("#yes");await b.waitForSelector("#power:enabled");
    await a.waitForSelector("#standings>span:first-child b:text('Ben')");
    assert.equal(await a.textContent("#standings"),await b.textContent("#standings"));
    assert.equal(await a.locator("#rackList li").count(),1);
    assert.deepEqual(errors,[]);console.log("Pool UI passed");
  } catch(e){console.error(logs);throw e;} finally{await browser?.close();child.kill();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
