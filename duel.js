"use strict";
(() => {
  const $ = (id) => document.getElementById(id), B = window.DuelBoard, UI = window.BoardGameUI;
  const params = new URLSearchParams(location.search);
  let kind = ["xiangqi","gomoku3"].includes(params.get("game")) ? params.get("game") : "gomoku", state = null, socket, selected = -1, flipped = false, busy = false, reconnectTimer, confirmAction;
  let seenChat = new Set(), bubbles = new Map(), firstState = true, sessionKey = `boardclub-${kind}-session`;
  let offline = false, worker = null, lastReaction = 0, sessionToken = null;
  const localKey = () => `boardclub-${kind}-local`, uid = () => crypto.randomUUID();
  const isThree = () => kind === "gomoku3", seatCount = () => isThree() ? 3 : 2;
  const sides = () => Array.from({length:seatCount()},(_,i)=>i);
  const stoneMoves = g => (g?.moves || []).filter(m=>Number.isInteger(m.to));
  const rotatedSeats = seats => isThree() ? [...seats.slice(1),seats[0]] : [...seats].reverse();
  const html = (id, value) => { if($(id).innerHTML !== value) $(id).innerHTML = value; };
  const live = () => offline || socket?.readyState === WebSocket.OPEN;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
  const titles = { gomoku3: ["三人五子棋","Three-player Gomoku"], gomoku: ["五子棋","Gomoku"], xiangqi: ["中国象棋","Xiangqi"] };
  const sideLabel = (side) => kind !== "xiangqi" ? ["黑棋 / Black","白棋 / White","蓝棋 / Blue"][side] : side === 0 ? "红方 / Red" : "黑方 / Black";
  const dot = (side) => `<i class="side-dot dot-${kind === "xiangqi" && side === 0 ? "red" : side === 0 || kind === "xiangqi" ? "black" : side === 2 ? "blue" : "white"}"></i>`;
  const levels = { easy:"入门 / Easy", normal:"标准 / Standard", hard:"进阶 / Advanced" };
  const requestLabels = { undo:"悔棋 / Undo", draw:"和棋 / Draw", swap:"交换执子 / Swap sides", rematch:"换边再来一局 / Rematch with swapped sides" };
  const icons = () => window.lucide.createIcons();
  const social = UI.mountInteractions(() => state && ({ code: state.code, players: state.seats, you: state.seats[state.you]?.socialId, connected: live() }), send);
  const management = UI.mountRoomControl(() => offline ? null : state?.control, send, () => document.querySelector("#roomPanel .room-heading"));
  const archives = BoardGameArchives.mount({ game: () => kind, send,
    view: () => offline ? state && ({ code: state.code, host: "local", you: "local", seats: state.seats, started: Boolean(state.game) && !busy }) : state?.control,
    name: () => $("playerName").value, anchor: $("setup"), beforeImport: async () => {
      if (offline) { offline = false; connect(); }
      for (let i=0;i<50&&!live();i++) await new Promise(r=>setTimeout(r,100));
    }, local: { active: () => offline && Boolean(state?.game), snapshot: () => ({
      format: "boardclub-save", version: 1, game: kind, savedAt: new Date().toISOString(), positions: sides(), config: { difficulty: "normal" },
      progress: Object.fromEntries(["moves","phase","winner","reason","revision"].map(k=>[k,state.game[k]]))
    }), finish: leaveLocal } });
  const localSave = document.createElement("button"); localSave.id="localSaveButton";localSave.className="icon-button";
  localSave.title=localSave.ariaLabel="保存并退出 / Save & leave";localSave.innerHTML='<i data-lucide="save"></i>';localSave.onclick=()=>archives.saveLocal();
  document.querySelector("#roomPanel .room-heading").append(localSave);
  const localExport = document.createElement("button"); localExport.id="localExportButton";localExport.className="icon-button";
  localExport.title=localExport.ariaLabel="保存 / Save";localExport.innerHTML='<i data-lucide="download"></i>';localExport.onclick=()=>archives.saveLocal(false);localSave.before(localExport);
  function persistLocal(){try{if(state)sessionStorage.setItem(localKey(),JSON.stringify(state));else sessionStorage.removeItem(localKey());}catch{}}
  function leaveLocal(){worker?.terminate();worker=null;state=null;busy=false;selected=-1;persistLocal();render();}
  function startLocal(seats, progress){
    offline=true;clearTimeout(reconnectTimer);socket?.close();worker?.terminate();busy=true;selected=-1;
    state={code:`local-${uid()}`,kind,local:true,seats,host:0,you:0,difficulty:"normal",chat:[],game:null};
    $("connection").textContent="单设备 / Pass & play";
    worker=new Worker("duel-local-worker.js");
    const currentWorker=worker;
    worker.onmessage=({data})=>{if(worker!==currentWorker||!state||!offline)return;if(data.type==="LOCAL_ERROR"){busy=false;$("error").textContent=data.message;render();return;}if(data.type!=="LOCAL_STATE")return;
      busy=false;selected=-1;state.game=data.game;state.you=data.game.current;persistLocal();$("error").textContent="";render();};
    worker.onerror=()=>{busy=false;$("error").textContent="本地棋局加载失败，请刷新重试 / Local engine could not load; refresh to retry";};
    worker.postMessage({type:"LOCAL_GAME",action:{type:"start",kind,progress}});render();
  }
  function localSend(data){
    if(!state)return false;
    if(data.type==="reaction") {const from=state.seats[state.you],to=state.seats.find(p=>p.socialId===data.target);if(!to||to===from||!GameSocialData.reactions[data.kind]||Date.now()-lastReaction<1000)return false;lastReaction=Date.now();social.receive({type:"reaction",id:uid(),room:state.code,from:from.socialId,to:to.socialId,fromName:from.name,toName:to.name,kind:data.kind});return true;}
    if(data.type==="profile"){state.seats[state.you].avatar=AvatarData.normalize(data.avatar);persistLocal();render();return true;}
    if(data.type==="leave"){leaveLocal();return true;}
    if(data.type==="request") {
      if(data.action==="rematch"){confirm(isThree()?"三方轮换执子，再来一局？ / Rotate all three colors and start again?":"双方换边，再来一局？ / Swap sides and start again?",()=>{flipped=false;startLocal(rotatedSeats(state.seats));});return true;}
      if(["undo","draw"].includes(data.action)){const action=data.action;confirm(action==="undo"?(isThree()?"仍在局的玩家都同意撤回最后一手？ / Do all remaining players agree to undo the last move?":"双方同意撤回上一步？ / Both agree to undo the last move?"):(isThree()?"仍在局的玩家都同意和棋？ / Do all remaining players agree to a draw?":"双方同意和棋？ / Both agree to a draw?"),()=>localSend({type:action}));return true;}
    }
    if(["move","undo","draw","resign"].includes(data.type)&&!busy&&state.game){busy=true;worker.postMessage({type:"LOCAL_GAME",action:{...data,revision:state.game.revision}});return true;}
    return false;
  }
  function send(data) {
    if(offline)return localSend(data);
    if (state?.control?.paused && ["move", "request", "respond", "start", "resign"].includes(data.type)) { $("error").textContent = "空位待补齐，游戏暂停 / Waiting for replacement"; return false; }
    if (socket?.readyState !== WebSocket.OPEN) { $("error").textContent = "连接已断开，正在重连 / Disconnected, reconnecting"; return false; }
    socket.send(JSON.stringify(data)); return true;
  }
  function title() {
    $("gameTitle").textContent = titles[kind][0]; $("gameEnglish").textContent = titles[kind][1]; document.title = `${titles[kind][0]} / ${titles[kind][1]} · 桌游小馆`;
    $("sideOptions").innerHTML = sides().map((side) => `<label><input type="radio" name="side" value="${side}" ${side===0 ? "checked" : ""}><span>${dot(side)}${sideLabel(side)}</span></label>`).join("");
    $("numberOption").hidden = kind === "xiangqi";
    $("gomokuVariants").hidden = kind === "xiangqi"; $("threePlayerNote").hidden = !isThree();
    document.body.classList.toggle("three-player",isThree());
    for(const a of document.querySelectorAll("[data-variant]")) { if(a.dataset.variant===kind)a.setAttribute("aria-current","page"); else a.removeAttribute("aria-current"); }
    $("swapBtn").innerHTML = `<i data-lucide="arrow-left-right"></i>${isThree()?"轮换执子 / Rotate colors":"换边 / Swap"}`;
    $("rematchBtn").innerHTML = `<i data-lucide="rotate-cw"></i><span>${isThree()?"轮换再来":"换边再来"}<small>${isThree()?"Rotate & rematch":"Rematch"}</small></span>`;
    $("thirdNameRow").hidden = !isThree() || document.querySelector("[name=mode]:checked").value !== "local";
  }
  function confirm(text, action) { $("confirmTitle").textContent = text; confirmAction = action; $("confirmDialog").showModal(); }
  function showRules() {
    window.BoardGameRules.open(kind);
  }
  function playerStrip(id) {
    const p = state?.seats[id]; if (!p || p.vacant) return `<div class="player-name">等待入座 <small>Waiting for a player</small></div><div class="player-side">${dot(id)}${sideLabel(id)}</div>`;
    const own = id === state.you, bubble = bubbles.get(id), connected = p.connected && (p.bot || live());
    return `${UI.avatar(p,connected,"duel-avatar game-avatar",own)}<div class="player-info"><div class="player-name">${esc(p.name)}${p.bot ? " · AI" : ""}</div><div class="player-meta">${offline?"同设备 / Pass & play":p.bot ? levels[state.difficulty] : own ? "你 / You" : "好友 / Friend"}${!offline&&id === state.host ? " · 房主 / Host" : ""}</div>${state.game?.resigned?.includes(id)?'<div class="player-result">已认输 / Resigned</div>':""}${bubble && Date.now()-bubble.time<6000 ? `<div class="player-chat">${esc(bubble.text)}</div>` : ""}</div><div class="player-side">${dot(id)}${sideLabel(id)}</div>`;
  }
  function renderBoard() {
    const g = state?.game, own = g?.phase === "playing" && g.current === state.you && !state.control?.paused && !state.seats[state.you]?.auto && !busy && !state.pending && live();
    const targets = own && selected >= 0 ? g.legal.filter((m)=>m.from===selected).map((m)=>m.to) : [];
    $("board").innerHTML = B.render(kind,g,{ flip: flipped, selected, targets, interactive: Boolean(own), numbers: $("numbers").checked });
  }
  function render() {
    social.sync();
    management.sync();
    const g = state?.game, me = offline?0:state?.you ?? 0, others = sides().filter(id=>id!==me), other = others[0];
    localSave.hidden=!offline||!g;localSave.disabled=busy;
    localExport.hidden=localSave.hidden;localExport.disabled=busy;
    document.querySelector(".chat-section").hidden=offline;$("copyBtn").hidden=offline;
    document.querySelector(".duel-layout").classList.toggle("in-room",Boolean(state));
    $("setup").hidden = Boolean(state); $("roomPanel").hidden = !state; $("gameActions").hidden = !g;
    html("opponent",playerStrip(other)); html("you",playerStrip(me)); $("opponentTwo").hidden = !isThree();
    if(isThree())html("opponentTwo",playerStrip(others[1]));
    for(const [node,id] of [["opponent",other],["opponentTwo",others[1]],["you",me]]) { $(node).dataset.seat=id ?? ""; $(node).classList.toggle("active",g?.phase === "playing" && g.current === id); }
    $("status").classList.toggle("over",g?.phase === "over");
    $("retryAI").hidden = !state?.aiFailed || Boolean(state.pending || state.control?.paused);
    if (!g) $("status").textContent = state ? (state.seats.every(p=>p?.connected)?"等待房主开局 / Waiting for host":"等待玩家到齐 / Waiting for players") : titles[kind].join(" / ");
    else if (state.aiFailed) $("status").textContent = "AI 暂不可用，棋局已保留 / AI unavailable. Position kept.";
    else if (g.phase === "over") $("status").innerHTML = g.winner >= 0 ? `${esc(state.seats[g.winner].name)} 胜利 / ${esc(state.seats[g.winner].name)} wins<small>${esc(g.reason)}</small>` : `和棋 / Draw<small>${esc(g.reason)}</small>`;
    else $("status").textContent = `${!offline&&g.current === me ? "轮到你 / Your turn" : `${state.seats[g.current].name} ${state.thinking ? "思考中 / Thinking" : "的回合 / to move"}`}${g.check ? " · 将军 / Check" : ""}`;
    renderBoard();
    if (!state) { icons(); return; }
    $("roomCode").textContent = offline?"同设备 / Local":state.code; $("lobby").hidden = offline||Boolean(g);
    $("lobbySeats").innerHTML = state.seats.map((p,id)=>`<div class="lobby-seat">${p ? UI.avatar(p,p.connected,"game-avatar",id===me) : dot(id)}<div>${p ? esc(p.name) : "空位 / Open seat"}<small>${sideLabel(id)} · ${p ? p.connected ? "在线 / Online" : "离线 / Offline" : "等待加入 / Waiting"}</small></div>${isThree()&&p?.bot&&state.host===me?`<button class="icon-button remove-lobby-bot" data-remove-bot="${esc(p.socialId)}" title="移除机器人 / Remove bot" aria-label="移除 ${esc(p.name)} / Remove ${esc(p.name)}"><i data-lucide="x"></i></button>`:""}</div>`).join("");
    $("startBtn").hidden = state.host !== me; $("startBtn").disabled = !state.seats.every((p)=>p?.connected) || Boolean(state.pending);
    const allConnected = state.seats.length===seatCount() && state.seats.every(p=>p&&!p.vacant&&p.connected);
    const participant = offline || !g?.resigned?.includes(me);
    const eligibleUndo = isThree() ? Number.isInteger(g?.moves.at(-1)?.to) && (offline || g.moves.at(-1).side===me) : offline?g?.moves.length:g?.moves.some(m=>m.side===me);
    $("swapBtn").disabled = !allConnected || Boolean(state.pending);
    $("addBotBtn").hidden = !isThree() || state.host!==me || Boolean(g) || state.seats.every(p=>p&&!p.vacant);
    $("addBotBtn").disabled = Boolean(state.pending);
    $("undoBtn").disabled = busy || !g || g.phase !== "playing" || !participant || !eligibleUndo || Boolean(state.pending);
    $("drawBtn").disabled = !g || g.phase !== "playing" || !participant || state.seats.some((p,id)=>p?.bot&&!g.resigned?.includes(id)) || Boolean(state.pending);
    $("resignBtn").disabled = busy || g?.phase !== "playing" || !participant || Boolean(state.pending); $("rematchBtn").hidden = g?.phase !== "over";
    $("rematchBtn").disabled = !allConnected || Boolean(state.pending);
    const p = state.pending; $("requestPanel").hidden = !p;
    if (p) {
      const accepted = p.accepted || [], required = p.required || [other], waiting = required.filter(id=>!accepted.includes(id));
      const label = isThree()&&["swap","rematch"].includes(p.action) ? (p.action==="swap"?"轮换执子 / Rotate colors":"轮换执子再来 / Rotate & rematch") : requestLabels[p.action];
      const buttons = p.from===me ? '<button data-request="cancel">撤回 / Cancel</button>' : accepted.includes(me) ? '<span>已同意，等待其他玩家 / Accepted; waiting for others</span>' : !required.includes(me) ? '<span>等待玩家回应 / Waiting for responses</span>' : '<button data-request="accept" class="primary">同意 / Accept</button><button data-request="decline">拒绝 / Decline</button>';
      $("requestPanel").innerHTML = `<strong>${esc(state.seats[p.from].name)}</strong> · ${label}${isThree()?`<p class="request-progress">等待：${waiting.map(id=>esc(state.seats[id]?.name)).join("、")}<small>Waiting for ${waiting.map(id=>esc(state.seats[id]?.name)).join(", ")}</small></p>`:""}<div>${buttons}</div>`;
    }
    $("messages").innerHTML = state.chat.map((m)=>`<p><b>${esc(m.name || state.seats[m.playerId]?.name)}</b>${esc(m.text)}</p>`).join("");
    $("moveCount").textContent = stoneMoves(g).length;
    $("moveLog").innerHTML = (g?.moves || []).map((m,n)=>`<li><span>${Number.isInteger(m.to)?(g.moves.slice(0,n+1).filter(x=>Number.isInteger(x.to)).length):"–"}</span>${dot(m.side)}${m.piece ? esc(B.names[m.piece][m.side])+" " : ""}${esc(m.text)}${m.captured ? " ×" : ""}${m.check ? " +" : ""}</li>`).join("");
    icons();
  }
  function connect() {
    if(offline)return;
    clearTimeout(reconnectTimer);
    if (location.protocol === "file:") { $("error").textContent = "请从正在运行的 Node 服务器打开游戏 / Open through the running game server"; return; }
    socket = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/duel-ws`);
    socket.onopen = () => { if(offline)return;$("connection").textContent="已连接 / Connected"; send({type:"hello",token:sessionStorage.getItem(sessionKey)}); };
    socket.onmessage = ({data}) => {
      if(offline)return;
      const m = JSON.parse(data);
      if (archives.receive(m)) return;
      if (m.type === "reaction") { social.receive(m); return; }
      if (m.type === "welcome") { sessionToken=m.token; sessionStorage.setItem(sessionKey,m.token); }
      if (m.type === "error") { busy=false; $("error").textContent=m.message; renderBoard(); }
      if (m.type === "left") { state=null; selected=-1; busy=false; flipped=false; bubbles.clear(); firstState=true; render(); if(m.reason)$("error").textContent=m.reason; }
      if (m.type === "state") {
        if (state?.code !== m.code) { bubbles.clear(); seenChat.clear(); firstState=true; }
        else if (state.you !== m.you) bubbles.clear();
        const changed = state?.game?.revision !== m.game?.revision || state?.code !== m.code;
        if (changed) { selected=-1; busy=false; }
        if (!state || state.code!==m.code || state.you!==m.you) flipped=m.kind==="xiangqi"&&m.you===1;
        if (kind!==m.kind) { sessionStorage.removeItem(sessionKey); kind=m.kind; sessionKey=`boardclub-${kind}-session`; if(sessionToken)sessionStorage.setItem(sessionKey,sessionToken); const url=new URL(location.href);url.searchParams.set("game",kind);history.replaceState(null,"",url); title(); }
        state=m;
        for (const msg of m.chat) { if (!firstState && !seenChat.has(msg.id) && Date.now()-msg.time<6000) bubbles.set(msg.playerId,msg); seenChat.add(msg.id); }
        firstState=false; $("error").textContent=""; render();
        $("messages").scrollTop=$("messages").scrollHeight;
      }
    };
    socket.onclose = (event) => {
      if(offline)return;
      busy=false; $("connection").textContent=event.code===4001 ? "已在其他窗口连接 / Other tab" : "连接中断 / Disconnected";
      render();
      if (event.code!==4001) reconnectTimer=setTimeout(connect,1500);
    };
    socket.onerror=()=>{ if(!offline)$("error").textContent="连接未成功，请确认已启动新版服务器 / Could not connect to the updated server"; };
  }
  $("playerName").value=localStorage.getItem("boardclub-name") || "";
  UI.mountAvatarPicker($("avatarPicker"),$("playerName"));
  window.addEventListener("board-avatar-change",({detail})=>{ if(state)send({type:"profile",avatar:detail.avatar}); });
  function identity() { const name=$("playerName").value.trim(); if(!name){$("playerName").focus();$("error").textContent="请输入名字 / Enter your name";return null;} localStorage.setItem("boardclub-name",name);return {name,avatar:UI.getAvatar()}; }
  $("createBtn").onclick=()=>{const p=identity();if(!p)return;const chosen=document.querySelector('[name=mode]:checked').value,side=Number(document.querySelector('[name=side]:checked').value);
    if(chosen==="local"){const other=$("secondName").value.trim();if(!other){$("error").textContent="请填写另一位玩家的名字 / Enter the other player's name";return;}const third=$("thirdName").value.trim();if(isThree()&&!third){$("error").textContent="请填写第三位玩家的名字 / Enter the third player\'s name";return;}const guests=[{name:other,avatar:null},...(isThree()?[{name:third,avatar:null}]:[])];const seats=sides().map(id=>id===side?p:guests.shift());flipped=kind==="xiangqi"&&side===1;startLocal(seats.map(s=>({...s,socialId:uid(),connected:true,ready:true,bot:false})));return;}
    if(offline){offline=false;connect();$("error").textContent="连接后再开始 / Start after connecting";return;}send({type:"create",kind,difficulty:$("difficulty").value,side,ai:chosen==="ai",...p});};
  document.querySelectorAll('[name=mode]').forEach((r)=>r.onchange=()=>{const ai=r.value==="ai",local=r.value==="local";$("difficultyRow").hidden=!ai;$("secondNameRow").hidden=!local;$("thirdNameRow").hidden=!local||!isThree();$("joinForm").hidden=local;$("createLabel").textContent=ai||local?"开始对战 / Play":"创建房间 / Create room";if(!local&&offline&&!state){offline=false;connect();}});
  $("joinForm").onsubmit=(e)=>{e.preventDefault();const p=identity();if(p)send({type:"join",code:$("roomInput").value.trim().toUpperCase(),...p});};
  $("roomInput").value=params.get("room") || "";
  $("startBtn").onclick=()=>send({type:"start"});
  $("addBotBtn").onclick=()=>send({type:"addBot"});
  $("lobbySeats").onclick=e=>{const b=e.target.closest("[data-remove-bot]");if(!b||!state?.control)return;const target=b.dataset.removeBot,code=state.code,host=state.host,p=state.seats.find(p=>p?.socialId===target);if(!p)return;UI.confirmRemoval({name:p.name,started:false,valid:()=>state?.code===code&&state.host===host&&state.host===state.you&&!state.game&&state.seats.some(p=>p?.bot&&p.socialId===target),remove:()=>send({type:"removeBot",target})});};
  $("swapBtn").onclick=()=>send({type:"request",action:"swap"});
  $("undoBtn").onclick=()=>send({type:"request",action:"undo"});
  $("retryAI").onclick=()=>send({type:"retryAI",revision:state.game.revision});
  $("drawBtn").onclick=()=>send({type:"request",action:"draw"});
  $("rematchBtn").onclick=()=>send({type:"request",action:"rematch"});
  $("resignBtn").onclick=()=>confirm(isThree()?"确认认输？你的棋子会留在棋盘，其他玩家继续。 / Resign? Your stones stay; the others continue.":"确认认输？ / Resign this game?",()=>send({type:"resign"}));
  $("leaveBtn").onclick=()=>confirm(offline?"结束并清除本机棋局？ / End and clear this local game?":state.game?.phase==="playing" ? (isThree()?"离开会让你认输，其他玩家继续。 / Leaving resigns your color; the others continue.":"离开会认输 / Leaving resigns this game") : "离开房间？ / Leave room?",()=>send({type:"leave"}));
  $("flipBtn").onclick=()=>{flipped=!flipped;renderBoard();};
  $("numbers").onchange=renderBoard;
  $("rulesBtn").onclick=showRules;
  $("confirmYes").onclick=()=>{$("confirmDialog").close();confirmAction?.();};
  document.querySelectorAll('[data-close]').forEach((b)=>b.onclick=()=>$(b.dataset.close).close());
  $("requestPanel").onclick=(e)=>{const b=e.target.closest('[data-request]');if(!b||!state.pending)return;send(b.dataset.request==="cancel" ? {type:"cancel"} : {type:"respond",id:state.pending.id,accept:b.dataset.request==="accept"});};
  $("copyBtn").onclick=async()=>{const url=new URL("duel.html",location.href);url.searchParams.set("game",kind);url.searchParams.set("room",state.code);try{await navigator.clipboard.writeText(url.href);$("error").textContent="邀请链接已复制 / Invite copied";}catch{$("error").textContent=`房间 / Room ${state.code} · ${url.href}`;}};
  $("chatForm").onsubmit=(e)=>{e.preventDefault();const text=$("chatText").value.trim();if(text && send({type:"chat",text}))$("chatText").value="";};
  let down;
  $("board").onpointerdown=(e)=>{down={x:e.clientX,y:e.clientY};};
  function cellAction(e) {
    const cell=e.target.closest('[data-cell]'),g=state?.game;if(!cell||!g||g.phase!=="playing"||g.current!==state.you||busy||state.pending||state.control?.paused||state.seats[state.you]?.auto||!live())return;
    const to=Number(cell.dataset.cell);
    if(kind==="xiangqi" && g.board[to]?.side===state.you){selected=selected===to?-1:to;renderBoard();return;}
    const move=g.legal.find((m)=>m.to===to && (kind!=="xiangqi"||m.from===selected));
    if(move){busy=send({type:"move",...move,revision:g.revision});selected=-1;renderBoard();}
  }
  $("board").onclick=(e)=>{if(down&&Math.hypot(e.clientX-down.x,e.clientY-down.y)>8){down=null;return;}down=null;cellAction(e);};
  $("board").onkeydown=(e)=>{if(["Enter"," "].includes(e.key)){e.preventDefault();cellAction(e);}};
  setInterval(()=>{if([...bubbles.values()].some((m)=>Date.now()-m.time>=6000)){for(const[id,m]of bubbles)if(Date.now()-m.time>=6000)bubbles.delete(id);render();}},800);
  title();render();
  let saved;try{saved=JSON.parse(sessionStorage.getItem(localKey()));}catch{}
  if(!params.has("room")&&saved?.local&&saved.kind===kind&&saved.seats?.length===seatCount()&&saved.game?.moves?.length<=1000){document.querySelector('[name=mode][value=local]').checked=true;$("difficultyRow").hidden=true;$("secondNameRow").hidden=false;$("thirdNameRow").hidden=!isThree();$("joinForm").hidden=true;startLocal(saved.seats.map(p=>({name:String(p.name).slice(0,18),avatar:AvatarData.normalize(p.avatar),socialId:uid(),connected:true,ready:true,bot:false})),saved.game);}else connect();
})();
