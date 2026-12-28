const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = id => document.getElementById(id);
const say = t => $('msg').textContent = t;
const fmt = d => d ? new Date(d).toLocaleString([], {day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit'}) : '-';
let me, sessions = [];
let tapped = new URLSearchParams(location.search).has('tap');
const now = new Date();
$('month').value = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');

async function start() {
  const { data: { session } } = await sb.auth.getSession();
  $('login').hidden = !!session;
  $('app').hidden = !session;
  if (!session) return say(tapped ? 'Sign in to record your tap.' : '');
  const { data, error } = await sb.from('profiles').select().eq('id', session.user.id).single();
  if (error) return say(error.message);
  me = data;
  $('who').textContent = me.full_name + (me.is_admin ? ' (admin)' : '');
  if (tapped) {
    tapped = false;
    history.replaceState(null, '', location.pathname); // a reload must not punch again
    await punch();
  } else await refresh();
}

async function punch() {
  $('go').disabled = true;
  const { data, error } = await sb.rpc('punch');
  $('go').disabled = false;
  if (error) return say('Not recorded: ' + error.message);
  say('Checked ' + data.kind + ' at ' + fmt(data.at));
  await refresh();
}

async function fetchAll(makeQuery) {
  let all = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await makeQuery().range(i, i + 999);
    if (error) { say(error.message); return all; }
    all = all.concat(data);
    if (data.length < 1000) return all;
  }
}

async function refresh() {
  const { data: last } = await sb.from('punches').select().eq('user_id', me.id)
    .order('at', { ascending: false }).limit(1);
  const inside = last?.[0]?.kind === 'in' && Date.now() - new Date(last[0].at) < 16 * 36e5;
  $('go').textContent = inside ? 'Check out' : 'Check in';
  $('go').className = inside ? 'in' : '';

  const [y, m] = $('month').value.split('-').map(Number);
  const rows = await fetchAll(() => sb.from('punches').select('*, profiles(full_name)')
    .gte('at', new Date(y, m - 1, 1).toISOString())
    .lt('at', new Date(y, m, 1).toISOString()).order('at').order('id'));
  const open = {};
  sessions = [];
  for (const p of rows) {
    if (p.kind === 'in') {
      open[p.user_id] = { name: p.profiles.full_name, in: p.at };
      sessions.push(open[p.user_id]);
    } else if (open[p.user_id]) {
      const s = open[p.user_id];
      s.out = p.at;
      s.hours = ((new Date(s.out) - new Date(s.in)) / 36e5).toFixed(2);
      delete open[p.user_id];
    }
  }
  $('rows').replaceChildren(...sessions.slice().reverse().map(s => {
    const tr = document.createElement('tr');
    for (const v of [s.name, fmt(s.in), fmt(s.out), s.hours || '-'])
      tr.insertCell().textContent = v;
    return tr;
  }));
}

$('login').onsubmit = async e => {
  e.preventDefault();
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
  if (error) return say(error.message);
  say('');
  await start();
};
$('go').onclick = punch;
$('month').onchange = refresh;
$('bye').onclick = async () => { await sb.auth.signOut(); location.reload(); };
$('pw').onclick = async () => {
  const password = prompt('New password (at least 8 characters)');
  if (!password) return;
  if (password.length < 8) return say('Password is too short.');
  const { error } = await sb.auth.updateUser({ password });
  say(error ? error.message : 'Password changed.');
};
$('csv').onclick = () => {
  const q = v => '"' + String(v ?? '').replace(/^[=+\-@]/, "'$&").replaceAll('"', '""') + '"';
  const text = [['Name','Check in','Check out','Hours'], ...sessions.map(s => [s.name, fmt(s.in), fmt(s.out), s.hours])]
    .map(r => r.map(q).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = 'attendance-' + $('month').value + '.csv';
  a.click();
};
start();
