// No fetch handler or application cache. Authenticated content stays network-only.
const worker = self as unknown as ServiceWorkerGlobalScope;
worker.addEventListener('push',event=>{
 event.waitUntil(worker.registration.showNotification('Account update',{
  body:'Open the app to review new alerts.',icon:'/app-icon/192',tag:'account-update'
 }));
});
worker.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil(worker.clients.openWindow('/#alerts'));
});
