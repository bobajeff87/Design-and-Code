'use client';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { MARKUP, start } from '../lib/crm';

export default function Page() {
  const [session, setSession] = useState(null);
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return <main><h1>Fleet Lead CRM</h1>{session ? <Dashboard key={session.user.id} userId={session.user.id} /> : <Login />}</main>;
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

function Dashboard({ userId }) {
  const root = useRef(null);
  useEffect(() => {
    const stop = new AbortController();
    root.current.innerHTML = MARKUP;
    start(supabase, userId, stop.signal);
    return () => stop.abort();
  }, [userId]);
  return <>
    <button onClick={() => supabase.auth.signOut()}>Log out</button>
    <div ref={root} />
  </>;
}
