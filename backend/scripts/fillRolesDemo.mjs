import dotenv from 'dotenv'
import mysql from 'mysql2/promise'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const env=dotenv.parse(readFileSync(resolve(import.meta.dirname,'../.env.demo')))
if(env.DB_NAME!=='pulseai_demo'||!['localhost','127.0.0.1','::1'].includes(env.DB_HOST||'127.0.0.1')) throw new Error('Requires local pulseai_demo.')
const db=await mysql.createConnection({host:env.DB_HOST||'127.0.0.1',port:Number(env.DB_PORT||3306),user:env.DB_USER||'root',password:env.DB_PASSWORD||'',database:'pulseai_demo',dateStrings:true})
const one=async(sql,args=[])=>{const [[row]]=await db.query(sql,args);return row}
const put=async(sql,args=[])=>{const [r]=await db.query(sql,args);return r.insertId}
try {
  await db.beginTransaction()
  if((await one('SELECT DATABASE() AS name')).name!=='pulseai_demo') throw new Error('Unexpected database.')
  const marker='northstar-presentation-december-v1'
  if(await one('SELECT seed_key FROM enterprise_demo_seed WHERE seed_key=?',[marker])) { await db.rollback(); console.log('Presentation fixtures already applied.'); process.exitCode=0 }
  else {
    const finance=await one("SELECT id FROM users WHERE email='kabir.shah@northstar.example' AND role='finance'")
    const internal=await one("SELECT id FROM activities WHERE name='Team operations' AND category='internal'")
    if(!finance||!internal) throw new Error('Northstar demo prerequisites missing.')
    const [sheets]=await db.query(`SELECT t.id,t.total_hours,t.version,t.status,e.employee_code,e.name,e.user_id,e.manager_user_id,d.code AS department
      FROM timesheets t JOIN employees e ON e.id=t.employee_id JOIN departments d ON d.id=e.department_id
      WHERE t.period_label='December 2026' AND e.employee_code IN ('NS001','NS003','NS004','NS005','NS006','NS007','NS009','NS010','NS011','NS012','NS013','NS014') FOR UPDATE`)
    let enriched=0; const invoiceCandidates=[]
    for(const sheet of sheets) {
      const [entries]=await db.query('SELECT entry_date,hours,project_id,work_description FROM timesheet_entries WHERE timesheet_id=?',[sheet.id])
      if(sheet.status!=='approved'||Number(sheet.total_hours)!==3||Number(sheet.version)!==2||entries.length!==1||entries[0].entry_date!=='2026-12-01'||Number(entries[0].hours)!==3||entries[0].project_id!==null||entries[0].work_description!=='Completed team operations and documented the handoff.') continue
      const projectCode=sheet.department==='ENG'?'ASTER-PORTAL':'HARBOR-QA'
      const p=await one(`SELECT p.id,p.code,p.name,p.client_id,c.currency,a.id AS activity_id,a.name AS activity_name,r.id AS rate_id,r.amount AS rate
        FROM projects p JOIN clients c ON c.id=p.client_id AND c.active=TRUE JOIN employee_project_assignments ep ON ep.project_id=p.id AND ep.employee_id=? AND ep.active=TRUE
        JOIN project_activity_assignments pa ON pa.project_id=p.id AND pa.active=TRUE AND pa.billable=TRUE JOIN activities a ON a.id=pa.activity_id
        JOIN project_billing_rates r ON r.project_id=p.id AND r.active=TRUE AND r.effective_from<='2026-12-01' AND (r.effective_to IS NULL OR r.effective_to>='2026-12-10') WHERE p.code=? LIMIT 1`,[sheet.id ? (await one('SELECT employee_id FROM timesheets WHERE id=?',[sheet.id])).employee_id : 0,projectCode])
      if(!p) continue
      const dates=['2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-07','2026-12-08','2026-12-09','2026-12-10']
      let added=0
      for(const date of dates) {
        const hours=date==='2026-12-01'?5:6
        const entryId=await put('INSERT INTO timesheet_entries (timesheet_id,entry_date,project_id,activity_id,hours,work_description) VALUES (?,?,?,?,?,?)',[sheet.id,date,p.id,p.activity_id,hours,`Delivered project work and documented progress for ${p.name}.`])
        if(date==='2026-12-01') invoiceCandidates.push({entryId,sheet,p,date,hours})
        added+=hours
        if(date!=='2026-12-01') { await put('INSERT INTO timesheet_entries (timesheet_id,entry_date,activity_id,hours,work_description) VALUES (?,?,?,?,?)',[sheet.id,date,internal.id,2,'Team planning, coordination, and delivery handoff.']); added+=2 }
      }
      await db.query('UPDATE timesheets SET total_hours=total_hours+?,version=version+1 WHERE id=?',[added,sheet.id]); enriched++
    }
    for(const [i,status] of ['draft','ready','finalized'].entries()) {
      const item=invoiceCandidates[i]; if(!item) continue
      const {entryId,sheet,p,date,hours}=item, amount=Number(p.rate)*hours
      const invoiceId=await put('INSERT INTO invoices (invoice_number,client_id,period_label,currency,status,subtotal,created_by_user_id,finalized_by_user_id,ready_at,finalized_at) VALUES (?,?,?,?,?,?,?,?,?,?)',[
        `NS-PRESENTATION-202612-${i+1}`,p.client_id,'December 2026',p.currency,status,amount,finance.id,status==='finalized'?finance.id:null,status==='draft'?null:'2026-12-10 18:00:00',status==='finalized'?'2026-12-10 19:00:00':null])
      await put('INSERT INTO invoice_lines (invoice_id,timesheet_entry_id,billing_rate_id,project_id,entry_date,employee_name_snapshot,employee_code_snapshot,project_code_snapshot,project_name_snapshot,activity_name_snapshot,hours_snapshot,rate_snapshot,currency_snapshot,amount_snapshot) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[
        invoiceId,entryId,p.rate_id,p.id,date,sheet.name,sheet.employee_code,p.code,p.name,p.activity_name,hours,p.rate,p.currency,amount])
      await put('INSERT INTO finance_audit_events (actor_user_id,action,entity_type,entity_id,after_state) VALUES (?,?,?,?,?)',[finance.id,`invoice_${status==='draft'?'draft_created':status==='ready'?'marked_ready':'finalized'}`,'invoice',invoiceId,JSON.stringify({status,subtotal:amount,currency:p.currency,lineCount:1})])
    }
    for(const [code,start,end,type] of [['NS020','2026-12-14','2026-12-15','Annual leave'],['NS032','2026-12-18','2026-12-18','Personal leave'],['NS043','2026-12-21','2026-12-22','Annual leave']]) {
      const employee=await one('SELECT id FROM employees WHERE employee_code=? AND active=TRUE',[code]); const ref=`NS-PRESENTATION-${code}`
      if(employee&&!await one('SELECT id FROM employee_leave_records WHERE source_reference=?',[ref])) await put("INSERT INTO employee_leave_records (employee_id,starts_on,ends_on,leave_type,status,source_reference) VALUES (?,?,?,?,'approved',?)",[employee.id,start,end,type,ref])
    }
    for(const [date,name] of [['2026-12-25','Christmas Day'],['2027-01-01',"New Year's Day"]]) if(!await one('SELECT id FROM public_holidays WHERE holiday_date=? AND region=?',[date,'India'])) await put("INSERT INTO public_holidays (holiday_date,name,region,active) VALUES (?,?,'India',TRUE)",[date,name])
    for(const [recipient,title,message] of [
      ['kabir.shah@northstar.example','December billing pipeline','Approved client work and sample invoices are available for review.'],
      ['aisha.kapoor@northstar.example','Upcoming leave and holidays','December leave and the upcoming holiday calendar are ready to review.'],
      ['meera.iyer@northstar.example','December team review','Your team has December records ready for review.'],
      ['aarav.mehta@northstar.example','December work approved','Your December work has been reviewed by your manager.']
    ]) await put("INSERT INTO notifications (title,message,notification_type,recipient_email) VALUES (?,?,'info',?)",[title,message,recipient])
    await put('INSERT INTO enterprise_demo_seed (seed_key) VALUES (?)',[marker])
    await db.commit(); console.log(`Prepared ${enriched} employee project timesheets, ${Math.min(invoiceCandidates.length,3)} invoices, HR calendar examples, and role notifications.`)
  }
} catch(error) { await db.rollback(); throw error } finally { await db.end() }
