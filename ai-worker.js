"use strict";
importScripts("./tactical-ai.js?v=tactical-v1-20261210");
self.addEventListener("message",event=>{
 const m=event.data||{};if(m.type!=="think")return;
 try{self.postMessage({type:"result",id:m.id,choice:DarkChessAI.choose(m.snapshot,m.legal,m.comboPos,m.options)});}
 catch(e){self.postMessage({type:"error",id:m.id,error:String(e&&e.message||e)});}
});
