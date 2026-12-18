import {one,tx,audit,alert} from './db.js';
export async function escalateDue(){
 let count=0;
 for(let i=0;i<50;i++){
  const done=await tx(async db=>{
   const t=await one(db,`SELECT t.id,t.assigned_to,t.response_due_at FROM threads t
   WHERE t.status='open' AND t.first_response_at IS NULL AND t.response_due_at<=now()
    AND NOT EXISTS(SELECT 1 FROM support_escalations e WHERE e.thread_id=t.id)
   ORDER BY t.response_due_at,t.id LIMIT 1 FOR UPDATE OF t SKIP LOCKED`);
   if(!t)return false;
   // Alert all active owners plus valid assignee; if no active assignee, route to support queue.
   const staff=(await db.query(`SELECT DISTINCT u.id,r.code FROM users u JOIN staff_assignments a ON a.user_id=u.id AND a.active
   JOIN staff_roles r ON r.id=a.role_id AND r.active JOIN staff_role_permissions p ON p.role_id=r.id AND p.permission='support.manage'
   WHERE u.role='admin' AND u.status='verified' AND u.mfa_secret IS NOT NULL AND NOT u.mfa_recovery_required`)).rows;
   const hasAssignee=staff.some(s=>s.id===t.assigned_to);
   const recipients=staff.filter(s=>s.code==='owner'||!hasAssignee||s.id===t.assigned_to);
   await db.query('INSERT INTO support_escalations(thread_id,due_at,recipient_count) VALUES($1,$2,$3)',[t.id,t.response_due_at,recipients.length]);
   for(const s of recipients)await alert(db,s.id,'Support deadline missed','An open support conversation is past its first-response target. Review the support queue.','support_escalation');
   await audit(db,null,'support.escalated',t.id,{recipient_count:recipients.length});return true;
  });
  if(!done)break;count++;
 }
 return count;
}
