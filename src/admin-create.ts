import {pool,tx,audit} from './db.js';
import {passwordHash,requiredText} from './security.js';
const email=requiredText(process.env.BOOTSTRAP_EMAIL,254).toLowerCase(),name=requiredText(process.env.BOOTSTRAP_NAME,120);
const password=process.env.BOOTSTRAP_PASSWORD;
if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!password||password.length<16||password.length>128)throw Error('Provide valid bootstrap email, name and 16–128 character password via environment');
try{
 const ph=await passwordHash(password);
 const id=await tx(async db=>{
  const u=(await db.query("INSERT INTO users(email,name,password_hash,role,status) VALUES($1,$2,$3,'admin','verified') RETURNING id",[email,name,ph])).rows[0];
  await db.query("INSERT INTO staff_assignments(user_id,role_id) SELECT $1,id FROM staff_roles WHERE code='owner'",[u.id]);
  await audit(db,null,'admin.bootstrap',u.id);return u.id;
 });
 console.log('Administrator created; enroll MFA before using the back office:',id);
}finally{await pool.end()}
