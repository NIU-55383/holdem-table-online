"use strict";
(() => {
  const $ = id => document.getElementById(id), UI = BoardGameUI;
  const uid = () => crypto.getRandomValues(new Uint32Array(4)).join("-");
  let variant="heyball", players=2, E, view;
  function useTable(which){
    const engine=Pool.forGame(which);
    if(E===engine)return;
    E=engine;
    view?.dispose();
    view=createPoolView($("table"),E);
  }
  const localKey = "boardclub-pool-local", tokenKey = "boardclub-pool-session";
  const esc = s => String(s ?? "").replace(/[&<>"']/g,c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  $("name").value = localStorage.getItem("boardclub-name") || "玩家一";
  $("guest").value = "玩家二";
  let selected="third", stance=0, orbit=null, zoom=1, focus=null, pull=null;
  const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
  const smooth=t=>t*t*t*(10+t*(-15+6*t));
  const standing=()=>orbit||game()?.phase==="over"?1:.34*smooth(Math.max(0,stance));
  const looking=()=>angle+(orbit?.yaw||0);
  const guideLabels={off:"关闭 / Off", short:"短 / Short", medium:"中 / Medium", full:"全长 / Full"};
  function localState(seats,perspective=selected,guide=$("guide").value,kind=variant) {
    const names=[$("name").value.trim()||"玩家一",$("guest").value.trim()||"玩家二",$("guest3").value.trim()||"玩家三"];
    return {local:true,perspective,guide,variant:kind,code:"local-"+uid(),host:0,you:0,chat:[],game:Pool.forGame(kind).createGame(seats?.length||players),
      seats:seats || names.slice(0,players).map((name,i)=>({
        name,connected:true,socialId:uid(),avatar:i?null:UI.getAvatar()
      }))};
  }
  function restore() {
    try {
      const data=JSON.parse(sessionStorage.getItem(localKey));
      if(data?.local && Pool.forGame(data.variant).validate(data.game)&&data.seats.length===(data.game.scores?.length||2))
        return {variant:"heyball",guide:"full",perspective:"third",...data};
    } catch {}
    return {...localState(),game:null};
  }
  let state=restore(), ws, connected=false, waiting=false, lastReaction=0, toastTimer;
  useTable(state.variant);
  let angle=0, side=0, top=0, placing=false, cue, replay=null, until=0, rollTimer;
  const game=()=>state.game;
  function persist() {
    if(state.local&&game()?.phase==="over"&&!state.recorded){
      const people=state.seats.map(p=>({id:p.socialId,name:p.name}));
      (state.results??=[]).push(E.result(game(),people));
      state.recorded=true;
    }
    if(state.local) try {if(game())sessionStorage.setItem(localKey,JSON.stringify(state));else sessionStorage.removeItem(localKey);} catch {}
  }
  function notify(message) {
    if($("setup").open) { $("error").textContent=message; return; }
    $("notice").textContent=message; $("notice").hidden=false;
    clearTimeout(toastTimer); toastTimer=setTimeout(()=>$("notice").hidden=true,3100);
  }
  function confirmAction(message,action) {
    $("question").textContent=message;
    $("yes").onclick=()=>{ $("confirm").close(); action(true); };
    $("no").onclick=()=>{ $("confirm").close(); action(false); };
    if(!$("confirm").open) $("confirm").showModal();
  }
  const playlist=["pool-after-hours.mp3","pool-lounge.mp3"];
  const bgm=new Audio(playlist[0]);
  let trackIndex=0;
  bgm.onended=()=>{
    trackIndex=(trackIndex+1)%playlist.length;
    bgm.src=playlist[trackIndex];syncMusic();
  };
  let musicOn=localStorage.getItem("pool-music")!=="off", unlocked=false, hitBuffer;
  fetch("pool-hits.mp3").then(r=>r.arrayBuffer()).then(bytes=>
    new OfflineAudioContext(1,1,44100).decodeAudioData(bytes)).then(b=>hitBuffer=b).catch(()=>null);
  const clips={cue:[.552,.117,1.7,3],clack:[.702,.094,1.08,1.05],rail:[5.622,.122,.65,1.7],pocket:[.88,.30,.75,3]};
  function syncMusic(){
    $("music").setAttribute("aria-pressed",String(musicOn));
    bgm.volume=(trackIndex ? .32 : .42)*audio.volume;
    if(unlocked&&musicOn&&!audio.muted&&game()&&!document.hidden){
      if(bgm.paused)bgm.play().catch(()=>{});
    }else bgm.pause();
  }
  $("music").onclick=()=>{musicOn=!musicOn;localStorage.setItem("pool-music",musicOn?"on":"off");syncMusic();};
  document.addEventListener("visibilitychange",syncMusic);
  const audio=BoardGameAudio.create({
    sounds:{...BoardGameAudio.durations,cue:.09,rail:.19,clack:.09,softRail:.19,softClack:.09,pocket:.15},
    render(ctx,dest,kind) {
      if(Object.hasOwn(BoardGameAudio.durations,kind)) return BoardGameAudio.synthesize(ctx,dest,kind);
      const soft=kind==="softRail"||kind==="softClack";
      if(soft)kind=kind==="softRail"?"rail":"clack";
      const volume=soft?.43:1;
      if(hitBuffer){
        const [offset,length,rate,peak]=clips[kind], src=ctx.createBufferSource(), gain=ctx.createGain();
        src.buffer=hitBuffer;src.playbackRate.value=rate;
        const duration=length/rate,level=peak*volume;
        gain.gain.value=level;gain.gain.setValueAtTime(level,ctx.currentTime+duration*.72);
        gain.gain.linearRampToValueAtTime(0,ctx.currentTime+duration);
        let body;
        if(kind==="rail"||kind==="clack"){
          const rail=kind==="rail",filter=ctx.createBiquadFilter();
          filter.type=rail?"lowpass":"highpass";filter.frequency.value=rail?830:1150;
          src.connect(filter).connect(gain);
          if(rail){
            // The rubber cushions absorb the sharp click; the frame resonates briefly.
            const t=ctx.currentTime,envelope=ctx.createGain();
            body=ctx.createOscillator();
            body.frequency.setValueAtTime(175,t);body.frequency.exponentialRampToValueAtTime(86,t+.085);
            envelope.gain.setValueAtTime(.16,t);envelope.gain.exponentialRampToValueAtTime(.0001,t+.105);
            body.connect(envelope).connect(gain);body.start(t);body.stop(t+.11);
          }
        }else src.connect(gain);
        gain.connect(dest);src.start(0,offset,length);
        return {duration,stop(){src.stop();src.disconnect();body?.disconnect();gain.disconnect();}};
      }
      const osc=ctx.createOscillator(), gain=ctx.createGain(), t=ctx.currentTime;
      const f={cue:740,rail:190,clack:1400,pocket:280}[kind], duration=kind==="pocket"?.15:.07;
      osc.type="triangle"; osc.frequency.setValueAtTime(f,t); osc.frequency.exponentialRampToValueAtTime(.23*f,t+duration);
      gain.gain.setValueAtTime(.32*volume,t);gain.gain.exponentialRampToValueAtTime(.0001,t+duration);
      osc.connect(gain).connect(dest); osc.start(t);osc.stop(t+duration);
      return {duration,stop(){osc.disconnect();gain.disconnect();}};
    }
  });
  for(const type of ["pointerdown","keydown"]) document.addEventListener(type,()=>{audio.unlock();unlocked=true;syncMusic();},true);
  function soundIcon() {
    syncMusic();
    $("sound").innerHTML='<i data-lucide="'+(audio.muted?"volume-x":"volume-2")+'"></i>';
    $("sound").setAttribute("aria-pressed",String(!audio.muted)); lucide.createIcons();
  }
  $("sound").onclick=()=>{audio.setMuted(!audio.muted);soundIcon();};
  const social=UI.mountInteractions(()=>({code:state.code,players:state.seats,you:state.seats[state.you]?.socialId,connected:state.local||connected}),send,{audio,onSoundChange:soundIcon});
  const management=UI.mountRoomControl(()=>state.local?null:state.control,send,()=>$("management"));
  const archives=BoardGameArchives.mount({game:"pool",send,name:()=>$("name").value,anchor:$("archive"),
    view:()=>state.local?{code:state.code,host:"local",you:"local",started:!!game()&&!replay,seats:state.seats}:state.control,
    local:{active:()=>!!state.local,snapshot:()=>({format:"boardclub-save",version:1,game:"pool",savedAt:new Date().toISOString(),positions:state.seats.map((_,i)=>i),config:{variant:state.variant,perspective:state.perspective,guide:state.guide},progress:game(),
      results:E.saveResults(state.results,state.seats.map(p=>p.socialId))}),
      finish:()=>setState({...localState(),game:null})}});
  function send(data) {
    if(state.local && data.type==="reaction"){
      const from=state.seats[state.you],to=state.seats.find(p=>p.socialId===data.target);
      if(!to||from===to||!GameSocialData.reactions[data.kind]||Date.now()-lastReaction<1000)return false;
      lastReaction=Date.now();
      social.receive({type:"reaction",id:uid(),room:state.code,from:from.socialId,to:to.socialId,fromName:from.name,toName:to.name,kind:data.kind});return true;
    }
    if(state.local && data.type==="profile"){
      state.seats[state.you].avatar=AvatarData.normalize(data.avatar);persist();render();return true;
    }
    if(ws?.readyState!==WebSocket.OPEN || (!connected && data.type!=="hello")) {notify("尚未连接 / Not connected");return false;}
    ws.send(JSON.stringify(data));return true;
  }
  function connect() {
    if(!/^https?:$/.test(location.protocol)) return;
    ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/pool-ws");
    ws.onopen=()=>send({type:"hello",token:sessionStorage.getItem(tokenKey)});
    ws.onclose=e=>{
      connected=false;waiting=false;
      if(e.code===4001){
        sessionStorage.removeItem(tokenKey);
        if(!state.local)setState(restore());
        notify("此座位已在其他标签页连接 / Seat connected in another tab");
      }
      render();setTimeout(connect,1700);
    };
    ws.onmessage=({data})=>{
      const m=JSON.parse(data);
      if(archives.receive(m))return;
      switch(m.type){
        case "welcome":
          connected=true;
          if(!state.local && m.token!==sessionStorage.getItem(tokenKey)){
            setState(restore());notify("原房间已失效 / Previous session expired");
          }
          sessionStorage.setItem(tokenKey,m.token);render();break;
        case "state":setState(m);break;
        case "shot":if(m.code===state.code) play(m);break;
        case "reaction":social.receive(m);break;
        case "left":$("setup").close();$("chat").close();setState(restore());if(m.reason)notify(m.reason);break;
        case "error":waiting=false;notify(m.message);render();break;
      }
    };
  }
  function setState(next) {
    const change=state.code!==next.code || state.rack!==next.rack || !!game()!==!!next.game;
    const revision=game()?.revision!==next.game?.revision;
    const oldRequest=state.pending?.id;
    if(change || revision || oldRequest!==next.pending?.id) $("confirm").close();
    if(change){ replay=null;stance=0;orbit=null;zoom=1;focus=null; $("setup").close(); $("chat").close(); }
    if(change)$("ledger").close();
    useTable(next.variant);
    state=next;waiting=false;persist();
    if(!game() && change) openSetup();
    if(game() && change) $("setup").close();
    if(!state.local) {
      until=performance.now()+state.rolling;
      clearTimeout(rollTimer);
      if(state.rolling) rollTimer=setTimeout(render,state.rolling+20);
    } else until=0;
    if(!replay && (change || revision)) resetShot();
    render();
    if(state.pending && state.pending.id!==oldRequest && state.pending.from!==state.you) respond();
  }
  function respond(){
    const id=state.pending.id;
    confirmAction("对方邀请换边再来一局 / Swap sides and play again?",accept=>send({type:"respond",id,accept}));
  }
  const busy=()=>!!replay || !!waiting || performance.now()<until;
  const canPlay=()=>!busy() && game()?.phase==="playing" && !state.control?.paused && !state.pending &&
    (state.local || (connected && game().current===state.you && !state.seats[state.you]?.auto));
  function closest(g,from=cue){
    const d=i=>Math.hypot(g.balls[i][0]-from[0],g.balls[i][1]-from[1]);
    return E.targets(g).sort((a,b)=>d(a)-d(b))[0];
  }
  function startingAngle(g){
    if(g?.phase!=="playing"||g.hand==="break")return 0;
    const from=g.balls[0];
    const nearest=E.snooker&&!g.revision?[g.balls[15][0],g.balls[15][1]+1.55*E.R]:g.balls[closest(g,from)];
    return Math.atan2(nearest[1]-from[1],nearest[0]-from[0]);
  }
  function resetShot() {
    clearPull();placing=false;side=top=0;cue=game()?.balls[0];
    angle=startingAngle(game());
    focus=null;zoom=1;orbit=null;
    stance=game()?.phase==="over"?1:0;
  }
  function draw() {
    const positions=replay?.positions || (game() || E.createGame()).balls.slice();
    if(!replay && cue) positions[0]=cue;
    const first=!placing&&state.perspective==="first";
    const cueOffset=replay?replay.cueOffset:waiting?E.pullDistance(waiting.power):null;
    view.draw({positions,angle,side,top,first,orbit,cueOffset,layout:replay?.layout,
      eyeHeight:.165+.071*Math.min(0,stance),lookAngle:replay?.yaw??looking(),
      zoom:placing?placing.zoom:zoom,focus:placing?placing.focus:focus,guide:state.guide,lift:first?(replay?.lift??standing()):0,power:Number($("power").value)/100,
      moving:!!replay&&!replay.preparing,returning:replay?.settle,origin:replay?.origin,showAim:canPlay()&&!placing});
  }
  function strokeOffset(stroke,ms,travel,reduced){
    const reach=stroke.manual?E.pullDistance(stroke.power):.065+.16*stroke.power;
    if(reduced)return ms<0?.012:null;
    // Feather, pause, draw, then accelerate through the original cue-ball position.
    if(ms<0){
      const t=1+ms/stroke.windup;
      if(stroke.manual)return reach*(1-t*t);
      if(t<.5)return .012+.045*Math.sin(t*2*Math.PI)**2;
      if(t<.88)return .012+(reach-.012)*smooth((t-.5)/.38);
      return reach*(1-((t-.88)/.12)**2);
    }
    if(ms>=300)return null;
    const follow=Math.min(travel*.8,reach*.55*(1-Math.exp(-ms/40)));
    return -follow+.32*smooth(clamp((ms-92)/208,0,1));
  }
  function play(data,before=game()) {
    const {frames,duration,sounds,stroke}=data;
    const origin=frames[0][0].slice(0,2).map(x=>x/10000);
    $("notice").hidden=true;
    clearPull();
    const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
    const first=state.perspective==="first",initial=first?standing():0;
    const from=looking(),yaw=stroke?.angle??from;
    const turn=Math.atan2(Math.sin(yaw-from),Math.cos(yaw-from));
    const shot=replay={origin,before,yaw,lift:initial,preparing:!!stroke};
    const rise=Math.min(1080,duration*.9),returnTime=reduced?0:first?1150:440;
    if(stroke){
      shot.layout=frames[0].map(p=>p&&[p[0]/10000,p[1]/10000]);
      angle=stroke.angle;side=stroke.side;top=stroke.top;
      if(!stroke.manual||orbit){stance=0;orbit=null;zoom=1;focus=null;}
    }
    placing=false;
    if(stroke){
      shot.positions=shot.layout;
      shot.cueOffset=strokeOffset(stroke,-stroke.windup,0,reduced);
      shot.yaw=from;
    }
    const start=performance.now()+(stroke?.windup||0);
    let index=0;
    function frame(){
      if(replay!==shot)return;
      // Never drop the frame where the tip meets the white, even if a slow
      // renderer skips the whole forward stroke. Catch up on the next frame.
      let elapsed=performance.now()-start;
      if(shot.preparing&&elapsed>=0&&!reduced)elapsed=0;
      if(elapsed>=duration+returnTime){
        replay=null;resetShot();render();return;
      }
      shot.preparing=elapsed<0;
      const t=clamp((elapsed/rise-.14)/.86,0,1);
      const base=stroke&&!stroke.manual?0:initial;
      shot.lift=reduced?1:base+(1-base)*smooth(t);
      if(stroke){
        const lineUp=reduced?1:smooth(clamp((elapsed+stroke.windup)/Math.min(520,stroke.windup),0,1));
        shot.yaw=from+turn*lineUp;
        if(shot.preparing&&!stroke.manual)shot.lift=initial*(1-lineUp);
      }
      if(elapsed>=duration){
        if(!shot.returning){
          shot.returning=true; resetShot();
          shot.positions=game().balls;shot.origin=cue;shot.layout=null;
          shot.cueOffset=null;
          shot.turn=Math.atan2(Math.sin(angle-yaw),Math.cos(angle-yaw));
        }
        const f=(elapsed-duration)/returnTime;
        const pivot=first?.42*Math.min(1,Math.abs(shot.turn)):0;
        shot.yaw=yaw+shot.turn*smooth(clamp(f/(pivot||1),0,1));
        shot.settle=smooth(clamp((f-pivot)/(1-pivot),0,1));
        shot.lift=game().phase==="over"&&first?1:1-shot.settle;
        draw();requestAnimationFrame(frame);return;
      }
      const pos=Math.max(0,elapsed)/duration*(frames.length-1), n=Math.floor(pos), f=pos-n;
      shot.positions=frames[n].map((a,i)=>{
        if(!a)return null;
        const b=frames[n+1][i]||a;
        return a.map((x,k)=>(x+((b[k]??x)-x)*f)/(k===2?100:10000));
      });
      if(stroke){
        const p=shot.positions[0];
        const travel=p?(p[0]-origin[0])*Math.cos(yaw)+(p[1]-origin[1])*Math.sin(yaw):0;
        shot.cueOffset=strokeOffset(stroke,elapsed,Math.max(0,travel),reduced);
      }
      while(!shot.preparing && index<sounds.length && sounds[index][0]<=pos*6){
        const [tick,kind,strength=1]=sounds[index++];
        if(pos*6-tick<22)audio.play(strength<.56?(kind==="rail"?"softRail":"softClack"):kind);
      }
      draw();requestAnimationFrame(frame);
    }
    render();requestAnimationFrame(frame);
  }
  function shoot(){
    if(!canPlay()||placing||orbit||!Number($("power").value))return;
    const g=game(), data={type:"move",rack:state.rack,revision:g.revision,angle,side,top,power:Number($("power").value)/100,...(g.hand?{cue}:{})};
    if(E.snooker&&!$("nominate").hidden&&$("nominate").value)data.nominate=Number($("nominate").value);
    clearPull();
    if(!state.local){waiting=send(data)&&data;render();return;}
    try {
      const before={...g,history:g.history?.slice()};
      const shot=E.move(g,g.current,data);state.you=g.current;persist();play(shot,before);
    } catch(error){notify(error.message);controls();}
  }
  function controls() {
    $("above").setAttribute("aria-pressed",String(selected==="third"));
    $("first").setAttribute("aria-pressed",String(selected==="first"));
    const modes=state.perspective==="first"&&!placing&&!!game()&&(!!replay||game().phase==="playing");
    $("cameraMode").hidden=!modes;$("perspective").hidden=modes;
    $("aimMode").setAttribute("aria-pressed",String(!orbit));
    $("orbitMode").setAttribute("aria-pressed",String(!!orbit));
    $("aimMode").disabled=$("orbitMode").disabled=busy()||!!pull;
    $("perspective").textContent=state.perspective!=="first"?"第三人称 / Top view":"第一人称 / First person";
    if(placing)$("perspective").textContent="摆球 / Placement · "+placing.zoom.toFixed(1)+"×";
    $("place").setAttribute("aria-pressed",String(!!placing));
    $("place").querySelector("span").textContent=placing?"取消摆球 / Cancel":"摆白球 / Place cue";
    $("degree").value=(angle*180/Math.PI).toFixed(2)+"°";
    $("dial").setAttribute("aria-valuenow",(angle*180/Math.PI).toFixed(2));
    $("dial").style.backgroundPosition=(angle*1600)+"px center";
    if(!canPlay()||placing)clearPull();
    $("powerText").value=$("power").value+"%";
    $("power").style.setProperty("--pull",$("powerText").value);
    $("cancelShot").disabled=!pull&&!Number($("power").value);
    const dot=$("spot").querySelector("i");
    dot.style.left=(50+side*40)+"%";dot.style.top=(50-top*40)+"%";
    $("spinText").textContent=(side<-.06?"左":side>.06?"右":"")+(top<-.06?"低杆":top>.06?"高杆":Math.abs(side)>.06?"塞":"中杆");
    const enabled=canPlay()&&!orbit;
    for(const id of ["minus","plus","power","spot","resetSpin"])$(id).disabled=!enabled||!!placing||(!!pull&&id!=="power");
    $("dial").setAttribute("aria-disabled",String(!enabled||!!placing));
    $("place").disabled=!!pull||!enabled||!game()?.hand;
    $("nominate").disabled=$("again").disabled=!!pull||!enabled||!!placing;
    draw();
  }
  function player(id,lobby=false) {
    const p=state.seats[id];
    if(!p || p.vacant)return '<small>空位 / Open seat</small>';
    const own=state.you===id, live=state.local||p.connected&&(connected||!own);
    let text=live?"在线 / Online":"离线 / Offline";
    if(p.auto)text+=" · Auto";
    return '<div class="player">'+UI.avatar(p,live,"game-avatar",own)+'<div><strong>'+esc(p.name)+(p.bot?" · AI":own&&!state.local?" · 你":"")+'</strong><small>'+text+'</small></div></div>';
  }
  function track(id,g){
    const group=g?.groups?.[id];
    if(g&&E.snooker)return '<div class="points">'+g.scores[id]+'<small>'+
      (g.resigned.includes(id)?"离场 / Out":id===g.current?"单杆 / Break "+g.run:"分 / Pts")+'</small></div>';
    if(!g)return "";
    if(!group)return '<small class="group">未分组 / Open</small>';
    const list=g.balls.flatMap((p,n)=>p && E.group(n)===group?[n]:[]);
    return '<div class="track"><small class="group">'+(!list.length?"黑八 / 8-ball":group==="solid"?"全色球 / Solids":"花色球 / Stripes")+'</small>'+(list.length?list:[8]).map(n=>'<span class="token '+E.group(n)+'" style="--ball:'+view.colors[n]+'"><b>'+n+'</b></span>').join("")+'</div>';
  }
  const ballNames=["彩球 / Colour","红 / Red","黄 / Yellow","绿 / Green","棕 / Brown","蓝 / Blue","粉 / Pink","黑 / Black"];
  const nameOf=i=>state.seats[i]?.name||"#"+(i+1);
  function potText(row){
    if(!row.pots.length)return "未进球 / No pot";
    const counts=new Map();
    for(const id of row.pots){
      const v=E.points(id);
      counts.set(v,(counts.get(v)||0)+1);
    }
    return [...counts].map(([v,n])=>ballNames[v]+" × "+n).join(" · ");
  }
  function detail(row){
    const penalty=Math.max(...row.delta);
    const shot=potText(row)+(row.foul?" · "+row.foul+" · 罚 "+penalty+" / Foul":"");
    return nameOf(row.id)+(row.foul?" +0":"")+" · "+shot+
      row.delta.map((n,i)=>n?" · "+nameOf(i)+" +"+n:"").join("");
  }
  function ledger(g){
    const headers=state.seats.map((p,i)=>'<th scope="col">'+esc(nameOf(i))+'</th>').join("");
    const lines=g.history.slice().reverse().map(row=>{
      const note=row.foul?'罚 '+Math.max(...row.delta)+' / Foul · '+row.foul:
        row.run?'单杆 / Break '+row.run:'换人 / Turn passes';
      const substituted=row.freeBall?"自由球 / Free ball · ":"";
      return '<tr><td><strong>'+esc(nameOf(row.id))+'</strong><small>'+substituted+potText(row)+
        '</small><small'+(row.foul?' class="penalty"':'')+'>'+esc(note)+'</small></td>'+
        row.delta.map((n,i)=>'<td class="'+(n?'gain':row.foul&&i===row.id?'penalty':'')+'">'+(n||i===row.id?'+'+n:'0')+'</td>').join("")+'</tr>';
    });
    $("history").innerHTML='<table><thead><tr><th>本杆 / Shot</th>'+headers+'</tr><tr><th>总分 / Total</th>'+
      g.scores.map(n=>'<th>'+n+'</th>').join("")+'</tr></thead><tbody>'+lines.join("")+'</tbody></table>';
  }
  $("scores").onclick=()=>{ledger(replay?.before||game());$("ledger").showModal();$("history").scrollTop=0;};
  let colourTimer;
  function paintColour(change){
    const select=$("nominate"),pick=$("colourPick");
    const id=Number(select.value);
    pick.style.setProperty("--colour",id?view.colors[id]:"transparent");
    pick.querySelector("span").hidden=!id;
    if(!change)return;
    clearTimeout(colourTimer);
    pick.classList.add("changed");
    $("ballOn").textContent=(change==="auto"?"自动切换 / Auto":"已改选 / Changed")+
      (id?" · "+ballNames[E.points(id)]:"");
    colourTimer=setTimeout(()=>{
      pick.classList.remove("changed");
      if(E.snooker&&game()&&!busy())snookerBar(game());
    },1800);
  }
  function trackColour(){
    const g=game(),select=$("nominate");
    if(!E.snooker||g.on!==0||g.free||select.hidden)return;
    // Nomination follows the first direct contact, independently of the
    // visible guide length. Never switch through a red or beyond a cushion.
    const hit=E.trace(g.balls,...cue,Math.cos(angle),Math.sin(angle),Math.hypot(E.W,E.H));
    if(hit.kind!=="ball"||!E.colours.includes(hit.index)||hit.index===Number(select.value))return;
    select.value=String(hit.index);
    paintColour("auto");
  }
  function snookerBar(g){
    const active=E.snooker&&!!g;
    $("snookerBar").hidden=!active;
    if(!active){$("ledger").close();return;}
    if($("ledger").open)ledger(g);
    const mine=canPlay(), select=$("nominate"),pick=$("colourPick");
    $("again").hidden=!g.again||!mine;
    pick.hidden=select.hidden=!mine||(!g.free&&g.on!==0);
    const turn=state.code+":"+g.revision+":"+state.rack;
    if(select.hidden||select.dataset.turn!==turn){
      clearTimeout(colourTimer);pick.classList.remove("changed");
    }
    if(!pick.classList.contains("changed"))$("ballOn").textContent=busy()?"":g.phase==="over"?"本局结束 / Frame over":
      (g.hand?"D 区 / In hand · ":"")+(g.free?"自由球 / Free ball · ":"")+
      "目标 "+ballNames[g.on]+" · 红球 "+E.left(g);
    if(!select.hidden&&select.dataset.turn!==turn){
      select.dataset.turn=turn;
      select.replaceChildren();
      if(g.free)select.add(new Option("正常击球 / Normal",""));
      for(const id of E.colours.slice().reverse())if(g.balls[id]&&E.points(id)!==g.on)
        select.add(new Option(ballNames[E.points(id)]+" · "+(g.free?g.on:E.points(id)),id));
      if(!g.on)select.value=String(closest(g));
      paintColour();
      trackColour();
    }
  }
  $("nominate").onchange=()=>{
    paintColour("manual");
    if(!$("nominate").value)return;
    const p=game().balls[+$("nominate").value];
    if(p&&p!==cue)rotate(Math.atan2(p[1]-cue[1],p[0]-cue[0]),false);
  };
  $("again").onclick=()=>{
    if(!canPlay()||pull)return;
    const g=game();
    if(!state.local)return send({type:"playAgain",rack:state.rack,revision:g.revision});
    E.playAgain(g,state.you,g.revision);state.you=g.current;resetShot();persist();render();
  };
  function roomResults(g){
    const panel=$("results");
    panel.hidden=!g;
    if(!g)return;
    const results=state.results||[];
    const shown=g.phase==="over"&&busy()?results.slice(0,-1):results;
    const players=new Map();
    for(const p of state.seats)if(p&&!p.vacant)players.set(p.socialId,{name:p.name,wins:0,losses:0});
    for(const result of shown)result.players.forEach((p,i)=>{
      const total=players.get(p.id);
      if(total)total[i===result.winner?"wins":"losses"]++;
    });
    $("recordCount").textContent="共 "+shown.length+" 局 / "+shown.length+(shown.length===1?" rack":" racks");
    $("standings").innerHTML=Array.from(players.values(),p=>'<span><b>'+esc(p.name)+'</b>'+
      '<em>'+p.wins+' 胜 / W</em><small>'+p.losses+' 负 / L</small></span>').join("");
    $("pastRacks").hidden=!shown.length;
    $("rackList").innerHTML=shown.map(({players,winner,scores},i)=>{
      const names=players.map(p=>esc(p.name)+(p.bot?" (AI)":""));
      const score=scores?'<br>'+players.map((p,n)=>names[n]+' '+scores[n]).join(' · '):
        ' · '+names[1-winner]+' 负 / Lost';
      return '<li><span>第 '+(i+1)+' 局 / Rack '+(i+1)+'</span><span><strong>'+names[winner]+
        ' 胜 / Wins</strong>'+score+'</span></li>';
    }).reverse().join("");
  }
  function render(){
    syncMusic();
    const g=game(), me=state.you, host=me===state.host, local=state.local;
    const over=g?.phase==="over"&&!busy(), actor=state.seats[over?g.winner:g?.current]?.name || "";
    $("title").innerHTML=!g&&local?"台球 <small>Billiards</small>":E.snooker?"斯诺克 <small>Snooker</small>":"中式八球 <small>Heyball</small>";
    $("player2").hidden=state.seats.length!==3;
    document.querySelector(".scoreboard").classList.toggle("three",state.seats.length===3);
    const visible=replay?.before||g;
    roomResults(g);
    snookerBar(visible);
    for(const id of state.seats.keys()){
      const target=$("player"+id);
      target.innerHTML=player(id)+track(id,visible);
      target.classList.toggle("active",!busy() && (over?g.winner:g?.current)===id);
    }
    $("turn").textContent=!local&&!connected?"正在重连 / Reconnecting":!g?"等待开局 / Lobby":
      state.control?.paused?"已暂停 / Paused":busy()?"击球中 / In play":over?actor+" 胜利 / "+actor+" wins":
      actor+(g.hand==="break"?" 开球 / Break":" 击球 / To shoot");
    const free=!busy()&&!state.control?.paused&&!over&&(g?.hand==="free"||g?.hand==="kitchen");
    $("outcome").textContent=busy()?"":g?.reason||"";
    $("turn").parentElement.classList.toggle("foul",free);
    if(free)$("turn").textContent=actor+(g.hand==="kitchen"?" · 线后自由球 / Behind the line":" · 全台自由球 / Ball in hand");
    $("place").classList.toggle("free",free);
    $("status").textContent=!g||over||busy()?"":E.snooker?g.tie?"重摆黑球 / Re-spotted black":"":placing?"选择白球位置 / Place the cue ball":
      g.hand==="break"||g.hand==="kitchen"?"开球线后摆球 / Behind the head string":
      g.hand?"全台自由球 / Ball in hand":!g.groups[g.current]?"开放球局 / Open table":
      E.targets(g)[0]===8?"黑八 / 8-ball":g.groups[g.current]==="solid"?"全色球 / Solids":"花色球 / Stripes";
    if(g&&E.snooker&&!busy()){
      const row=g.history.at(-1);
      $("turn").parentElement.classList.toggle("foul",!!row?.foul&&g.again);
      if(row&&!g.reason.startsWith("认输")&&!g.reason.startsWith("犯规方"))$("outcome").textContent=detail(row);
      $("place").classList.toggle("free",g.hand==="d");
    }
    $("modeText").textContent=local?"球局 / Match":state.code;
    $("entry").hidden=!local;$("lobby").hidden=!!local;
    $("leave").hidden=$("chatBtn").hidden=!!local;
    $("download").hidden=$("save").hidden=!local||!g;
    $("download").disabled=$("save").disabled=busy();
    $("mode").disabled=!!local&&busy();
    $("resign").hidden=!g||over||g.resigned?.includes(me);
    $("resign").disabled=busy()||state.control?.paused||(!local&&!connected);
    $("cancelShot").hidden=over;$("rematch").hidden=!over;
    $("rematch").textContent=!state.pending?"再来一局 / Rematch":state.pending.from===me?"取消邀请 / Cancel":"回应邀请 / Respond";
    if(!local){
      $("copy").querySelector("span").textContent=state.code;
      $("roster").innerHTML=state.seats.map((p,i)=>'<div class="players">'+player(i,true)+(host && !g && p?.bot?'<button class="tool" id="removeBot'+i+'" data-remove="'+i+'" title="移除机器人 / Remove bot"><i data-lucide="x"></i></button>':"")+'</div>').join("");
      $("addBot").hidden=!host||!!g||!state.seats.includes(null);
      const level=$("difficulty").querySelector('option[value="'+state.difficulty+'"]');
      $("roomView").textContent=(E.snooker?"斯诺克 / Snooker":"中八 / Heyball")+" · "+(state.perspective==="first"?"第一人称 / First person":"第三人称 / Top view")+" · 辅助线 "+guideLabels[state.guide]+
        (level?" · AI "+level.textContent:"");
      $("start").hidden=!host||!!g;$("start").disabled=!state.seats.every(p=>p?.connected);
      $("messages").innerHTML=state.chat.map(m=>'<p><strong>'+esc(state.seats[m.playerId]?.name)+'</strong> '+esc(m.text)+'</p>').join("");
      $("messages").scrollTop=$("messages").scrollHeight;
    }
    social.sync();management.sync();lucide.createIcons();controls();
  }

  function rotate(a,autoNominate=true) {
    if(!canPlay()||placing||orbit)return;
    angle=Math.atan2(Math.sin(a),Math.cos(a));
    if(autoNominate)trackColour();
    controls();
  }
  function drag(el,handle) {
    let last=null;
    el.onpointerdown=e=>{
      if(!canPlay() || !e.isPrimary || e.button!==0)return;
      el.setPointerCapture(e.pointerId);last=e.clientX;handle(e,0);
    };
    el.onpointermove=e=>{
      if(last===null || !el.hasPointerCapture(e.pointerId) || !canPlay())return;
      handle(e,e.clientX-last);last=e.clientX;
    };
    el.onlostpointercapture=()=>{last=null;};
  }
  drag($("dial"),(_,dx)=>rotate(angle+dx*.0006));
  const table=$("table"), fingers=new Map();
  let axis="", pinch=0;
  function setOrbit(on){
    if(busy()||placing||pull||on===!!orbit)return;
    fingers.clear();axis="";
    orbit=on?{yaw:0,height:.91,zoom:1,focus:null}:null;
    controls();
  }
  $("aimMode").onclick=()=>setOrbit(false);
  $("orbitMode").onclick=()=>setOrbit(true);
  function magnify(ratio,e){
    if(!game()||busy()||pull)return;
    if(placing){
      const next=clamp(placing.zoom*ratio,1,5);
      if(next===placing.zoom)return;
      const p=view.point(e),center=view.center();
      placing.focus=p.map((v,i)=>v+(center[i]-v)*placing.zoom/next);
      placing.zoom=next;
      controls();return;
    }
    if(orbit){
      const next=clamp(orbit.zoom*ratio,1,1e5);
      if(next===orbit.zoom)return;
      if(next>orbit.zoom){
        const point=view.inspect(e);
        const weight=(next-orbit.zoom)/(next-1);
        orbit.focus=orbit.focus?orbit.focus.lerp(point,weight):point;
      }
      orbit.zoom=next;
      if(next===1)orbit.focus=null;
      draw();return;
    }
    const prev=zoom;
    if(state.perspective==="first"){
      const distance=clamp(Math.log(zoom)-Math.max(0,stance)+Math.log(ratio),-1,Math.log(1.45));
      zoom=Math.exp(Math.max(0,distance));
      stance=distance<0?-distance:Math.min(0,stance);
      controls();return;
    }
    zoom=clamp(zoom*ratio,1,2.8);
    if(zoom===prev)return;
    const p=view.point(e), base=focus||[E.W/2,E.H/2];
    focus=p.map((v,i)=>base[i]+(v-base[i])*(1-prev/zoom));
    draw();
  }
  table.addEventListener("wheel",e=>{
    if(!game())return;
    const pixels=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?table.clientHeight:1);
    e.preventDefault();magnify(Math.exp(-pixels*(state.perspective==="first" ? .0024 : .0014)),e);
  },{passive:false});
  table.onpointerdown=e=>{
    if(!game()||busy()||pull||e.button!==0)return;
    table.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId,e);
    if(fingers.size===2){
      const [a,b]=fingers.values();pinch=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);axis="pinch";
    }else if(fingers.size===1)axis="";
  };
  function placeAt(e){
    if(!canPlay())return;
    const p=view.point(e);
    if(!p||!E.legalSpot(game().balls,p,game().hand))return notify(E.snooker?"请选择 D 区内的空位 / Place inside the D":game().hand==="free"?"这里不能摆球 / Invalid spot":"请选择开球线后的空位 / Choose an open spot behind the line");
    cue=p;placing=false;$("notice").hidden=true;render();
  }
  function release(e){
    const last=fingers.get(e.pointerId);
    if(e.type==="pointerup"&&last&&fingers.size===1&&!axis){
      if(placing)placeAt(e);
      else if(state.perspective!=="first")aimAt(e);
    }
    fingers.delete(e.pointerId);
  }
  table.onpointercancel=table.onpointerup=table.onlostpointercapture=release;
  function aimAt(e){
    if(!canPlay())return;
    const p=view.point(e);
    if(!p)return;
    const dx=p[0]-cue[0],dy=p[1]-cue[1],touch=e.pointerType==="touch";
    // A finger holds the butt behind the white; a mouse points at the target.
    if(Math.hypot(dx,dy)>(touch?E.R*1.4:.02))
      rotate(touch?Math.atan2(-dy,-dx):Math.atan2(dy,dx));
  }
  table.onpointermove=e=>{
    const last=fingers.get(e.pointerId);
    if(!last||busy()||pull)return;
    if(axis==="pinch"){
      fingers.set(e.pointerId,e);
      if(fingers.size!==2)return;
      const [a,b]=fingers.values(),d=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
      if(pinch&&d)magnify(d/pinch,{clientX:(a.clientX+b.clientX)/2,clientY:(a.clientY+b.clientY)/2});
      pinch=d;return;
    }
    const dx=e.clientX-last.clientX,dy=e.clientY-last.clientY;
    if(!axis&&Math.hypot(dx,dy)<4)return;
    fingers.set(e.pointerId,e);
    if(placing){
      axis="pan";
      const prev=view.point(last),next=view.point(e);
      placing.focus=view.center().map((v,i)=>v+prev[i]-next[i]);
      draw();return;
    }
    if(state.perspective==="first"){
      if(orbit){
        orbit.yaw+=dx*Math.PI*2/Math.max(360,table.clientWidth);
        orbit.height=clamp(orbit.height-dy*.0026,.14,.99);
        draw();return;
      }
      axis||=Math.abs(dx)>Math.abs(dy)?"aim":"height";
      if(axis==="aim")rotate(angle+dx*.004/zoom);
      else {
        stance=clamp(stance-dy/Math.min(160,table.clientHeight*.42),-1,1);
        controls();
      }
    }else {axis="aim";aimAt(e);}
  };
  function spin(x,y) {
    if(orbit||placing||!canPlay())return;
    const d=Math.max(1,Math.hypot(x,y));side=x/d;top=y/d;controls();
  }
  drag($("spot"),e=>{
    const b=$("spot").getBoundingClientRect();
    spin(((e.clientX-b.left)/b.width-.5)*2.5,(.5-(e.clientY-b.top)/b.height)*2.5);
  });
  $("spot").onkeydown=e=>{
    const dir={ArrowUp:[0,.1],ArrowDown:[0,-.1],ArrowLeft:[-.1,0],ArrowRight:[.1,0]}[e.key];
    if(dir){e.preventDefault();spin(side+dir[0],top+dir[1]);}
  };
  $("resetSpin").onclick=()=>spin(0,0);
  const power=$("power"), cancel=$("cancelShot");
  function clearPull(){
    const id=pull?.id;pull=null;
    if(id!==undefined && power.hasPointerCapture(id))power.releasePointerCapture(id);
    power.value=0;
  }
  function abort(){
    if(!pull&&!Number(power.value))return;
    clearPull();controls();
  }
  function updatePull(e){
    if(e.pointerId!==pull?.id)return;
    const b=cancel.getBoundingClientRect();
    if(e.clientX>=b.left && e.clientX<=b.right && e.clientY>=b.top && e.clientY<=b.bottom)return abort();
    if(!pull.moved && Math.abs(e.clientX-pull.start)<3)return;
    pull.moved=true;
    power.value=Math.round(100*(e.clientX-pull.left)/pull.width);
    controls();
  }
  power.onpointerdown=e=>{
    if(!canPlay()||placing||pull||!e.isPrimary||e.button!==0)return;
    e.preventDefault();power.focus({preventScroll:true});power.setPointerCapture(e.pointerId);
    const b=power.getBoundingClientRect();
    pull={id:e.pointerId,start:e.clientX,left:b.left+10,width:b.width-20};
    power.value=0;controls();
  };
  power.onpointermove=updatePull;
  power.onpointerup=e=>{
    updatePull(e);
    if(e.pointerId!==pull?.id)return;
    if(power.valueAsNumber>0&&canPlay())shoot();else abort();
  };
  power.onpointercancel=power.onlostpointercapture=e=>{if(pull?.id===e.pointerId)abort();};
  power.oninput=controls;
  power.onkeydown=e=>{
    if(e.key==="Enter"||e.key===" "){e.preventDefault();if(!pull&&!e.repeat)shoot();}
  };
  cancel.onpointerdown=cancel.onclick=abort;
  window.addEventListener("blur",abort);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)abort();});
  document.addEventListener("keydown",e=>{if(e.key==="Escape")abort();});
  const fineStep=.02*Math.PI/180;
  $("minus").onclick=()=>rotate(angle-fineStep);
  $("plus").onclick=()=>rotate(angle+fineStep);
  $("dial").onkeydown=$("table").onkeydown=e=>{
    if(["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();$(e.key==="ArrowLeft"?"minus":"plus").click();}
  };
  $("above").onclick=()=>{selected="third";controls();};
  $("first").onclick=()=>{selected="first";controls();};
  $("place").onclick=()=>{placing=placing?false:{zoom:1,focus:null};$("notice").hidden=true;render();};
  $("resign").onclick=()=>confirmAction("确定认输？ / Resign this rack?",yes=>{
    if(!yes)return;
    if(!state.local)return send({type:"resign"});
    E.resign(game(),state.you);state.you=game().current;resetShot();persist();render();
  });
  $("rematch").onclick=()=>{
    if(state.local){
      const next=localState([...state.seats.slice(1),state.seats[0]],state.perspective,state.guide,state.variant);
      next.results=state.results;
      return setState(next);
    }
    if(!state.pending)return send({type:"request",action:"rematch"});
    if(state.pending.from===state.you)return send({type:"cancel",id:state.pending.id});
    respond();
  };
  $("save").onclick=()=>archives.saveLocal();$("download").onclick=()=>archives.saveLocal(false);
  $("chatBtn").onclick=()=>{$("chat").showModal();$("messages").scrollTop=$("messages").scrollHeight;};
  $("sendChat").onsubmit=e=>{
    e.preventDefault();if(send({type:"chat",text:$("message").value}))$("message").value="";
  };
  function openSetup(){
    if($("setup").open)return;
    $("error").textContent="";
    const lobby=!state.local;
    $("setup").classList.toggle("lobby-open",lobby);
    if(lobby||!game())$("setup").show();else $("setup").showModal();
  }
  $("mode").onclick=openSetup;
  $("leave").onclick=()=>confirmAction("退出联机房间？ / Leave this room?",yes=>{if(yes)send({type:"leave"});});
  document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>b.closest("dialog").close());
  function options(kind,count){
    variant=kind;players=kind==="snooker"?count:2;
    for(const id of ["heyball","snooker"])$(id).setAttribute("aria-pressed",String(id===kind));
    $("counts").hidden=kind!=="snooker";$("guestRow").hidden=players!==3;
    $("two").setAttribute("aria-pressed",String(players===2));$("three").setAttribute("aria-pressed",String(players===3));
  }
  $("snooker").onclick=()=>options("snooker",players);
  $("heyball").onclick=()=>options("heyball",2);
  $("two").onclick=()=>options("snooker",2);$("three").onclick=()=>options("snooker",3);
  function tab(id) {
    for(const key of ["local","online","practice"])$(key).setAttribute("aria-pressed",String(key===id));
    $("difficultyRow").hidden=id==="local";
    $("localForm").hidden=id!=="local";$("onlineForm").hidden=id!=="online";$("startAI").hidden=id!=="practice";$("error").textContent="";
  }
  for(const id of ["local","online","practice"])$(id).onclick=()=>tab(id);
  $("startLocal").onclick=()=>{
    const start=yes=>{if(yes){$("setup").close();setState(localState());}};
    if(game()?.revision && game().phase==="playing")confirmAction("放弃当前进度？ / Discard this rack?",start);else start(true);
  };
  function enter(action) {
    const name=$("name").value.trim();
    if(!name)return notify("请输入名字 / Enter your name");
    localStorage.setItem("boardclub-name",name);
    send({...action,name,avatar:UI.getAvatar()});
  }
  function create(ai){enter({type:"create",kind:"pool",difficulty:$("difficulty").value,side:0,perspective:selected,guide:$("guide").value,variant,players,ai});}
  $("create").onclick=()=>create(false);$("startAI").onclick=()=>create(true);
  $("join").onsubmit=e=>{e.preventDefault();enter({type:"join",code:$("code").value.trim().toUpperCase()});};
  $("copy").onclick=async()=>{try{await navigator.clipboard.writeText(state.code);notify("已复制 / Copied");}catch{notify(state.code);}};
  $("addBot").onclick=()=>send({type:"addBot"});
  $("roster").onclick=e=>{
    const remove=e.target.closest("[data-remove]");if(!remove)return;
    const p=state.seats[Number(remove.dataset.remove)], code=state.code;
    if(p)UI.confirmRemoval({name:p.name,started:false,
      valid:()=>state.code===code && state.host===state.you && !game() && state.seats.some(s=>s?.bot && s.socialId===p.socialId),
      remove:()=>send({type:"removeBot",target:p.socialId})});
  };
  $("start").onclick=()=>send({type:"start"});
  UI.mountAvatarPicker($("avatar"),$("name"));
  window.addEventListener("board-avatar-change",({detail})=>send({type:"profile",avatar:detail.avatar}));
  options(state.variant,state.seats.length);selected=state.perspective;$("guide").value=state.guide;
  tab("local");resetShot();soundIcon();render();connect();
  if(!game())openSetup();
})();
