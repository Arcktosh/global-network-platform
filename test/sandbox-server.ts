// Isolated child process used only by the integration fixture.
import {createApp} from '../src/server.js';

const server=createApp().listen(0,'127.0.0.1',()=>{
 const address=server.address();
 if(!address||typeof address==='string')throw Error('Expected a TCP test listener');
 console.log('SANDBOX_PORT='+address.port);
});
