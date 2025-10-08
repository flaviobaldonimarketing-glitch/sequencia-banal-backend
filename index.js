import express from 'express';
import bodyParser from 'body-parser';
import cors from 'cors';
import dotenv from 'dotenv';
import bcrypt from 'bcrypt';
import nodemailer from 'nodemailer';
import { createClient } from '@libsql/client';

dotenv.config();

const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'troca_este_token_pelo_teu';
const DB_URL = process.env.TURSO_DATABASE_URL;
const DB_TOKEN = process.env.TURSO_AUTH_TOKEN;

if(!DB_URL || !DB_TOKEN){
  console.error('Falta TURSO_DATABASE_URL / TURSO_AUTH_TOKEN nas variáveis de ambiente.');
  process.exit(1);
}

const db = createClient({ url: DB_URL, authToken: DB_TOKEN });

async function migrate(){
  await db.execute(`PRAGMA journal_mode = WAL;`);
  await db.execute(`
  CREATE TABLE IF NOT EXISTS collaborators (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    code TEXT UNIQUE,
    password TEXT
  )`);
  await db.execute(`
  CREATE TABLE IF NOT EXISTS registers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    collaborator_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    start_time TEXT,
    end_time TEXT,
    break_duration INTEGER DEFAULT 0,
    deploys INTEGER DEFAULT 0,
    collects INTEGER DEFAULT 0,
    km_start REAL DEFAULT 0,
    km_end REAL DEFAULT 0,
    observations TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  )`);
}
await migrate();

const app = express();
app.use(cors());
app.use(bodyParser.json());

app.get('/', (req,res)=> res.json({ok:true, db:'Turso (libsql)', app:'Sequência Banal API'}));

function todayLisbonISO(){
  const now = new Date();
  const tz = 'Europe/Lisbon';
  const y = new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric'}).format(now);
  const m = new Intl.DateTimeFormat('en-CA',{timeZone:tz,month:'2-digit'}).format(now);
  const d = new Intl.DateTimeFormat('en-CA',{timeZone:tz,day:'2-digit'}).format(now);
  return `${y}-${m}-${d}`;
}
function makeTransporter(){
  const host = process.env.SMTP_HOST;
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if(!host || !user || !pass) throw new Error('SMTP não configurado');
  return nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } });
}

// === Collaborators
app.post('/collaborators', async (req,res)=>{
  try{
    const token = req.header('x-admin-token') || '';
    if(token !== ADMIN_TOKEN) return res.status(401).json({error:'unauthorized'});
    const { name, code, password } = req.body;
    if(!name || !code || !password) return res.status(400).json({error:'name, code, password required'});
    const hash = await bcrypt.hash(password, 10);
    await db.execute({ sql: 'INSERT INTO collaborators (name, code, password) VALUES (?,?,?)', args: [name, code, hash] });
    const row = await db.execute({ sql: 'SELECT id FROM collaborators WHERE code = ?', args: [code] });
    const id = row.rows?.[0]?.id;
    res.json({id, name, code});
  }catch(e){ res.status(500).json({error:e.message}); }
});
app.get('/collaborators', async (req,res)=>{
  const token = req.header('x-admin-token') || '';
  if(token !== ADMIN_TOKEN) return res.status(401).json({error:'unauthorized'});
  try{
    const r = await db.execute('SELECT id, name, code FROM collaborators ORDER BY name ASC');
    res.json(r.rows);
  }catch(e){ res.status(500).json({error:e.message}); }
});

// === Login
app.post('/login', async (req,res)=>{
  const { code, password } = req.body;
  if(!code || !password) return res.status(400).json({error:'code, password required'});
  try{
    const r = await db.execute({ sql: 'SELECT * FROM collaborators WHERE code = ?', args: [code] });
    const row = r.rows?.[0];
    if(!row) return res.status(404).json({error:'colaborador nao encontrado'});
    const ok = await bcrypt.compare(password, row.password || '');
    if(!ok) return res.status(401).json({error:'invalid credentials'});
    res.json({ok:true, name: row.name, code: row.code});
  }catch(e){ res.status(500).json({error:e.message}); }
});

// === Registos
app.post('/registos', async (req,res)=>{
  const { collaborator_code, date, start_time, end_time, break_duration, deploys, collects, km_start, km_end, observations } = req.body;
  if(!collaborator_code || !date) return res.status(400).json({error:'collaborator_code and date required'});
  try{
    const c = await db.execute({ sql:'SELECT id FROM collaborators WHERE code = ?', args:[collaborator_code] });
    const collab = c.rows?.[0];
    if(!collab) return res.status(404).json({error:'colaborador nao encontrado'});
    await db.execute({
      sql:`INSERT INTO registers (collaborator_id, date, start_time, end_time, break_duration, deploys, collects, km_start, km_end, observations)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
      args:[collab.id, date, start_time, end_time, break_duration||0, deploys||0, collects||0, km_start||0, km_end||0, observations||null]
    });
    const r = await db.execute({ sql:'SELECT * FROM registers WHERE rowid = last_insert_rowid()', args:[] });
    res.json(r.rows?.[0] || {ok:true});
  }catch(e){ res.status(500).json({error:e.message}); }
});
app.get('/registos', async (req,res)=>{
  const token = req.header('x-admin-token') || '';
  if(token !== ADMIN_TOKEN) return res.status(401).json({error:'unauthorized'});
  const { month, collaborator_code } = req.query;
  try{
    let sql = `SELECT r.*, c.name as collaborator_name, c.code as collaborator_code
               FROM registers r
               JOIN collaborators c ON c.id = r.collaborator_id`;
    const args = [];
    const clauses = [];
    if(month){ clauses.push("substr(r.date,1,7) = ?"); args.push(month); }
    if(collaborator_code){ clauses.push("c.code = ?"); args.push(collaborator_code); }
    if(clauses.length) sql += ' WHERE ' + clauses.join(' AND ');
    sql += ' ORDER BY r.date DESC, r.created_at DESC';
    const r = await db.execute({ sql, args });
    res.json(r.rows);
  }catch(e){ res.status(500).json({error:e.message}); }
});

// === Email diário
function formatEmail(rows, dateStr){
  const title = `Registos do dia ${dateStr}`;
  const table = rows.map(r => `
    <tr>
      <td>${r.id}</td>
      <td>${r.date}</td>
      <td>${r.collaborator_name || r.collaborator_code}</td>
      <td>${r.start_time || ''}</td>
      <td>${r.end_time || ''}</td>
      <td>${r.deploys || 0}</td>
      <td>${r.collects || 0}</td>
      <td>${r.km_start || ''}</td>
      <td>${r.km_end || ''}</td>
      <td>${(r.observations || '').toString().slice(0,100)}</td>
    </tr>`).join('');
  const html = `
    <h2>${title}</h2>
    <p>Total: <strong>${rows.length}</strong></p>
    <table border="1" cellspacing="0" cellpadding="6" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:13px">
      <thead><tr>
        <th>ID</th><th>Data</th><th>Colaborador</th><th>Início</th><th>Fim</th>
        <th>Deploys</th><th>Collects</th><th>KM Ini</th><th>KM Fim</th><th>Obs</th>
      </tr></thead>
      <tbody>${table || '<tr><td colspan="10">Sem registos</td></tr>'}</tbody>
    </table>`;
  const csvHeader = 'id,date,collaborator,start_time,end_time,deploys,collects,km_start,km_end,observations';
  const csvRows = rows.map(r => [
    r.id, r.date, (r.collaborator_name||r.collaborator_code||''),
    r.start_time||'', r.end_time||'', r.deploys||0, r.collects||0,
    r.km_start||'', r.km_end||'', (r.observations||'').toString().replace(/"/g,'""')
  ].map(v => `"${v}"`).join(',')).join('\n');
  const csv = [csvHeader, csvRows].join('\n');
  return { html, csv, subject: title };
}

app.post('/tasks/daily-email', async (req, res) => {
  try{
    const token = req.header('x-admin-token') || '';
    if(token !== ADMIN_TOKEN) return res.status(401).json({error:'unauthorized'});

    const date = (req.query.date || todayLisbonISO()).slice(0,10);
    const r = await db.execute({
      sql: `SELECT r.*, c.name as collaborator_name, c.code as collaborator_code
            FROM registers r
            JOIN collaborators c ON c.id = r.collaborator_id
            WHERE r.date = ?
            ORDER BY r.created_at DESC`,
      args: [date]
    });
    const rows = r.rows;
    const { html, csv, subject } = formatEmail(rows, date);
    const from = process.env.EMAIL_FROM || 'no-reply@example.com';
    const to = process.env.EMAIL_TO || '';
    if(!to) return res.status(400).json({error:'EMAIL_TO não configurado'});

    const transporter = makeTransporter();
    await transporter.sendMail({
      from, to, subject, html,
      attachments: [{ filename: `registos-${date}.csv`, content: csv, contentType: 'text/csv' }]
    });

    res.json({ sent: true, date, count: rows.length });
  }catch(e){
    res.status(500).json({error: e.message});
  }
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, ()=> console.log('Backend (Turso) running on', PORT));
