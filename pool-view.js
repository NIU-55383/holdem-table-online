"use strict";
const cueTip=snooker=>snooker?.0047:.006;

function poolCuePose({W,H,R,snooker,pullDistance},data){
  const {positions,layout=positions,angle,side,top,power}=data;
  const [cx,cy]=data.origin||positions[0], x=Math.cos(angle),y=Math.sin(angle);
  const tip=cueTip(snooker), s=side*.014;
  const ox=cx-s*y,oy=cy+s*x;
  const behind=p=>(ox-p[0])*x+(oy-p[1])*y;
  const lateral=p=>(p[1]-oy)*x-(p[0]-ox)*y;
  function edge(dx,dy,inset){
    const limit=(p,d,size)=>Math.abs(d)<1e-8?Infinity:((d>0?size-p:p)-inset)/Math.abs(d);
    return Math.max(0,Math.min(limit(ox,dx,W),limit(oy,dy,H)));
  }
  // The shaft tapers before the first brass ring. Allow for the deepest
  // follow-through when estimating its thickness over a stationary ball.
  const radius=b=>b>.69?.016:tip+(.011-tip)*Math.min(1,(Math.max(0,b)+.15)/.826);
  const pad=radius(edge(-x,-y,0))+.001;
  const railHeight=.044+pad-R;
  const back=edge(-x,-y,pad);
  const maxTilt=.68;
  let h=Math.max(.003+top*.014,railHeight*Math.cos(maxTilt)-back*Math.sin(maxTilt));
  // In the vertical plane of the shot, h is perpendicular to the cue.
  // Find the lowest tangent clearing every obstacle, using the pre-shot
  // layout so the butt never swings down as a ball rolls out of the way.
  const obstacles=[];
  for(const p of layout.slice(1)){
    if(!p)continue;
    const b=behind(p),l=lateral(p),r=R+radius(b)+.001;
    if(b<=0||b>1.8||Math.abs(l)>=r)continue;
    const clearance=Math.sqrt(r*r-l*l);
    h=Math.max(h,clearance-b*Math.sin(maxTilt));
    obstacles.push({b,clearance});
  }
  let tilt=Math.max(.085,Math.atan2(railHeight,back)-Math.asin(Math.min(1,h/Math.hypot(railHeight,back))));
  for(const {b,clearance} of obstacles)
    tilt=Math.max(tilt,Math.asin(Math.min(1,(clearance-h)/b)));
  const cos=Math.cos(tilt),sin=Math.sin(tilt);
  // Contact is with the flat leather disc, not the point at its centre.
  const contact=gap=>Math.sqrt(R*R-Math.max(0,gap-tip)**2);
  let d=contact(Math.hypot(h,s))+(data.cueOffset??pullDistance(power));
  // Stop the forward stroke at the cloth, the opposite rail, or a ball
  // returning towards the tip. Only the rendered cue moves, never a ball.
  d=Math.max(d,(.001+tip*cos-R-h*cos)/sin,(h*sin-edge(x,y,tip+.001))/cos);
  for(const p of positions){
    if(!p)continue;
    const b=behind(p),drop=.133*(p[3]||0);
    const gap=Math.hypot(lateral(p),h+b*sin+drop*cos);
    if(gap<R+tip)d=Math.max(d,b*cos-drop*sin+contact(gap));
  }
  const offset=d*cos-h*sin;
  return {x:ox-x*offset,y:R+h*cos+d*sin,z:oy-y*offset,cos,sin,h};
}

if(typeof window==="undefined")module.exports=poolCuePose;
else window.createPoolView = function (canvas,engine) {
  const T=THREE, {W,H,R,wells,cushions,jaw,head,snooker}=engine, scene=new T.Scene();
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));
  const ortho=new T.OrthographicCamera(), eye=new T.PerspectiveCamera(51,1,.006,40);
  const up=new T.Vector3(0,1,0), floor=new T.Plane(up,-R), ray=new T.Raycaster();
  const palette=["#fffbea","#f6bd10","#1665cc","#de302c","#6b3e9f","#ff7114","#138650","#9c2134","#11161e"];
  const colors=snooker?["#fff9e6",...Array(15).fill("#d21924"),"#ffc923","#00985f","#8a4926","#165ac2","#f48ba7","#090c12"]:
    Array.from({length:16},(_,i)=>palette[i>8?i-8:i]);
  function texture(w,h,paint) {
    const c=document.createElement("canvas"); c.width=w;c.height=h;
    paint(c.getContext("2d"),w,h);
    const t=new T.CanvasTexture(c); t.colorSpace=T.SRGBColorSpace; t.anisotropy=4; return t;
  }
  const panorama=new T.TextureLoader().load("pool-club.png",()=>{if(previous)draw(previous);});
  panorama.mapping=T.EquirectangularReflectionMapping;panorama.colorSpace=T.SRGBColorSpace;
  const mat=(color,shininess=18)=>new T.MeshPhongMaterial({color,shininess,specular:0x393735});
  const dark=mat(0x111815), gold=mat(0xd6af69,74), ivory=mat(0xffedbe);
  function add(geo,m,x=0,y=0,z=0,parent=scene) {
    const obj=new T.Mesh(geo,m); obj.position.set(x,y,z); parent.add(obj); return obj;
  }
  const box=(w,h,d,m,x,y,z,p)=>add(new T.BoxGeometry(w,h,d),m,x,y,z,p);
  const disc=(r,h,m,x,y,z)=>add(new T.CylinderGeometry(r,r,h,48),m,x,y,z);
  const plane=(w,h,m,x,y,z,p)=>{const obj=add(new T.PlaneGeometry(w,h),m,x,y,z,p);obj.rotation.x=-Math.PI/2;return obj;};
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  const lamp=new T.DirectionalLight(0xfff7ed,1.53);
  lamp.target.position.set(W/2,0,H/2);scene.add(lamp.target);
  lamp.position.copy(lamp.target.position).add(new T.Vector3(-1.65,4,-1.25));
  lamp.castShadow=true;
  const mapSize=Math.min(renderer.capabilities.maxTextureSize,canvas.clientWidth<650?1024:2048);
  lamp.shadow.mapSize.set(mapSize,mapSize);
  const cover=Math.hypot(W,H)/2+.18;
  Object.assign(lamp.shadow.camera,{left:-cover,right:cover,bottom:-cover,top:cover,near:1,far:9});
  lamp.shadow.camera.updateProjectionMatrix();
  lamp.shadow.bias=-.00009;lamp.shadow.normalBias=.00045;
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
    ctx.save();ctx.scale(1.54,1);
    const g=ctx.createRadialGradient(w/3.08,h*.46,52,w/3.08,h*.5,h*.86);
    g.addColorStop(0,"#70c94f");g.addColorStop(.67,"#45a644");g.addColorStop(1,"#287534");
    ctx.fillStyle=g;ctx.fillRect(0,0,w,h);ctx.restore();
    grain(ctx,w,h,19);
    // Ambient occlusion on the cloth follows the six real cushion segments.
    for(const [x,y,u,v] of cushions){
      ctx.save();ctx.translate(x*w/W,y*h/H);
      if(x===u)ctx.rotate(Math.PI/2);
      const len=Math.hypot(u-x,v-y)*w/W;
      ctx.scale(1,x===u?(x<0?-1:1):(y<0?1:-1));
      const start=jaw*w/W,shade=ctx.createLinearGradient(0,start,0,start+38);
      shade.addColorStop(0,"#00140fc9");shade.addColorStop(.23,"#00241b66");shade.addColorStop(1,"#00241b00");
      ctx.fillStyle=shade;ctx.fillRect(0,start,len,38);ctx.restore();
    }
    for(const {x,y,r} of wells){
      const u=x*w/W,v=y*h/H,edge=r*w/W;
      const shade=ctx.createRadialGradient(u,v,edge-1,u,v,edge+20);
      shade.addColorStop(0,"#03170ed4");shade.addColorStop(.4,"#081b1144");shade.addColorStop(1,"#081b1100");
      ctx.fillStyle=shade;ctx.fillRect(u-edge-21,v-edge-21,2*edge+42,2*edge+42);
    }
    ctx.fillStyle="#ffffff92";
    ctx.fillRect(w*head/W,0,1.65,h);
    for(const [x,z] of engine.spots||[[W*.75,H/2]]){
      ctx.beginPath();ctx.arc(w*x/W,h*z/H,snooker?2.8:4,0,7);ctx.fill();
    }
    ctx.beginPath();ctx.arc(w*head/W,h/2,h*(snooker?engine.D/H:.145),Math.PI/2,Math.PI*1.5);
    ctx.strokeStyle="#ffffff80";ctx.lineWidth=1.7;ctx.stroke();
  });
  // Shapes lie in (x, -z); extrusion is up. The slate really is cut through at the wells.
  function rounded(x,z,w,h,r) {
    const s=new T.Shape(), y=-z-h;
    s.moveTo(x+r,y);
    s.lineTo(x+w-r,y);s.absarc(x+w-r,y+r,r,-Math.PI/2,0);
    s.lineTo(x+w,y+h-r);s.absarc(x+w-r,y+h-r,r,0,Math.PI/2);
    s.lineTo(x+r,y+h);s.absarc(x+r,y+h-r,r,Math.PI/2,Math.PI);
    s.lineTo(x,y+r);s.absarc(x+r,y+r,r,Math.PI,Math.PI*1.5);
    return s;
  }
  function solid(s,base,depth,m,bevel=0){
    const geo=depth?new T.ExtrudeGeometry(s,{depth,bevelEnabled:!!bevel,bevelSize:bevel,bevelThickness:bevel,bevelSegments:4,curveSegments:16}):new T.ShapeGeometry(s,24);
    const o=add(geo,m,0,base,0);o.rotation.x=-Math.PI/2;
    return o;
  }
  function surround(outer,inner,y,h,m,b=0) {
    const edge=d=>rounded(-d,-d,W+2*d,H+2*d,d+.053);
    const s=edge(outer);s.holes.push(edge(inner));solid(s,y,h,m,b);
  }
  const cloth=rounded(-.088,-.088,W+.176,H+.176,.108);
  for(const {x,y,r} of wells)cloth.holes.push(new T.Path().absarc(x,-y,r,0,2*Math.PI,true));
  const nap=texture(512,512,(c,w,h)=>{
    c.fillStyle="#858585";c.fillRect(0,0,w,h);
    for(let i=0;i<64000;i++){
      c.fillStyle=i%2?"#fff5":"#0004";
      c.fillRect(Math.random()*w,Math.random()*h,.6+Math.random()*1.7,.85);
    }
  });
  nap.wrapS=nap.wrapT=T.RepeatWrapping;nap.repeat.set(W/.28,H/.28);
  const baize=new T.MeshPhongMaterial({map:felt,bumpMap:nap,bumpScale:.00014,
    color:0xdadada,specular:0x20381a,shininess:13});
  const slate=solid(cloth,0,0,baize);
  const {uv,position}=slate.geometry.attributes;
  for(let i=0;i<uv.count;i++)uv.setXY(i,position.getX(i)/W,1+position.getY(i)/H);
  slate.receiveShadow=true;
  const wood=mat(0xffffff,54);
  wood.map=texture(1024,256,(c,w,h)=>{
    c.fillStyle="#542d21";c.fillRect(0,0,w,h);
    for(let i=0;i<540;i++){
      c.strokeStyle=i%2?"#1b131135":"#da925330";c.beginPath();const y=Math.random()*h;
      for(let x=0;x<=w;x+=8)c.lineTo(x,y+Math.cos(x/97+i*.2)*3);c.stroke();
    }grain(c,w,h,9);
  });
  wood.map.wrapS=wood.map.wrapT=T.RepeatWrapping;wood.map.repeat.set(1.6,3);
  wood.envMap=panorama;wood.combine=T.AddOperation;wood.reflectivity=.13;
  gold.envMap=panorama;gold.combine=T.AddOperation;gold.reflectivity=.28;
  const leatherMap=texture(512,512,(ctx,w,h)=>{ctx.fillStyle="#aaa";ctx.fillRect(0,0,w,h);grain(ctx,w,h,100);});
  leatherMap.wrapS=leatherMap.wrapT=T.RepeatWrapping;leatherMap.repeat.set(7,7);
  const rail=mat(0x39883b,9), trim=mat(0x251e1c,42), leather=mat(snooker?0xb08354:0x33201b,12);
  leather.bumpMap=leatherMap;leather.bumpScale=.0006;
  rail.bumpMap=nap;rail.bumpScale=.00009;
  rail.specular.setHex(0x111511);
  solid(rounded(-.122,-.122,W+.244,H+.244,.175),-.235,.123,trim,.012);
  surround(.131,.082,-.144,.159,wood,.005);
  surround(.134,.121,-.116,.006,gold);
  surround(.133,.076,-.005,.042,wood,.003);
  surround(.125,.122,.040,.001,gold);
  surround(.078,.061,.002,.036,trim,.002);
  surround(.073,.071,.040,.001,gold);
  for(const [x,y,u,w] of cushions) {
    const long=y===w, dx=long?0:(x<0?-1:1),dy=long?(y<0?-1:1):0;
    const r=jaw-.004;
    solid(rounded(x-r,y-r,u-x+2*r,w-y+2*r,r),.005,.031,rail,.004).castShadow=true;
    // A narrow piping seam follows the fold where the cushion meets the wooden rail.
    const seam=add(new T.CylinderGeometry(.0013,.0013,long?u-x:w-y,10),trim,
      (x+u)/2+dx*(jaw-.007),.040,(y+w)/2+dy*(jaw-.007));
    if(long)seam.rotation.z=Math.PI/2;else seam.rotation.x=Math.PI/2;
    if(!snooker)for(let n=-1;n<=1;n++){
      const diamond=box(.012,.002,.012,ivory,(x+u)/2+dx*.066+(long?n*W/8:0),.041,(y+w)/2+dy*.066+(long?0:n*H/4));
      diamond.rotation.y=Math.PI/4;
    }
  }
  const lining=new T.MeshBasicMaterial({color:0x110e0e,side:T.DoubleSide});
  const pit=new T.MeshBasicMaterial({color:0x050505});
  const throat=new T.MeshBasicMaterial({side:T.DoubleSide,map:texture(32,128,(c,w,h)=>{
    const g=c.createLinearGradient(0,0,0,h);
    g.addColorStop(0,"#352522");g.addColorStop(.13,"#160f0e");g.addColorStop(1,"#020202");
    c.fillStyle=g;c.fillRect(0,0,w,h);
  })});
  for(const {x,y,r,dx,dy} of wells){
    add(new T.CylinderGeometry(r,r*.79,.1,64,1,true),throat,x,-.05,y);
    disc(r*.82,.004,pit,x,-.101,y);
    const rim=add(new T.TorusGeometry(r+.0006,.0018,10,64),lining,x,-.001,y);
    rim.rotation.x=Math.PI/2;
    const theta=Math.atan2(-dy,dx);
    function lip(inner,outer,y0,h,m,arc,b){
      const a=theta-arc/2,s=new T.Shape();
      s.absarc(x,-y,outer,a,a+arc);s.absarc(x,-y,inner,a+arc,a,true);s.closePath();
      solid(s,y0,h,m,b);
    }
    lip(r+.004,r+.062,.002,.037,leather,dx?3.83:3.12,.003);
    lip(r+.007,r+.009,.042,.001,trim,dx?3.8:3.1,0);
    lip(r+.052,r+.054,.042,.001,gold,dx?3.65:3,0);
    const stitches=[];
    for(let a=-1.4;a<=1.4;a+=.113){
      for(const delta of [0,.068])stitches.push(new T.Vector3(x+(r+.045)*Math.cos(theta+a+delta),.0425,y-(r+.045)*Math.sin(theta+a+delta)));
    }
    scene.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(stitches),new T.LineBasicMaterial({color:0xdaa875})));
    for(const d of [-1,1]){
      const a=theta+d*(dx?1.56:1.25);
      disc(.0038,.002,gold,x+.081*Math.cos(a),.043,y-.081*Math.sin(a));
    }
  }
  for(const x of [.104,W-.104])for(const z of [.104,H-.104]){
    const points=[[.105,-.85],[.107,-.8],[.088,-.78],[.073,-.73],[.1,-.51],[.085,-.45],[.125,-.422],[.113,-.35],[.135,-.23]];
    add(new T.LatheGeometry(points.map(p=>new T.Vector2(...p)),32),wood,x,0,z);
    for(const y of [-.789,-.422,-.31])disc(y<-.5?.104:.125,.013,gold,x,y,z);
  }
  scene.background=new T.Color(0x211c18);
  buildPoolHall({T,W,H,scene,texture,panorama});
  const shadow=new T.MeshBasicMaterial({opacity:.8,transparent:true,depthWrite:false,map:texture(128,128,c=>{
    const g=c.createRadialGradient(64,64,5,64,64,64);
    g.addColorStop(0,"#00100cfb");g.addColorStop(.36,"#001711cf");g.addColorStop(.66,"#021e1548");g.addColorStop(1,"#081b1100");c.fillStyle=g;c.fillRect(0,0,128,128);
  })});
  const balls=colors.map((color,id)=>{
    const material=mat(0xffffff,118);material.specular.setHex(0xb2b2b2);
    material.envMap=panorama;material.combine=T.AddOperation;material.reflectivity=.33;
    material.map=texture(512,256,(c,w,h)=>{
      if(snooker){c.fillStyle=color;c.fillRect(0,0,w,h);return;}
      c.fillStyle=id>8?"#fffcef":color;c.fillRect(0,0,w,h);
      if(id>8){c.fillStyle=color;c.fillRect(0,73,w,110);}
      if(id) for(const x of [128,384]){
        c.fillStyle="#fffcf2";c.beginPath();c.arc(x,128,44,0,7);c.fill();
        c.fillStyle="#101419";c.textAlign="center";c.textBaseline="middle";c.font="bold 64px Arial";c.fillText(String(id),x,132);
        if (id===6 || id===9)c.fillRect(x-15,157,30,3);
      }
      else for(let x=0;x<w;x+=85){c.fillStyle="#b33127";c.beginPath();c.arc(x,128,9,0,7);c.fill();}
    });
    const ball=add(new T.SphereGeometry(R,56,40),material);
    ball.castShadow=ball.receiveShadow=true;
    const shade=plane(3.1*R,3.1*R,shadow,0,.0004,0);
    return {ball,shade};
  });
  const cue=new T.Group();cue.name="pool-cue";scene.add(cue);
  function shaft(from,to,r,s,m){
    const part=add(new T.CylinderGeometry(r,s,to-from,24),m,0,(from+to)/2,0,cue);
    part.rotation.y=.25;part.castShadow=true;
  }
  const ash=mat(0xffffff,44);
  ash.map=texture(512,1024,(c,w,h)=>{
    c.fillStyle="#eec181";c.fillRect(0,0,w,h);
    for(let i=0;i<120;i++){
      c.strokeStyle="#562d1522";c.beginPath();
      for(let j=0;j<=h;j+=16)c.lineTo(i*4.4+Math.sin(j/148+i*.08)*6,j);
      c.stroke();
    }
    grain(c,w,h,10);
  });
  const tip=cueTip(snooker);
  shaft(0,.006,tip,tip,mat(0x5198ad));shaft(.006,.024,tip,tip,snooker?gold:ivory);
  shaft(.024,.85,.011,tip,ash);shaft(.85,1.43,.016,.011,dark);
  for(const v of [.85,.883,1.35])shaft(v,v+.009,.016,.016,gold);
  const aim=new T.Group(); scene.add(aim);
  const ink=(color,opacity)=>new T.MeshBasicMaterial({color,transparent:true,opacity,depthWrite:false});
  const ghost=add(new T.SphereGeometry(R,32,24),new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`varying float rim;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        vec3 view=isOrthographic?vec3(0.,0.,1.):normalize(-p.xyz);
        rim=1.-max(0.,dot(normalMatrix*normal,view));
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader:`varying float rim;
      void main(){gl_FragColor=vec4(1.,.99,.9,.09+.8*pow(rim,2.));}`
  }),0,R,0,aim);
  const footprint=plane(3*R,3*R,shadow,0,.0005,0,aim);
  const ring=add(new T.RingGeometry(R-.002,R+.002,48),ink(0xfffbe2,.9),0,.001,0,aim);
  ring.rotation.x=-Math.PI/2;
  const mark=add(new T.SphereGeometry(.008,16,12),ink(0xffcf62,1),0,R,0,aim);
  const arrow=add(new T.ConeGeometry(.011,.027,16),ink(0xffcf62,.96),0,R,0,aim);
  const dashes=new T.InstancedMesh(new T.CylinderGeometry(.0019,.0019,1,8),ink(0xfffce0,.86),128);
  dashes.frustumCulled=false;aim.add(dashes);
  const dash=new T.Object3D(),along=new T.Vector3(),screen=new T.Vector3();
  function pathMesh(name,color){
    const mesh=new T.InstancedMesh(new T.CylinderGeometry(.0026,.0026,1,8),ink(color,.95),96);
    mesh.name=name;mesh.frustumCulled=false;aim.add(mesh);
    mesh.tip=add(arrow.geometry,mesh.material,0,R,0,aim);
    return mesh;
  }
  const whitePath=pathMesh("cue-path",0x81eeff),objectPath=pathMesh("target-path",0xffda74);
  function trajectory(mesh,x,y,points,budget){
    mesh.count=0;mesh.tip.visible=false;
    for(const [px,py] of points){
      const distance=Math.hypot(px-x,py-y);
      if(distance<.004)continue;
      const len=Math.min(distance,budget);
      along.set(px-x,0,py-y).normalize();
      screen.set(x,R,y).addScaledVector(along,len).project(first?eye:ortho);
      if(Math.abs(screen.x)>.92||Math.abs(screen.y)>.95||screen.z>1)break;
      dash.quaternion.setFromUnitVectors(up,along);
      dash.position.set(x,R,y).addScaledVector(along,len/2);
      dash.scale.y=len+.0006;dash.updateMatrix();mesh.setMatrixAt(mesh.count++,dash.matrix);
      x+=along.x*len;y+=along.z*len;budget-=len;
      if(budget<=.001)break;
    }
    if(!mesh.count)return;
    mesh.instanceMatrix.needsUpdate=true;
    mesh.tip.visible=true;mesh.tip.position.set(x,R,y);
    mesh.tip.quaternion.copy(dash.quaternion);
  }
  let worker,pending,requested,preview;
  function dispatch(){
    if(pending||!requested||preview?.key===requested.key)return;
    pending=true;worker.postMessage(requested);
  }
  function predict(positions,shot){
    // Keep one job in flight and coalesce drag events to the newest input.
    const key=JSON.stringify([positions,shot]);
    if(preview?.key===key){requested=null;return preview.paths;}
    if(!worker){
      worker=new Worker("pool-preview-worker.js");
      worker.onmessage=({data})=>{
        pending=false;
        if(data.key===requested?.key){
          preview=data;
          if(previous)draw(previous);
        }else dispatch();
      };
    }
    requested={key,variant:snooker?"snooker":"heyball",positions,shot};dispatch();
  }
  function aimPath(data,cx,cy,x,y){
    const {positions,guide,angle,power,side,top}=data;
    const range={short:.32,medium:.86,full:Math.hypot(W,H)+.1}[guide];
    let hit=engine.trace(positions,cx,cy,x,y,range);
    const paths=hit.kind||power?predict(positions,{angle,side,top,power:power||.6}):null;
    if(paths?.stop&&Math.hypot(paths.stop[0]-cx,paths.stop[1]-cy)<range){
      hit={x:paths.stop[0],y:paths.stop[1],kind:"stop"};
    }
    const {kind,nx,ny,x:gx,y:gy}=hit;
    const distance=Math.hypot(gx-cx,gy-cy);
    const pocket=kind==="pocket",bank=kind==="rail"||kind==="jaw";
    const color=pocket?0x69ffbe:kind==="jaw"?0xff9255:0xffda74;
    ghost.visible=footprint.visible=!!kind&&!pocket;
    ring.visible=!!kind;mark.visible=!!kind&&kind!=="stop";arrow.visible=pocket;
    whitePath.count=objectPath.count=0;
    whitePath.tip.visible=objectPath.tip.visible=false;
    ghost.position.set(gx,R,gy);footprint.position.set(gx,.0005,gy);
    ring.position.set(gx,.001,gy);ring.material.color.set(bank||pocket?color:0xfffbe2);
    dash.quaternion.setFromUnitVectors(up,along.set(x,0,y));
    const end=distance-(ghost.visible?R:0);
    dashes.count=0;
    for(let s=R;s<end&&dashes.count<128;s+=.042){
      const len=Math.min(.023,end-s);
      dash.position.set(cx+x*(s+len/2),R,cy+y*(s+len/2));
      dash.scale.y=len;dash.updateMatrix();dashes.setMatrixAt(dashes.count++,dash.matrix);
    }
    dashes.instanceMatrix.needsUpdate=true;
    if(!mark.visible)return;
    mark.material.color.set(color);arrow.material.color.set(color);
    mark.position.set(gx-(pocket?0:nx*R),R,gy-(pocket?0:ny*R));
    if(pocket){
      arrow.position.set(gx,.012,gy);
      arrow.quaternion.setFromUnitVectors(up,along.set(-nx,-1.2,-ny).normalize());
    }else if(paths){
      const budget={short:.115,medium:.225,full:.34}[guide];
      trajectory(whitePath,gx,gy,paths.cue,budget);
      if(kind==="ball"&&paths.target===hit.index){
        const p=positions[hit.index];
        trajectory(objectPath,p[0],p[1],paths.object,budget);
      }
    }
  }
  let portrait=false,first=false,previous=null;
  const axis=new T.Vector3();
  function camera(data,aspect,cx,cy,lift,pose){
    const mix=T.MathUtils.lerp, yaw=data.lookAngle;
    const x=Math.cos(yaw),z=Math.sin(yaw);
    const close=Math.max(1,data.zoom);
    const near=.52/Math.pow(close,.63);
    const height=pose?Math.max(data.eyeHeight,R+(pose.h+near*pose.sin+.045)/pose.cos):data.eyeHeight;
    const ahead=.63/close;
    // The eye is 1.76 m above the floor when upright. Step back on the
    // floor to fit the rails on narrow screens, never crane up over the table.
    const standing=data.orbit?.height??.91, rail=standing-.05, u=W/2+.14,v=H/2+.14;
    const span=Math.hypot(x,.03)*u+Math.hypot(z,.03)*v;
    const halfFov=T.MathUtils.degToRad(mix(39,27,T.MathUtils.smoothstep(aspect,.75,1.85)));
    const tx=Math.tan(halfFov)*aspect*.94;
    const smoothMax=(a,b)=>(a+b+Math.hypot(a-b,.08))/2;
    const step=span+.62;
    let distance=step,upright;
    // Recompute the near corners' projected depths as the viewer steps back
    // and levels their gaze. A soft max avoids a jerk when the limiting corner changes.
    for(let pass=0;pass<4;pass++){
      const down=Math.atan2(standing,distance-span),far=Math.atan2(rail,distance+span);
      upright=smoothMax((down+far)/2-.085,down-halfFov*.92);
      const cp=Math.cos(upright),sp=Math.sin(upright);
      distance=step;
      for(const i of [-u,u])for(const j of [-v,v]){
        const along=i*x+j*z, across=i*z-j*x;
        distance=smoothMax(distance,(Math.abs(across)/tx-rail*sp)/cp-along);
      }
    }
    // Raise the head along the cue first, then step back from the rail.
    const stepBack=lift*lift*(2-lift);
    const pitch=mix(Math.max(Math.atan2(height-R,near+ahead),Math.atan2(height-R,near)-.18),upright,lift);
    eye.aspect=aspect;
    eye.fov=mix((portrait?59:46)/Math.pow(close,.15),T.MathUtils.radToDeg(2*halfFov),stepBack);
    eye.position.set(mix(cx-near*x,W/2-distance*x,stepBack),mix(height,standing,lift),mix(cy-near*z,H/2-distance*z,stepBack));
    eye.lookAt(eye.position.x+x,eye.position.y-Math.tan(pitch),eye.position.z+z);
    eye.zoom=1;
    eye.updateProjectionMatrix();
    const orbit=data.orbit;
    if(orbit?.focus&&orbit.zoom>1){
      // Crop the normal standing view around the inspected world point.
      // Off-axis projection keeps the point under the pointer as the lens zooms.
      eye.updateMatrixWorld();
      const p=orbit.focus.clone().project(eye);
      eye.zoom=orbit.zoom;eye.updateProjectionMatrix();
      const m=eye.projectionMatrix.elements;
      m[8]=(eye.zoom-1)*p.x;
      m[9]=(eye.zoom-1)*p.y;
      eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
    }
  }
  function draw(data) {
    previous=data;
    const {positions,angle,showAim,moving}=data;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    const aspect=w/h;
    if (canvas.width!==Math.floor(w*renderer.getPixelRatio()) || canvas.height!==Math.floor(h*renderer.getPixelRatio())) renderer.setSize(w,h,false);
    // A longer score or foul message must not rotate the table mid-rack.
    portrait=innerHeight>innerWidth+200;first=data.first;
    // Fit the entire wooden surround with a small margin beyond its .134 m lip.
    const border=.145;
    const a=Math.max((portrait?H:W)+2*border,((portrait?W:H)+2*border)*aspect)/2;
    const lift=data.lift||0, zoom=(data.zoom||1)*(1-lift)+lift;
    const half=a/zoom;
    const center=data.focus||[W/2,H/2];
    const bound=(v,size,r)=>Math.max(Math.min(size/2,r-border),Math.min(Math.max(size/2,size-r+border),v));
    const fx=bound(center[0],W,portrait?half/aspect:half),fy=bound(center[1],H,portrait?half:half/aspect);
    ortho.position.set(fx,4,fy);ortho.up.set(portrait?1:0,0,portrait?0:-1);ortho.lookAt(fx,0,fy);
    const x=Math.cos(angle),y=Math.sin(angle),[cx,cy]=data.origin||positions[0]||[W/2,H/2];
    cue.visible=data.cueOffset!=null||showAim&&!moving;
    const pose=cue.visible||first&&data.layout?poolCuePose(engine,data):null;
    if (first) {
      camera(data,aspect,cx,cy,lift,pose);
    } else {
      Object.assign(ortho,{left:-half,right:half,top:half/aspect,bottom:-half/aspect,near:.01,far:10});
      ortho.updateProjectionMatrix();
    }
    balls.forEach(({ball,shade},i)=>{
      const p=positions[i];ball.visible=shade.visible=!!p;if(!p)return;
      const fall=p[3]||0;
      ball.position.set(p[0],R-.133*fall,p[1]);
      ball.material.color.setScalar(1-.97*fall);
      ball.material.reflectivity=.33*(1-fall);
      shade.visible=fall<.15;shade.position.set(p[0],.0005,p[1]);
      shade.scale.setScalar(Math.max(0,1-fall*7));
      if(moving && !data.returning && ball.last){
        const du=p[0]-ball.last[0],dv=p[1]-ball.last[1];
        ball.rotateOnWorldAxis(axis.set(dv,0,-du).normalize(),Math.hypot(du,dv)/R);
        ball.rotateOnWorldAxis(up,(ball.last[2]||0)-(p[2]||0));
      } else if(!data.orbit||!ball.last) {
        if(data.returning)ball.rest??=ball.quaternion.clone();
        else ball.rest=null;
        ball.rotation.set(0,first? -Math.PI/2-data.lookAngle:portrait?Math.PI/2:0,0);
        ball.rotateX(first?-Math.atan2(eye.position.y,Math.hypot(eye.position.x-p[0],eye.position.z-p[1])):-Math.PI/2);
        if(ball.rest)ball.quaternion.slerp(ball.rest,1-data.returning);
      }
      ball.last=p;
    });
    aim.visible=showAim&&!moving&&data.guide!=="off";
    if(cue.visible) {
      cue.position.set(pose.x,pose.y,pose.z);
      cue.quaternion.setFromUnitVectors(up,axis.set(-x*pose.cos,pose.sin,-y*pose.cos));
    }
    if(aim.visible)aimPath(data,cx,cy,x,y);
    else requested=null;
    renderer.render(scene,first?eye:ortho);
  }
  const observer=new ResizeObserver(()=>{if(previous)draw(previous);});
  observer.observe(canvas);
  function aimRay(event){
    const b=canvas.getBoundingClientRect();
    ray.setFromCamera({x:(event.clientX-b.left)*2/b.width-1,y:1-(event.clientY-b.top)*2/b.height},first?eye:ortho);
  }
  function point(event) {
    aimRay(event);
    const p=ray.ray.intersectPlane(floor,new T.Vector3());
    return p?[p.x,p.z]:null;
  }
  function inspect(event){
    aimRay(event);
    const hit=ray.intersectObjects(balls.filter(b=>b.ball.visible).map(b=>b.ball),false)[0];
    if(hit)return hit.point;
    const ground=ray.ray.intersectPlane(new T.Plane(up,0),new T.Vector3());
    if(ground&&ground.x>=-.14&&ground.x<=W+.14&&ground.z>=-.14&&ground.z<=H+.14)return ground;
    return previous.orbit.focus||new T.Vector3(W/2,R,H/2);
  }
  function dispose(){
    previous=null;observer.disconnect();
    worker?.terminate();
    dashes.dispose();whitePath.dispose();objectPath.dispose();
    const assets=new Set([panorama]);
    scene.traverse(o=>{
      if(!o.material)return;
      assets.add(o.geometry);assets.add(o.material);
      for(const key of ["map","bumpMap"])if(o.material[key])assets.add(o.material[key]);
    });
    for(const a of assets)a.dispose();
    lamp.shadow.dispose();renderer.dispose();
  }
  return {draw,point,inspect,center:()=>[ortho.position.x,ortho.position.z],colors,dispose};
};
