"use strict";
(() => {
  const $ = id => document.getElementById(id), UI = BoardGameUI, E = Pool;
  const view = createPoolView($("table")), uid = () => crypto.getRandomValues(new Uint32Array(4)).join("-");
  const localKey = "boardclub-pool-local", tokenKey = "boardclub-pool-session";
  const esc = s => String(s ?? "").replace(/[&<>"']/g,c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  $("name").value = localStorage.getItem("boardclub-name") || "玩家一";
  $("guest").value = "玩家二";
  function localState(seats) {
    return {local:true,code:"local-"+uid(),host:0,you:0,chat:[],game:E.createGame(),
      seats:seats || [$("name").value.trim() || "玩家一",$("guest").value.trim() || "玩家二"].map((name,i)=>({
        name,connected:true,socialId:uid(),avatar:i?null:UI.getAvatar()
      }))};
  }
  function restore() {
    try {
      const data=JSON.parse(sessionStorage.getItem(localKey));
      if(data?.local && data.seats.length===2 && E.validate(data.game)) return data;
    } catch {}
    return localState();
  }
  let state=restore(), ws, connected=false, waiting=false, lastReaction=0, toastTimer;
  let angle=0, side=0, top=0, first=false, placing=false, cue, replay=null, until=0, rollTimer;
  const game=()=>state.game;
  function persist() {
    if(state.local) try {sessionStorage.setItem(localKey,JSON.stringify(state));} catch {}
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
  const audio=BoardGameAudio.create({
    sounds:{...BoardGameAudio.durations,cue:.09,rail:.09,clack:.07,pocket:.15},
    render(ctx,dest,kind) {
      if(Object.hasOwn(BoardGameAudio.durations,kind)) return BoardGameAudio.synthesize(ctx,dest,kind);
      const osc=ctx.createOscillator(), gain=ctx.createGain(), t=ctx.currentTime;
      const f={cue:740,rail:190,clack:1400,pocket:280}[kind], duration=kind==="pocket"?.15:.07;
      osc.type="triangle"; osc.frequency.setValueAtTime(f,t); osc.frequency.exponentialRampToValueAtTime(.23*f,t+duration);
      gain.gain.setValueAtTime(.32,t);gain.gain.exponentialRampToValueAtTime(.0001,t+duration);
      osc.connect(gain).connect(dest); osc.start(t);osc.stop(t+duration);
      return {duration,stop(){osc.disconnect();gain.disconnect();}};
    }
  });
  for(const type of ["pointerdown","keydown"]) document.addEventListener(type,()=>audio.unlock(),true);
  function soundIcon() {
    $("sound").innerHTML='<i data-lucide="'+(audio.muted?"volume-x":"volume-2")+'"></i>';
    $("sound").setAttribute("aria-pressed",String(!audio.muted)); lucide.createIcons();
  }
  $("sound").onclick=()=>{audio.setMuted(!audio.muted);soundIcon();};
  const social=UI.mountInteractions(()=>({code:state.code,players:state.seats,you:state.seats[state.you]?.socialId,connected:state.local||connected}),send,{audio,onSoundChange:soundIcon});
  const management=UI.mountRoomControl(()=>state.local?null:state.control,send,()=>$("management"));
  const archives=BoardGameArchives.mount({game:"pool",send,name:()=>$("name").value,anchor:$("archive"),
    view:()=>state.local?{code:state.code,host:"local",you:"local",started:!replay,seats:state.seats}:state.control,
    local:{active:()=>!!state.local,snapshot:()=>({format:"boardclub-save",version:1,game:"pool",savedAt:new Date().toISOString(),positions:[0,1],config:{},progress:game()}),
      finish:()=>{setState(localState());$("mode").click();}}});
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
    if(change){ replay=null; $("setup").close(); $("chat").close(); }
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
  const busy=()=>!!replay || waiting || performance.now()<until;
  const canPlay=()=>!busy() && game()?.phase==="playing" && !state.control?.paused && !state.pending &&
    (state.local || (connected && game().current===state.you && !state.seats[state.you]?.auto));
  function resetShot() {
    placing=false;side=top=0; cue=game()?.balls[0];
    angle=0;
    const g=game();
    if(g?.phase==="playing" && g.hand!=="break"){
      const distance=p=>Math.hypot(p[0]-cue[0],p[1]-cue[1]);
      const nearest=E.targets(g).map(i=>g.balls[i]).sort((a,b)=>distance(a)-distance(b))[0];
      angle=Math.atan2(nearest[1]-cue[1],nearest[0]-cue[0]);
    }
    $("power").value=game()?.hand==="break"?92:48;
  }
  function draw() {
    const positions=replay?.positions || (game() || E.createGame()).balls.slice();
    if(!replay && cue) positions[0]=cue;
    view.draw({positions,angle,side,top,first:first&&!placing,power:Number($("power").value)/100,
      moving:!!replay,origin:replay?.origin,showAim:canPlay()&&!placing});
  }
  function play(data) {
    const {frames,duration,sounds}=data, origin=frames[0][0].slice(0,2).map(x=>x/10000);
    const shot=replay={origin}, start=performance.now();
    if(frames[1]?.[0]) angle=Math.atan2(frames[1][0][1]-frames[0][0][1],frames[1][0][0]-frames[0][0][0]);
    placing=false;let index=0;
    function frame(){
      if(replay!==shot)return;
      const elapsed=performance.now()-start;
      if(elapsed>=duration){
        replay=null;resetShot();render();return;
      }
      const pos=elapsed/duration*(frames.length-1), n=Math.floor(pos), f=pos-n;
      shot.positions=frames[n].map((a,i)=>{
        if(!a)return null;
        const b=frames[n+1][i]||a;
        return a.map((x,k)=>(x+(b[k]-x)*f)/(k===2?100:10000));
      });
      while(index<sounds.length && sounds[index][0]<=pos*6){
        const [tick,kind]=sounds[index++]; if(pos*6-tick<22)audio.play(kind);
      }
      draw();requestAnimationFrame(frame);
    }
    frame();render();
  }
  function shoot(){
    if(!canPlay()||placing)return;
    const g=game(), data={type:"move",rack:state.rack,revision:g.revision,angle,side,top,power:Number($("power").value)/100,...(g.hand?{cue}:{})};
    if(!state.local){waiting=send(data);render();return;}
    try {
      const shot=E.move(g,g.current,data);state.you=g.current;persist();play(shot);
    } catch(error){notify(error.message);}
  }
  function controls() {
    $("above").setAttribute("aria-pressed",String(!first||placing));
    $("first").setAttribute("aria-pressed",String(first&&!placing));
    $("place").setAttribute("aria-pressed",String(placing));
    $("place").querySelector("span").textContent=placing?"取消摆球 / Cancel":"摆白球 / Place cue";
    $("degree").value=(angle*180/Math.PI).toFixed(2)+"°";
    $("dial").setAttribute("aria-valuenow",(angle*180/Math.PI).toFixed(2));
    $("dial").style.backgroundPosition=(angle*1600)+"px center";
    $("powerText").value=$("power").value+"%";
    const dot=$("spot").querySelector("i");
    dot.style.left=(50+side*40)+"%";dot.style.top=(50-top*40)+"%";
    $("spinText").textContent=(side<-.06?"左":side>.06?"右":"")+(top<-.06?"低杆":top>.06?"高杆":Math.abs(side)>.06?"塞":"中杆");
    const enabled=canPlay();
    for(const id of ["minus","plus","power","spot","resetSpin","shoot"])$(id).disabled=!enabled||placing;
    $("place").disabled=!enabled||!game()?.hand;
    draw();
  }
  function player(id,lobby=false) {
    const p=state.seats[id];
    if(!p || p.vacant)return '<small>空位 / Open seat</small>';
    const own=state.you===id, live=state.local||p.connected&&(connected||!own);
    let text=live?"在线 / Online":"离线 / Offline";
    if(lobby && !game())text+=p.ready?" · 已准备 / Ready":" · 未准备 / Not ready";
    if(p.auto)text+=" · Auto";
    return '<div class="player">'+UI.avatar(p,live,"game-avatar",own)+'<div><strong>'+esc(p.name)+(p.bot?" · AI":own&&!state.local?" · 你":"")+'</strong><small>'+text+'</small></div></div>';
  }
  function track(id){
    const g=game(), group=g?.groups[id];
    if(!group)return "";
    const list=g.balls.flatMap((p,n)=>p && E.group(n)===group?[n]:[]);
    return '<div class="track">'+(list.length?list:[8]).map(n=>'<span class="token '+E.group(n)+'" style="--ball:'+view.colors[n]+'"><b>'+n+'</b></span>').join("")+'</div>';
  }
  function render(){
    const g=game(), me=state.you, host=me===state.host, local=state.local;
    const over=g?.phase==="over"&&!busy(), actor=state.seats[over?g.winner:g?.current]?.name || "";
    for(const id of [0,1]){
      const target=$("player"+id);
      target.innerHTML=player(id)+(replay?"":track(id));
      target.classList.toggle("active",!busy() && (over?g.winner:g?.current)===id);
    }
    $("turn").textContent=!local&&!connected?"正在重连 / Reconnecting":!g?"等待开局 / Lobby":
      state.control?.paused?"已暂停 / Paused":busy()?"击球中 / In play":over?actor+" 胜利 / "+actor+" wins":
      actor+(g.hand==="break"?" 开球 / Break":" 击球 / To shoot");
    $("outcome").textContent=busy()?"":g?.reason||"";
    $("status").textContent=!g||over||busy()?"":placing?"选择白球位置 / Place the cue ball":
      g.hand==="break"||g.hand==="kitchen"?"开球线后摆球 / Behind the head string":
      g.hand?"全台自由球 / Ball in hand":!g.groups[g.current]?"开放球局 / Open table":
      E.targets(g)[0]===8?"黑八 / 8-ball":g.groups[g.current]==="solid"?"全色球 / Solids":"花色球 / Stripes";
    $("modeText").textContent=local?"同机 / 联机":state.code;
    $("entry").hidden=!local;$("lobby").hidden=!!local;
    $("leave").hidden=$("chatBtn").hidden=!!local;
    $("download").hidden=$("save").hidden=!local;
    $("download").disabled=$("save").disabled=busy();
    $("mode").disabled=!!local&&busy();
    $("resign").hidden=!g||over;
    $("resign").disabled=busy()||state.control?.paused||(!local&&!connected);
    $("shoot").hidden=over;$("rematch").hidden=!over;
    $("rematch").textContent=!state.pending?"再来一局 / Rematch":state.pending.from===me?"取消邀请 / Cancel":"回应邀请 / Respond";
    if(!local){
      $("copy").querySelector("span").textContent=state.code;
      $("roster").innerHTML=state.seats.map((p,i)=>'<div class="players">'+player(i,true)+(host && !g && p?.bot?'<button class="tool" id="removeBot" title="移除机器人 / Remove bot"><i data-lucide="x"></i></button>':"")+'</div>').join("");
      $("addBot").hidden=!host||!!g||!state.seats.includes(null);
      $("ready").hidden=host||!!g;$("ready").textContent=state.seats[me]?.ready?"取消准备 / Unready":"准备 / Ready";
      $("start").hidden=!host||!!g;$("start").disabled=!state.seats.every(p=>p?.ready&&p.connected);
      $("messages").innerHTML=state.chat.map(m=>'<p><strong>'+esc(state.seats[m.playerId]?.name)+'</strong> '+esc(m.text)+'</p>').join("");
      $("messages").scrollTop=$("messages").scrollHeight;
    }
    social.sync();management.sync();lucide.createIcons();controls();
  }

  function rotate(a) {
    if(!canPlay()||placing)return;
    angle=Math.atan2(Math.sin(a),Math.cos(a));controls();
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
  drag($("table"),(e,dx)=>{
    if(placing){
      const p=view.point(e);
      if(!E.legalSpot(game().balls,p,game().hand))return notify(game().hand==="free"?"这里不能摆球 / Invalid spot":"请选择开球线后的空位 / Choose an open spot behind the line");
      cue=p;placing=false;$("notice").hidden=true;
      $("table").releasePointerCapture(e.pointerId);controls();return;
    }
    if(first)return rotate(angle+dx*.004);
    const p=view.point(e);
    if(p && Math.hypot(p[0]-cue[0],p[1]-cue[1])>.02)rotate(Math.atan2(p[1]-cue[1],p[0]-cue[0]));
  });
  function spin(x,y) {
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
  $("power").oninput=controls;
  $("minus").onclick=()=>rotate(angle-Math.PI/1800);
  $("plus").onclick=()=>rotate(angle+Math.PI/1800);
  $("dial").onkeydown=$("table").onkeydown=e=>{
    if(["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();$(e.key==="ArrowLeft"?"minus":"plus").click();}
  };
  $("above").onclick=()=>{first=false;placing=false;render();};
  $("first").onclick=()=>{first=true;placing=false;render();};
  $("place").onclick=()=>{placing=!placing;render();};
  $("shoot").onclick=shoot;
  $("resign").onclick=()=>confirmAction("确定认输？ / Resign this rack?",yes=>{
    if(!yes)return;
    if(!state.local)return send({type:"resign"});
    E.resign(game(),state.you);persist();render();
  });
  $("rematch").onclick=()=>{
    if(state.local)return setState(localState([...state.seats].reverse()));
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
    if(lobby)$("setup").show();else $("setup").showModal();
  }
  $("mode").onclick=openSetup;
  $("leave").onclick=()=>confirmAction("退出联机房间？ / Leave this room?",yes=>{if(yes)send({type:"leave"});});
  document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>b.closest("dialog").close());
  function tab(local) {
    $("local").setAttribute("aria-pressed",String(local));$("online").setAttribute("aria-pressed",String(!local));
    $("localForm").hidden=!local;$("onlineForm").hidden=local;$("error").textContent="";
  }
  $("local").onclick=()=>tab(true);$("online").onclick=()=>tab(false);
  $("startLocal").onclick=()=>{
    const start=yes=>{if(yes){$("setup").close();setState(localState());}};
    if(game().revision && game().phase==="playing")confirmAction("放弃当前进度？ / Discard this rack?",start);else start(true);
  };
  function enter(action) {
    const name=$("name").value.trim();
    if(!name)return notify("请输入名字 / Enter your name");
    localStorage.setItem("boardclub-name",name);
    send({...action,name,avatar:UI.getAvatar()});
  }
  $("create").onclick=()=>enter({type:"create",kind:"pool",difficulty:"normal",side:0});
  $("join").onsubmit=e=>{e.preventDefault();enter({type:"join",code:$("code").value.trim().toUpperCase()});};
  $("copy").onclick=async()=>{try{await navigator.clipboard.writeText(state.code);notify("已复制 / Copied");}catch{notify(state.code);}};
  $("addBot").onclick=()=>send({type:"addBot"});
  $("roster").onclick=e=>{
    if(!e.target.closest("#removeBot"))return;
    const p=state.seats.find(p=>p?.bot), code=state.code;
    if(p)UI.confirmRemoval({name:p.name,started:false,
      valid:()=>state.code===code && state.host===state.you && !game() && state.seats.some(s=>s?.bot && s.socialId===p.socialId),
      remove:()=>send({type:"removeBot",target:p.socialId})});
  };
  $("start").onclick=()=>send({type:"start"});
  $("ready").onclick=()=>send({type:"ready",ready:!state.seats[state.you].ready});
  UI.mountAvatarPicker($("avatar"),$("name"));
  window.addEventListener("board-avatar-change",({detail})=>send({type:"profile",avatar:detail.avatar}));
  tab(true);resetShot();soundIcon();render();connect();
})();
