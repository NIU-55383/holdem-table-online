"use strict";
importScripts("vendor/planck.min.js","pool-snooker.js","pool-engine.js");
self.onmessage=({data:{key,variant,positions,shot}})=>{
  const paths=Pool.forGame(variant).predict(positions,shot);
  self.postMessage({key,paths});
};
