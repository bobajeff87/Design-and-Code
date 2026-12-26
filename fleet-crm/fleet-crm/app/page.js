'use client';
import { useEffect, useState } from 'react';
import Papa from 'papaparse';
import { supabase } from '../lib/supabase';

const STAGES = ['New', 'Contacted', 'Meeting', 'Proposal', 'Won', 'Lost'];

export default function Page() {
  const [session, setSession] = useState(null);
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return <main><h1>Fleet Lead CRM</h1>{session ? <Dashboard /> : <Login />}</main>;
}

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  async function go(signup) {
    const creds = { email, password };
    const { data, error } = signup ? await supabase.auth.signUp(creds) : await supabase.auth.signInWithPassword(creds);
    setMsg(error ? error.message : signup && !data.session ? 'Check your email to confirm, then log in.' : '');
  }
  return <>
    <div className="row">
      <input type="email" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
      <input type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} />
      <button onClick={() => go(false)}>Log in</button>
      <button onClick={() => go(true)}>Create account</button>
    </div>
    <p>{msg}</p>
  </>;
}

function Dashboard() {
  const [rows, setRows] = useState([]);
  const [msg, setMsg] = useState('');
  const [state, setState] = useState('GA');
  const [min, setMin] = useState(10);
  const [max, setMax] = useState(100);

  async function load() {
    const { data, error } = await supabase.from('companies').select('*').order('follow_up', { nullsFirst: false }).order('name');
    if (error) setMsg(error.message); else setRows(data);
  }
  useEffect(() => { load(); }, []);

  async function insert(list) {
    const added = [];
    for (let i = 0; i < list.length; i += 500) {
      const { data, error } = await supabase.from('companies')
        .upsert(list.slice(i, i + 500), { onConflict: 'workspace_id,dot_number', ignoreDuplicates: true }).select();
      if (error) throw error;
      added.push(...data);
    }
    return added;
  }

  function importCsv(file) {
    setMsg('Reading file…');
    const found = [];
    Papa.parse(file, {
      header: true, skipEmptyLines: true, transformHeader: h => h.trim().toLowerCase(),
      chunk: (res, parser) => {
        for (const x of res.data) {
          const trucks = +(x.power_units || x.nbr_power_unit) || 0;
          const st = (x.phy_state || '').trim().toUpperCase();
          const name = x.dba_name || x.legal_name;
          if (!x.dot_number || !name || (x.status_code || '').trim().toUpperCase() === 'I') continue;
          if ((state && st !== state.toUpperCase()) || trucks < min || trucks > (max || Infinity)) continue;
          found.push({ dot_number: x.dot_number.trim(), name, city: x.phy_city, state: st, trucks,
            phone: x.phone || x.telephone, email: x.email_address, source: 'FMCSA CSV' });
          if (found.length >= 500) { parser.abort(); break; }
        }
      },
      complete: async () => {
        try { const a = await insert(found); setMsg(`Added ${a.length} new companies (500 per import at most).`); load(); }
        catch (e) { setMsg(e.message); }
      }
    });
  }

  async function importBackup(file) {
    try {
      const old = Object.values(JSON.parse(await file.text())).filter(l => l.name && !String(l.id).startsWith('sample'));
      const added = await insert(old.map(l => ({ dot_number: String(l.id), name: l.name, city: l.city, state: l.state,
        trucks: l.trucks || 0, phone: l.phone, email: l.email, website: l.web, notes: l.notes, source: l.source,
        stage: l.stage, follow_up: l.due || null, do_not_contact: !!l.dnc })));
      const contacts = [], activities = [];
      for (const c of added) {
        const l = old.find(o => String(o.id) === c.dot_number);
        for (const p of l.people || []) contacts.push({ company_id: c.id, name: p.n, role: p.r, phone: p.p, email: p.e, favorite: !!p.fav, confirmed: !!p.ok });
        for (const a of l.log || []) activities.push({ company_id: c.id, happened_on: a.d, type: a.type, body: a.text });
      }
      for (const [table, list] of [['contacts', contacts], ['activities', activities]]) {
        if (!list.length) continue;
        const { error } = await supabase.from(table).insert(list);
        if (error) throw error;
      }
      setMsg(`Moved ${added.length} companies, ${contacts.length} contacts and ${activities.length} activities.`);
      load();
    } catch (e) { setMsg(`Import failed: ${e.message}`); }
  }

  async function update(id, change) {
    const { error } = await supabase.from('companies').update(change).eq('id', id);
    if (error) setMsg(error.message); else load();
  }

  return <>
    <div className="row">
      <input size="4" maxLength="2" value={state} onChange={e => setState(e.target.value)} aria-label="State" />
      <label>Trucks <input type="number" style={{ width: 80 }} value={min} onChange={e => setMin(+e.target.value)} /></label>
      <label>to <input type="number" style={{ width: 80 }} value={max} onChange={e => setMax(+e.target.value)} /></label>
    </div>
    <div className="row"><label>Import FMCSA CSV <input type="file" accept=".csv" onChange={e => e.target.files[0] && importCsv(e.target.files[0])} /></label></div>
    <div className="row"><label>Import prototype backup <input type="file" accept=".json,.txt" onChange={e => e.target.files[0] && importBackup(e.target.files[0])} /></label></div>
    <div className="row"><span>{rows.length} companies</span><button onClick={() => supabase.auth.signOut()}>Log out</button></div>
    <p>{msg}</p>
    {rows.map(c => <div className="lead" key={c.id}>
      <b>{c.name}</b>
      <div>{c.city}, {c.state} · {c.trucks} trucks · {c.phone} {c.email}</div>
      <div className="row">
        <select value={c.stage} onChange={e => update(c.id, { stage: e.target.value })}>{STAGES.map(s => <option key={s}>{s}</option>)}</select>
        <label>Follow up <input type="date" value={c.follow_up || ''} onChange={e => update(c.id, { follow_up: e.target.value || null })} /></label>
        {c.do_not_contact && <span>Do not contact</span>}
      </div>
    </div>)}
  </>;
}
