/* Shows Dollarloop alerts and opens the page when one is tapped. It stores nothing and reads no other traffic. */
self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick",e=>{const d=e.notification.data||{to:"changes"},base=self.registration.scope;e.notification.close();
 e.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(w=>{const c=w.find(c=>c.url.startsWith(base));return c?c.focus().then(()=>c.postMessage(d)):self.clients.openWindow(base+"?"+new URLSearchParams({to:d.to||"changes",k:d.k||""}))}))});
