"use strict";
window.createPoolView = function (canvas) {
  const T=THREE, {W,H,R,pockets,cushions}=Pool, scene=new T.Scene();
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));
  const ortho=new T.OrthographicCamera(), eye=new T.PerspectiveCamera(51,1,.006,16);
  const up=new T.Vector3(0,1,0), floor=new T.Plane(up,-R), ray=new T.Raycaster();
  const palette=["#fffbea","#f6bd10","#1665cc","#de302c","#6b3e9f","#ff7114","#138650","#9c2134","#11161e"];
  const colors=Array.from({length:16},(_,i)=>palette[i>8?i-8:i]);
  function texture(w,h,paint) {
    const c=document.createElement("canvas"); c.width=w;c.height=h;
    paint(c.getContext("2d"),w,h);
    const t=new T.CanvasTexture(c); t.colorSpace=T.SRGBColorSpace; t.anisotropy=4; return t;
  }
  const mat=(color,shininess=18)=>new T.MeshPhongMaterial({color,shininess,specular:0x393735});
  const dark=mat(0x111815), gold=mat(0xd6af69,74), ivory=mat(0xffedbe);
  function add(geo,m,x=0,y=0,z=0,parent=scene) {
    const obj=new T.Mesh(geo,m); obj.position.set(x,y,z); parent.add(obj); return obj;
  }
  const box=(w,h,d,m,x,y,z,p)=>add(new T.BoxGeometry(w,h,d),m,x,y,z,p);
  const disc=(r,h,m,x,y,z)=>add(new T.CylinderGeometry(r,r,h,48),m,x,y,z);
  const plane=(w,h,m,x,y,z,p)=>{const obj=add(new T.PlaneGeometry(w,h),m,x,y,z,p);obj.rotation.x=-Math.PI/2;return obj;};
  const lamp=new T.DirectionalLight(0xfff7ed,1.53);lamp.position.set(-1.6,4,-1.5);
  scene.add(lamp,new T.HemisphereLight(0xffffff,0x9ab7ad,1.73));
  const rim=new T.DirectionalLight(0xe7f2ff,.51);rim.position.set(1.4,2,.7);scene.add(rim);
  function grain(ctx,w,h,amount) {
    const img=ctx.getImageData(0,0,w,h);
    for(let i=0;i<img.data.length;i+=4) {
      const d=(Math.random()-.5)*amount;
      for(let k=0;k<3;k++) img.data[i+k]+=d;
    }
    ctx.putImageData(img,0,0);
  }
  const felt=texture(2048,1024,(ctx,w,h)=>{
    const g=ctx.createRadialGradient(w*.46,h*.45,50,w*.5,h*.5,w*.61);
    g.addColorStop(0,"#27957b");g.addColorStop(.7,"#137660");g.addColorStop(1,"#0a5747");
    ctx.fillStyle=g;ctx.fillRect(0,0,w,h);grain(ctx,w,h,17);
    ctx.strokeStyle="#053228";ctx.lineWidth=18;ctx.shadowBlur=28;ctx.shadowColor="#032421";
    ctx.strokeRect(-9,-9,w+18,h+18);ctx.shadowBlur=0;ctx.fillStyle="#ffffff47";ctx.fillRect(w/4,0,1.8,h);
    for(const x of [w/4,w*.75]){ctx.beginPath();ctx.arc(x,h/2,5,0,7);ctx.fill();}
    ctx.beginPath();ctx.arc(w/4,h/2,h*.145,Math.PI/2,Math.PI*1.5);ctx.strokeStyle="#ffffff32";ctx.lineWidth=1.7;ctx.stroke();
  });
  plane(W,H,new T.MeshBasicMaterial({map:felt}),W/2,0,H/2);
  const wood=mat(0xffffff,54);
  wood.map=texture(1024,128,(c,w,h)=>{
    c.fillStyle="#48271e";c.fillRect(0,0,w,h);
    for(let i=0;i<250;i++){
      c.strokeStyle=i%2?"#1b131128":"#c6895428";c.beginPath();const y=Math.random()*h;
      for(let x=0;x<=w;x+=16)c.lineTo(x,y+Math.cos(x/97+i)*2);c.stroke();
    }grain(c,w,h,9);
  });
  const rail=mat(0x116954), trim=mat(0x28312e);
  for(const [x,y,u,w] of cushions) {
    const long=y===w, len=Math.hypot(u-x,w-y), mx=(x+u)/2,my=(y+w)/2;
    const dx=long?0:(x?1:-1),dy=long?(y?1:-1):0;
    function plank(depth,height,off,level,m,length=len) {
      const p=box(length,height,depth,m,mx+dx*off,level,my+dy*off);
      if(!long)p.rotation.y=Math.PI/2;
      return p;
    }
    plank(.114,.093,.069,-.011,wood,len+.047);
    plank(.01,.011,.123,.033,trim,len+.047);
    plank(.003,.005,.112,.038,gold,len+.047);
    plank(.005,.005,.051,.038,gold,len+.045);
    plank(.045,.038,.0225,.019,rail);
    plank(.009,.004,.039,.039,mat(0x288b6c));
    for (const [a,b] of [[x,y],[u,w]]) disc(.019,.038,rail,a+dx*.019,.019,b+dy*.019);
    for(let n=-1;n<=1;n++) {
      const diamond=box(.012,.004,.012,ivory,mx+dx*.082+(long?n*W/8:0),.036,my+dy*.082+(long?0:n*H/4));
      diamond.rotation.y=Math.PI/4;
    }
  }
  for(const [x,y] of pockets) {
    const mid=x===W/2, dx=mid?0:(x?1:-1),dy=y?1:-1;
    const cap=box(mid?.116:.198,.094,mid?.095:.198,trim,x+.027*dx,-.011,y+(mid?.079:.027)*dy);
    const px=x+.014*dx,py=y+(mid?.026:.014)*dy,r=mid?.058:.076;
    disc(r+.006,.007,gold,px,.036,py);
    disc(r+.003,.008,dark,px,.037,py);
    disc(r-.004,.003,new T.MeshBasicMaterial({color:0x060908}),px,.040,py);
    for(const [a,b] of (mid?[[-.04,.104],[.04,.104]]:[[.098,.098]]))
      disc(.004,.004,gold,x+(mid?a:a*dx),.036,y+b*dy);
  }
  // Upright wall panels and a lamp line are only visible from cue height.
  const room=new T.Group();scene.add(room);
  for(let side=0;side<4;side++) {
    const wall=new T.Group();room.add(wall);wall.position.set(W/2,0,H/2);wall.rotation.y=side*Math.PI/2;
    box(10,5,.12,mat(0x102520),0,1,-3.9,wall);
    box(10,.12,.14,wood,0,.12,-3.80,wall);
    box(10,.015,.11,new T.MeshBasicMaterial({color:0xf1cd89}),0,.21,-3.8,wall);
    for(let x=-4;x<=4;x++) box(.027,2,.12,mat(0x293933),x,1,-3.79,wall);
  }
  plane(14,14,mat(0x182b26),W/2,-.5,H/2,room);
  const shadow=new T.MeshBasicMaterial({transparent:true,depthWrite:false,map:texture(128,128,c=>{
    const g=c.createRadialGradient(64,64,5,64,64,64);
    g.addColorStop(0,"#001b15f5");g.addColorStop(.54,"#001b15aa");g.addColorStop(1,"#001b1500");c.fillStyle=g;c.fillRect(0,0,128,128);
  })});
  const balls=colors.map((color,id)=>{
    const material=mat(0xffffff,84);material.specular.setHex(0x777777);
    material.map=texture(512,256,(c,w,h)=>{
      c.fillStyle=id>8?"#fffcef":color;c.fillRect(0,0,w,h);
      if(id>8){c.fillStyle=color;c.fillRect(0,73,w,110);}
      if(id) for(const x of [128,384]){
        c.fillStyle="#fffcf2";c.beginPath();c.arc(x,128,44,0,7);c.fill();
        c.fillStyle="#101419";c.textAlign="center";c.textBaseline="middle";c.font="bold 64px Arial";c.fillText(String(id),x,132);
        if (id===6 || id===9)c.fillRect(x-15,157,30,3);
      }
      else for(let x=0;x<w;x+=85){c.fillStyle="#b33127";c.beginPath();c.arc(x,128,9,0,7);c.fill();}
    });
    const ball=add(new T.SphereGeometry(R,40,28),material);
    const shade=plane(.092,.092,shadow,0,.0004,0);
    return {ball,shade};
  });
  const cue=new T.Group();scene.add(cue);
  function shaft(from,to,r,s,m){
    const part=add(new T.CylinderGeometry(r,s,to-from,24),m,0,(from+to)/2,0,cue);
    part.rotation.y=.25;
  }
  shaft(0,.006,.006,.006,mat(0x5198ad));shaft(.006,.031,.006,.006,ivory);
  shaft(.031,.85,.011,.006,mat(0xeab977));shaft(.85,1.43,.016,.011,dark);
  for(const v of [.85,.883,1.35])shaft(v,v+.009,.016,.016,gold);
  const aim=new T.Group(); scene.add(aim);
  const ghost=add(new T.RingGeometry(R-.0016,R+.0016,48),new T.MeshBasicMaterial({color:0xfffbe2,transparent:true,opacity:.83,side:T.DoubleSide}),0,.001,0,aim);
  ghost.rotation.x=-Math.PI/2;
  const guide=new T.Line(new T.BufferGeometry(),new T.LineDashedMaterial({color:0xfffce0,dashSize:.018,gapSize:.01,transparent:true,opacity:.86}));aim.add(guide);
  const exit=new T.Line(new T.BufferGeometry(),new T.LineBasicMaterial({color:0xffde83}));aim.add(exit);
  function line(l,x,y,u,w) {
    l.geometry.dispose();l.geometry=new T.BufferGeometry().setFromPoints([new T.Vector3(x,R,y),new T.Vector3(u,R,w)]);l.computeLineDistances();
  }
  let portrait=false,first=false,previous=null;
  function draw(data) {
    previous=data;
    const {positions,angle,showAim,power,side,top,moving}=data;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    const aspect=w/h;
    if (canvas.width!==Math.floor(w*renderer.getPixelRatio()) || canvas.height!==Math.floor(h*renderer.getPixelRatio())) renderer.setSize(w,h,false);
    portrait=aspect<.94;first=data.first;room.visible=first;
    const x=Math.cos(angle),y=Math.sin(angle),[cx,cy]=data.origin||positions[0]||[W/2,H/2];
    if (first) {
      eye.aspect=aspect;eye.fov=portrait?67:49;
      eye.position.set(cx-.53*x,.245,cy-.53*y);
      eye.lookAt(cx+.66*x,.006,cy+.66*y);eye.updateProjectionMatrix();
      scene.background=new T.Color(0x10241f);
    } else {
      scene.background=null;
      const a=Math.max((portrait?H:W)+.31,((portrait?W:H)+.31)*aspect)/2;
      Object.assign(ortho,{left:-a,right:a,top:a/aspect,bottom:-a/aspect,near:.01,far:10});
      ortho.position.set(W/2,4,H/2);
      ortho.up.set(portrait?1:0,0,portrait?0:-1);ortho.lookAt(W/2,0,H/2);ortho.updateProjectionMatrix();
    }
    balls.forEach(({ball,shade},i)=>{
      const p=positions[i];ball.visible=shade.visible=!!p;if(!p)return;
      ball.position.set(p[0],R,p[1]);shade.position.set(p[0]+.005,.0005,p[1]+.006);
      if(moving && ball.last){
        const du=p[0]-ball.last[0],dv=p[1]-ball.last[1];
        ball.rotateOnWorldAxis(new T.Vector3(dv,0,-du).normalize(),Math.hypot(du,dv)/R);
        ball.rotateOnWorldAxis(up,(ball.last[2]||0)-(p[2]||0));
      } else if(!moving) {
        ball.rotation.set(0,first? -Math.PI/2-angle:portrait?Math.PI/2:0,0);
        ball.rotateX(first?-.27:-Math.PI/2);
      }
      ball.last=p;
    });
    cue.visible=aim.visible=showAim&&!moving;
    if(cue.visible) {
      const off=.041+power*.046;
      cue.position.set(cx-x*off-side*y*.014,R+.003+top*.014,cy-y*off+side*x*.014);
      cue.quaternion.setFromUnitVectors(up,new T.Vector3(-x,.085,-y).normalize());
      let t=Math.min((x>0?W-R-cx:R-cx)/x||Infinity,(y>0?H-R-cy:R-cy)/y||Infinity), hit=null;
      if (Math.abs(y)<1e-8)t=(x>0?W-R-cx:R-cx)/x;
      if (Math.abs(x)<1e-8)t=(y>0?H-R-cy:R-cy)/y;
      for(const p of positions.slice(1)){
        if(!p)continue;const dx=p[0]-cx,dy=p[1]-cy,d=dx*x+dy*y,f=4*R*R-(dx*y-dy*x)**2;
        if(d>0 && f>=0 && d-Math.sqrt(f)<t){t=Math.max(0,d-Math.sqrt(f));hit=p;}
      }
      const gx=cx+x*t,gy=cy+y*t;ghost.position.set(gx,.001,gy);
      line(guide,cx,cy,gx,gy);exit.visible=!!hit;
      if(hit)line(exit,...hit,hit[0]+(hit[0]-gx)*3.2,hit[1]+(hit[1]-gy)*3.2);
    }
    renderer.render(scene,first?eye:ortho);
  }
  new ResizeObserver(()=>{if(previous)draw(previous);}).observe(canvas);
  function point(event) {
    const b=canvas.getBoundingClientRect();
    ray.setFromCamera({x:(event.clientX-b.left)*2/b.width-1,y:1-(event.clientY-b.top)*2/b.height},first?eye:ortho);
    const p=ray.ray.intersectPlane(floor,new T.Vector3());
    return p?[p.x,p.z]:null;
  }
  return {draw,point,colors};
};
