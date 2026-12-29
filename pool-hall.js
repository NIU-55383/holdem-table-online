"use strict";
window.buildPoolHall=function({T,W,H,scene,texture,panorama}){
  const hall=new T.Group();
  hall.position.set(W/2,0,H/2);scene.add(hall);
  // Project the club once from its original eye point, not from the moving
  // camera. The last row of wall pixels meets the same row on the floor.
  const radius=6.4,segments=192,level=-.85,eye=.66;
  const elevation=(y,r)=>.5+Math.atan2(y-eye,r)/Math.PI;
  const wall=new T.CylinderGeometry(radius,radius,8,segments,32,true,-Math.PI/2);
  const {position,uv}=wall.attributes;
  for(let i=0;i<uv.count;i++){
    uv.setXY(i,1-uv.getX(i),elevation(position.getY(i)+4+level,radius));
  }
  const room=new T.Mesh(wall,new T.MeshBasicMaterial({map:panorama,side:T.BackSide}));
  room.position.y=4+level;hall.add(room);

  // A fixed parquet grain underneath the reflected window and bar lights.
  const parquet=texture(1024,1024,(c,w,h)=>{
    let seed;
    const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
    c.fillStyle="#584839";c.fillRect(0,0,w,h);
    c.translate(w/2,h/2);c.rotate(Math.PI/4);
    c.scale(w/(20*Math.SQRT2),h/(20*Math.SQRT2));
    // Include planks crossing each edge, repeating their finish on the
    // opposite side of the tile (4 rows by 20 columns after rotation).
    for(let row=-3;row<2;row++)for(let col=-11;col<14;col++){
      seed=1859+((row+4)%4*20+(col+20)%20)*7919;
      for(const turn of [0,1]){
        c.save();c.translate(row*5-col+turn*6,row*5+col);c.rotate(turn*Math.PI/2);
        const tone=186+Math.floor(rand()*54);
        c.fillStyle="rgb("+tone+","+tone+","+tone+")";c.fillRect(.012,.012,4.976,.976);
        c.fillStyle="#fff6e672";c.fillRect(.02,.02,4.96,.025);
        for(let k=0;k<36;k++){
          c.fillStyle=k%2?"#23120a20":"#fff7d81d";
          c.fillRect(rand()*1.4,rand()*.96,1+rand()*2.5,.012+rand()*.024);
        }
        c.restore();
      }
    }
  });
  parquet.wrapS=parquet.wrapT=T.RepeatWrapping;
  const ground=new T.RingGeometry(0,radius,segments,96,-Math.PI);
  const lightUV=ground.attributes.uv, grainUV=lightUV.clone();
  const shade=new T.BufferAttribute(new Float32Array(lightUV.count*3),3);
  for(let i=0;i<lightUV.count;i++){
    const x=ground.attributes.position.getX(i),z=-ground.attributes.position.getY(i);
    const r=Math.hypot(x,z);
    lightUV.setXY(i,1-i%(segments+1)/segments,elevation(level,r));
    grainUV.setXY(i,x/3.2,z/3.2);
    const dx=Math.abs(x)-W/2,dz=Math.abs(z)-H/2;
    const edge=Math.hypot(Math.max(0,dx),Math.max(0,dz))+Math.min(0,Math.max(dx,dz));
    const foot=Math.hypot(dx+.104,dz+.104);
    const s=(.13+.87*T.MathUtils.smoothstep(edge,-.12,.55))*T.MathUtils.smoothstep(foot,.04,.3);
    shade.setXYZ(i,s,s,s);
  }
  ground.setAttribute("uv1",grainUV);ground.setAttribute("color",shade);
  parquet.channel=1;
  const floor=new T.Mesh(ground,new T.MeshBasicMaterial({
    map:panorama,lightMap:parquet,lightMapIntensity:Math.PI*1.28,vertexColors:true
  }));
  floor.name="club-floor";floor.rotation.x=-Math.PI/2;floor.position.y=level;hall.add(floor);
};
