const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = id => document.getElementById(id);
const say = t => $('msg').textContent = t;
// Office rule: change these if the policy changes
const zone = 'Asia/Kolkata', IN_BY = '11:30', OUT_AFTER = '15:30', NEEDED = 4;
const LABEL = { leave: 'Leave', holiday: 'Holiday', wfh: 'WFH', time: 'Times corrected' };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: zone });
const time = t => t ? new Date(t).toLocaleTimeString([], { timeZone: zone, hour: '2-digit', minute: '2-digit' }) : '-';
const date = d => new Date(d + 'T12:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
const at = (day, t) => new Date(day + 'T' + t.slice(0, 5) + ':00+05:30').getTime();
const dur = (a, b) => { if (!a || !b) return '-'; const m = Math.floor((b - a) / 6e4); return Math.floor(m / 60) + 'h ' + m % 60 + 'm'; };
let me, people = [], view = 'week', offset = 0, seq = 0, shown = [], range = [];
let tapped = new URLSearchParams(location.search).has('tap');
const selected = () => people.find(p => p.id === $('person').value) || me;

async function start() {
  const { data: { session } } = await sb.auth.getSession();
  $('login').hidden = !!session;
  $('app').hidden = $('burger').hidden = !session;
  if (!session) return say(tapped ? 'Sign in to record your tap.' : '');
  const { data, error } = await sb.from('profiles').select().order('full_name');
  if (error) return say(error.message);
  people = data;
  me = data.find(p => p.id === session.user.id);
  if (!me) return say('No profile found. Ask your admin.');
  $('person').replaceChildren(...data.map(p => new Option(p.full_name, p.id, false, p.id === me.id)));
  $('pickbox').hidden = $('teamcsv').hidden = !me.is_admin;
  $('who').textContent = me.full_name;
  $('pname').value = me.full_name;
  $('ptitle').value = me.job_title || '';
  $('pphone').value = me.phone || '';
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
    const parts = [a.neighbourhood || a.suburb || a.village || a.road, a.city || a.town || a.county,
      [a.state, a.postcode].filter(Boolean).join(' ')];
    return [...new Set(parts.filter(Boolean))].join(', ') || null;
  } catch { return null; }
}

async function punch() {
  $('go').disabled = true;
  const { error } = await sb.rpc('punch');
  $('go').disabled = false;
  if (error) return say('Not recorded: ' + error.message);
  say('Tap recorded.');
  await refresh();
  const { error: e } = await sb.rpc('set_area', { area: await findArea() });
  if (!e) await refresh();
}

// Mon-Sun weeks; a week belongs to the month holding its Thursday
function weeks() {
  const a = new Date(today() + 'T00:00Z');
  if (view === 'month') a.setUTCMonth(a.getUTCMonth() + offset, 1);
  const month = a.getUTCMonth();
  a.setUTCDate(a.getUTCDate() - (a.getUTCDay() + 6) % 7 + (view === 'week' ? offset * 7 : 0));
  const thu = () => new Date(+a + 3 * 864e5).getUTCMonth();
  if (view === 'month' && thu() !== month) a.setUTCDate(a.getUTCDate() + 7);
  const list = [];
  do {
    list.push([0, 1, 2, 3, 4, 5, 6].map(i => new Date(+a + i * 864e5).toISOString().slice(0, 10)));
    a.setUTCDate(a.getUTCDate() + 7);
  } while (view === 'month' && thu() === month);
  return list;
}

function check(day, r, c) {
  if (c && c.kind !== 'time') return { excused: true, text: LABEL[c.kind][0], pct: 0, hours: 0 };
  const from = c ? at(day, c.in_time) : r ? Date.parse(r.check_in) : 0;
  const to = c ? at(day, c.out_time) : r?.check_out ? Date.parse(r.check_out) : 0;
  const end = to || (day === today() && from ? Date.now() : 0);
  const h = Math.max(0, Math.min(end, at(day, '16:00')) - Math.max(from, at(day, '11:00'))) / 36e5;
  const met = !!from && from <= at(day, IN_BY) + 59999 && to >= at(day, OUT_AFTER);
  const over = day < today() || (day === today() && Date.now() >= at(day, '16:30'));
  return { met, over, hours: from && end ? (end - from) / 36e5 : 0, pct: met ? 100 : Math.min(100, h * 20),
    text: met ? '✓' : h ? h.toFixed(1) : over ? '✗' : '' };
}

async function fetchAll(table, from, to, id) {
  const all = [];
  for (let i = 0; ; i += 1000) {
    let q = sb.from(table).select().gte('day', from).lte('day', to).order('day').order('user_id').range(i, i + 999);
    if (id) q = q.eq('user_id', id);
    const { data, error } = await q;
    if (error) { say(error.message); throw error; }
    all.push(...data);
    if (data.length < 1000) return all;
  }
}

const record = (day, r, c) => [day, time(r?.check_in), time(r?.check_out),
  dur(Date.parse(r?.check_in), Date.parse(r?.check_out)), r?.in_area || '-', r?.out_area || '-',
  c ? LABEL[c.kind] + (c.in_time ? ' ' + c.in_time.slice(0, 5) + '-' + c.out_time.slice(0, 5) : '') + (c.note ? ': ' + c.note : '') : '-'];

async function refresh() {
  const mine = ++seq, p = selected(), list = weeks(), now = today();
  range = [list[0][0], list.at(-1)[6]];
  const [a, c, t] = await Promise.all([fetchAll('attendance', ...range, p.id),
    fetchAll('corrections', ...range, p.id), fetchAll('attendance', now, now, p.id)]);
  if (mine !== seq) return; // a newer request replaced this one
  const own = p.id === me.id, td = t[0];
  $('status').textContent = !td ? 'Not checked in' : td.check_out ? 'Checked out' : 'Checked in';
  $('today').textContent = td ? 'In ' + time(td.check_in) + ' · Out ' + time(td.check_out) + ' · ' + (td.out_area || td.in_area || '') : '';
  $('go').textContent = !td ? 'Check in' : td.check_out ? 'Update check-out' : 'Check out';
  $('go').hidden = $('fixcard').hidden = !own;
  $('info').textContent = [p.full_name, p.job_title, p.email, p.phone].filter(Boolean).join(' · ');
  $('info').hidden = own;
  $('week').classList.toggle('on', view === 'week');
  $('month').classList.toggle('on', view === 'month');

  const find = (rows, day) => rows.find(x => x.day === day);
  let got = 0, goal = 0, failed = 0, hours = 0;
  $('rings').replaceChildren(...list.flatMap(week => {
    let met = 0, excused = 0, open = 0;
    const cells = week.map((day, i) => {
      const s = check(day, find(a, day), find(c, day));
      hours += s.hours;
      if (i > 4) return null;
      if (s.excused) excused++; else if (s.met) met++; else if (!s.over) open++;
      const el = document.createElement('div'), ring = document.createElement('div'), label = document.createElement('small');
      el.className = s.over && !s.met ? 'missed' : '';
      ring.className = 'ring';
      ring.style.setProperty('--p', s.pct + '%');
      ring.textContent = s.text;
      label.textContent = date(day);
      el.append(ring, label);
      if (own) el.onclick = () => { $('fday').value = day; $('fix').open = true; };
      return el;
    }).filter(Boolean);
    const need = Math.max(0, NEEDED - excused);
    got += Math.min(met, need); goal += need;
    if (met + open < need) failed++;
    return cells;
  }));
  $('score').textContent = got + ' / ' + goal;
  $('hrs').textContent = hours.toFixed(1);
  $('verdict').textContent = failed ? 'Not compliant' : got >= goal ? 'Compliant' : 'On track';
  $('verdict').className = failed ? 'bad' : 'good';
  $('range').textContent = 'Records: ' + date(range[0]) + ' to ' + date(range[1]);
  shown = list.flat().filter(d => find(a, d) || find(c, d))
    .map(d => [p.full_name, ...record(d, find(a, d), find(c, d))]);
  $('rows').replaceChildren(...shown.map(row => {
    const tr = document.createElement('tr');
    row.slice(1).forEach((v, i) => tr.insertCell().textContent = i ? v : date(v));
    return tr;
  }));
}

function download(rows, name) {
  const q = v => '"' + String(v).replace(/^[=+\-@]./, "'$&").replaceAll('"', '""') + '"';
  const head = ['Name', 'Date', 'In', 'Out', 'Duration', 'In area', 'Out area', 'Correction'];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\ufeff' + [head, ...rows].map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' }));
  link.download = name + '-' + range[0] + '.csv';
  link.click();
}
$('csv').onclick = () => download(shown, 'attendance');
$('teamcsv').onclick = async () => {
  const [a, c] = await Promise.all([fetchAll('attendance', ...range), fetchAll('corrections', ...range)]);
  const key = x => x.user_id + '|' + x.day;
  download([...new Set([...a, ...c].map(key))].sort().map(k => {
    const [id, day] = k.split('|');
    return [people.find(p => p.id === id)?.full_name, ...record(day, a.find(x => key(x) === k), c.find(x => key(x) === k))];
  }), 'team');
};

$('login').onsubmit = async e => {
  e.preventDefault();
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
  if (error) return say(error.message);
  say('');
  await start();
};
$('burger').onclick = () => { $('mmsg').textContent = ''; $('menu').showModal(); };
document.querySelector('[data-close]').onclick = () => $('menu').close();
$('profile').onsubmit = async e => {
  e.preventDefault();
  const changes = { full_name: $('pname').value.trim(), job_title: $('ptitle').value.trim(), phone: $('pphone').value.trim() };
  if (!changes.full_name) return $('mmsg').textContent = 'Name is required.';
  const { error } = await sb.from('profiles').update(changes).eq('id', me.id);
  $('mmsg').textContent = error ? error.message : 'Profile saved.';
  if (!error) await start();
};
$('pwform').onsubmit = async e => {
  e.preventDefault();
  const { error } = await sb.auth.updateUser({ password: $('npw').value });
  $('mmsg').textContent = error ? error.message : 'Password changed.';
  if (!error) $('npw').value = '';
};
$('bye').onclick = async () => { await sb.auth.signOut(); location.reload(); };
function showFields() {
  const k = $('fkind').value;
  $('times').hidden = k !== 'time';
  $('why').hidden = k !== 'time' && k !== 'wfh';
  $('save').textContent = k ? 'Save' : 'Remove';
}
$('fkind').onchange = showFields;
showFields();
$('save').onclick = async () => {
  const k = $('fkind').value, timed = k === 'time';
  if (!$('fday').value) return say('Pick a date.');
  const { error } = await sb.rpc('correct_day', { d: $('fday').value, k, t_in: timed ? $('fin').value || null : null,
    t_out: timed ? $('fout').value || null : null, why: $('why').hidden ? '' : $('fnote').value });
  say(error ? error.message : 'Correction saved.');
  if (!error) { $('fnote').value = ''; await refresh(); }
};
for (const v of ['week', 'month']) $(v).onclick = () => { view = v; offset = 0; refresh(); };
$('prev').onclick = () => { offset--; refresh(); };
$('next').onclick = () => { offset++; refresh(); };
$('person').onchange = refresh;
$('go').onclick = punch;
start();
