// No fetch handler or application cache. Authenticated content stays network-only.
self.addEventListener('push',event=>{
 event.waitUntil(self.registration.showNotification('Account update',{
  body:'Open the app to review new alerts.',icon:'/app-icon/192',tag:'account-update'
 }));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil(self.clients.openWindow('/#alerts'));
});
