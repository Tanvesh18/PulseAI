import dotenv from 'dotenv'
import mysql from 'mysql2/promise'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Enrich only untouched Northstar demo drafts; never connect to another database.
const env = dotenv.parse(readFileSync(resolve(import.meta.dirname, '../.env.demo')))
if (env.DB_NAME !== 'pulseai_demo' || !['localhost', '127.0.0.1', '::1'].includes(env.DB_HOST || '127.0.0.1')) throw new Error('This fixture requires the local pulseai_demo database.')
const db = await mysql.createConnection({ host: env.DB_HOST || '127.0.0.1', port: Number(env.DB_PORT || 3306), user: env.DB_USER || 'root', password: env.DB_PASSWORD || '', database: 'pulseai_demo' })
try {
  await db.beginTransaction()
  const [[identity]] = await db.query('SELECT DATABASE() AS name')
  if (identity.name !== 'pulseai_demo') throw new Error('Unexpected database.')
  const [rows] = await db.query(`SELECT t.id, t.status, t.total_hours, t.version, e.employee_code, e.user_id, e.manager_user_id,
    (SELECT COUNT(*) FROM timesheet_entries x WHERE x.timesheet_id=t.id) AS entries,
    (SELECT COUNT(*) FROM timesheet_audit_events a WHERE a.timesheet_id=t.id) AS audits
    FROM timesheets t JOIN employees e ON e.id=t.employee_id
    WHERE t.period_label='December 2026' AND e.employee_code REGEXP '^NS[0-9]{3}$' AND e.active=TRUE ORDER BY e.employee_code FOR UPDATE`)
  const [[activity]] = await db.query("SELECT id FROM activities WHERE name='Team operations' AND category='internal' AND active=TRUE")
  if (!activity || rows.length !== 49) throw new Error('Expected the Northstar demo roster and activity.')
  const days=['2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-07','2026-12-08','2026-12-09','2026-12-10']
  let updated=0
  for (const row of rows) {
    if (row.status !== 'draft' || Number(row.total_hours) !== 0 || Number(row.version) !== 1 || Number(row.entries) || Number(row.audits)) continue
    const index=Number(row.employee_code.slice(2))-1, member=index%7
    const status=member<3?'approved':member<5?'submitted':'draft'
    const count=status==='draft'?5:status==='submitted'?7:8
    const values=days.slice(0,count).map((day,i)=>[row.id,day,activity.id, i%4===0?7:8, ['Coordinated team priorities and documented progress.','Reviewed operational work and resolved follow-up actions.','Prepared delivery updates and collaborated with the team.','Completed assigned work and recorded handoff notes.'][(index+i)%4]])
    await db.query('INSERT INTO timesheet_entries (timesheet_id,entry_date,activity_id,hours,work_description) VALUES ?', [values])
    const total=values.reduce((sum,entry)=>sum+entry[3],0)
    await db.query(`UPDATE timesheets SET total_hours=?, status=?, submitted_at=?, approved_at=?, reviewer_user_id=?, version=2 WHERE id=?`,[total,status,status==='draft'?null:'2026-12-10 16:00:00',status==='approved'?'2026-12-10 17:00:00':null,status==='approved'?row.manager_user_id:null,row.id])
    if(status!=='draft') await db.query('INSERT INTO timesheet_audit_events (timesheet_id,actor_user_id,event_type,detail,created_at) VALUES (?,?,?,?,?)',[row.id,row.user_id,'submitted','Submitted December demonstration work.','2026-12-10 16:00:00'])
    if(status==='approved') await db.query('INSERT INTO timesheet_audit_events (timesheet_id,actor_user_id,event_type,detail,created_at) VALUES (?,?,?,?,?)',[row.id,row.manager_user_id,'approved','Approved December demonstration work.','2026-12-10 17:00:00'])
    updated++
  }
  await db.commit()
  console.log(`Updated ${updated} untouched December demo drafts.`)
} catch (error) { await db.rollback(); throw error } finally { await db.end() }
