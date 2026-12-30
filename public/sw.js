/* Shows Dollarloop alerts and opens the right place when one is tapped. A push carries no text: this reads the public change list. */
const BASE=self.registration.scope,CARD={icon:"icon-192.png",badge:"icon-192.png"};
self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
const mem=async v=>{const c=await caches.open("dollarloop-alerts");if(v===undefined){const r=await c.match("last");return r?r.text():""}await c.put("last",new Response(v))};
const good=x=>x&&typeof x.t==="string"&&/^20\d\d-[\dT:.Z-]+$/.test(x.at)&&/^[a-z]+(\/[A-Za-z]+){0,2}$/.test(x.to);
const show=(t,body,to,k)=>self.registration.showNotification(t,{...CARD,body,tag:"dl-"+(k||to),data:{to,k}});
async function news(){let L=null;try{L=((await(await fetch("alerts.json?"+Date.now(),{cache:"no-store"})).json()).list||[]).filter(good)}catch(e){}
 const last=await mem();if(!last){await mem(L?.[0]?.at||new Date().toISOString());return show("Dollarloop alerts are on","You'll hear when the odds, an index or the crisis map changes.","changes")}
 const n=(L||[]).filter(x=>x.at>last);if(!n.length)return show("Something changed in Dollarloop","Tap to see the latest changes.","changes");
 await mem(L[0].at);const one=n.length>4?3:4;if(n.length>4)await show(`${n.length-3} more changes in Dollarloop`,n.slice(3,7).map(x=>x.t).join("\n"),"changes");
 for(const x of n.slice(0,one).reverse())await show(x.t,x.d||x.g||"",x.to,x.at+x.t);
 if(self.navigator.setAppBadge)await self.navigator.setAppBadge(n.length).catch(()=>{})}
self.addEventListener("push",e=>e.waitUntil(news()));
self.addEventListener("notificationclick",e=>{const d=e.notification.data||{to:"changes"};e.notification.close();
 e.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(w=>{const c=w.find(c=>c.url.startsWith(BASE));return c?c.focus().then(()=>c.postMessage(d)):self.clients.openWindow(BASE+"?"+new URLSearchParams({to:d.to||"changes",k:d.k||""}))}))});
