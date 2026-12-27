"use strict";
window.buildPoolHall=function({T,W,H,scene,texture,grain,plane}){
  const hall=new T.Group();
  hall.position.set(W/2,0,H/2);scene.add(hall);
  const flat=opts=>new T.MeshBasicMaterial(opts);
  const floor=texture(1536,1536,(c,w,h)=>{
    c.fillStyle="#1e1511";c.fillRect(0,0,w,h);
    for(let i=0;i<48;i++)for(let j=-1;j<9;j++){
      const x=j*192+(i%3)*64,y=i*32;
      c.fillStyle=["#493831","#3b302b","#514039","#41332b"][(Math.random()*4)|0];
      c.fillRect(x,y,191,31);
      for(let k=0;k<10;k++){
        c.fillStyle=k%2?"#110b071b":"#ac846910";
        c.fillRect(x+Math.random()*32,y+Math.random()*30,132,1);
      }
    }
    grain(c,w,h,9);
    {
      c.save();c.translate(w/2,h/2);c.scale((W+.65)*64/180,(H+.48)*64/180);
      const g=c.createRadialGradient(0,0,60,0,0,225);
      g.addColorStop(0,"#050707ef");g.addColorStop(.68,"#070504cc");g.addColorStop(1,"#110a0700");
      c.fillStyle=g;c.fillRect(-225,-225,450,450);c.restore();
    }
  });
  floor.wrapS=floor.wrapT=T.RepeatWrapping;
  floor.repeat.set(3,3);
  floor.anisotropy=8;
  return plane(36,36,flat({map:floor,transparent:true,depthWrite:false}),0,-.85,0,hall);
};
