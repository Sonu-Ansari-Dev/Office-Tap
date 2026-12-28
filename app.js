const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = id => document.getElementById(id);
const say = t => $('msg').textContent = t;
const zone = 'Asia/Kolkata';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: zone });
const time = t => t ? new Date(t).toLocaleTimeString([], { timeZone: zone, hour: '2-digit', minute: '2-digit' }) : '-';
const date = d => new Date(d + 'T12:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
const mins = r => r.check_out ? Math.floor((new Date(r.check_out) - new Date(r.check_in)) / 60000) : 0;
const dur = m => m ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : '-';
let me, rows = [];
let tapped = new URLSearchParams(location.search).has('tap');
$('month').value = today().slice(0, 7);

async function start() {
  const { data: { session } } = await sb.auth.getSession();
  $('login').hidden = !!session;
  $('app').hidden = !session;
  if (!session) return say(tapped ? 'Sign in to record your tap.' : '');
  const { data, error } = await sb.from('profiles').select().eq('id', session.user.id).single();
  if (error) return say(error.message);
  me = data;
  $('who').textContent = me.full_name;
  if (tapped) {
    tapped = false;
    history.replaceState(null, '', location.pathname);
    await punch();
  } else await refresh();
}

// Area name only; coordinates are never stored.
async function findArea() {
  try {
    const { coords } = await new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no,
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }));
    const res = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=en'
      + '&lat=' + coords.latitude + '&lon=' + coords.longitude, { signal: AbortSignal.timeout(8000) });
    const a = (await res.json()).address;
    const parts = [a.neighbourhood || a.suburb || a.village || a.road,
      a.city || a.town || a.county, [a.state, a.postcode].filter(Boolean).join(' ')];
    return [...new Set(parts.filter(Boolean))].join(', ') || null;
  } catch { return null; }
}

async function punch() {
  $('go').disabled = true;
  const { data, error } = await sb.rpc('punch');
  $('go').disabled = false;
  if (error) return say('Not recorded: ' + error.message);
  say(data.check_out ? 'Check-out saved at ' + time(data.check_out) : 'You are checked in since ' + time(data.check_in));
  await refresh();
  const { error: e2 } = await sb.rpc('set_area', { area: await findArea() });
  if (!e2) await refresh();
}

async function refresh() {
  const { data: t, error: e1 } = await sb.from('attendance').select()
    .eq('user_id', me.id).eq('day', today()).maybeSingle();
  if (e1) return say(e1.message);
  $('status').textContent = !t ? 'Not checked in' : t.check_out ? 'Checked out' : 'Checked in';
  $('app').className = t && !t.check_out ? 'in' : '';
  $('go').textContent = !t ? 'Check in' : t.check_out ? 'Update check-out' : 'Check out';
  $('tin').textContent = time(t?.check_in);
  $('tout').textContent = time(t?.check_out);
  $('thrs').textContent = t ? dur(mins(t)) : '-';

  window.showStats?.();
  $('area').textContent = t?.out_area || t?.in_area || '';

  const [y, m] = $('month').value.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  rows = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await sb.from('attendance').select('*, profiles(full_name)')
      .gte('day', $('month').value + '-01').lte('day', $('month').value + '-' + last)
      .order('day', { ascending: false }).order('user_id').range(i, i + 999);
    if (error) return say(error.message);
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const mine = rows.filter(r => r.user_id === me.id);
  $('total').textContent = mine.length + ' days, ' + dur(mine.reduce((s, r) => s + mins(r), 0));
  $('rows').replaceChildren(...rows.map(r => {
    const li = document.createElement('li'), left = document.createElement('span'),
      sub = document.createElement('small'), hrs = document.createElement('b');
    left.textContent = date(r.day) + (me.is_admin ? ', ' + r.profiles.full_name : '');
    sub.textContent = time(r.check_in) + ' to ' + time(r.check_out);
    hrs.textContent = dur(mins(r));
    const where = document.createElement('small');
    where.textContent = [r.in_area && 'In: ' + r.in_area, r.out_area && 'Out: ' + r.out_area].filter(Boolean).join(' | ');
    left.append(sub, where);
    li.append(left, hrs);
    return li;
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
  const q = v => '"' + String(v).replace(/^[=+\-@]/, "'$&").replaceAll('"', '""') + '"';
  const text = [['Date', 'Name', 'In', 'Out', 'Minutes', 'In area', 'Out area'],
    ...rows.map(r => [r.day, r.profiles.full_name, time(r.check_in), time(r.check_out), mins(r) || '', r.in_area || '', r.out_area || ''])]
    .map(r => r.map(q).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = 'attendance-' + $('month').value + '.csv';
  a.click();
};
start();
