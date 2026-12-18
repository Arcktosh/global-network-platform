import {pool} from './db.js';
import {publishDue} from './news-publisher.js';
try{console.log('Published scheduled newsletters:',await publishDue());}finally{await pool.end();}
