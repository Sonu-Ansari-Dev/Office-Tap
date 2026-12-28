// Office rule: change these if the policy changes
const IN_BY = '11:30', OUT_AFTER = '15:30', NEEDED = 4; // 11-4 with 30 min buffer
const LABEL = { leave: 'Leave', holiday: 'Holiday', wfh: 'WFH', time: 'Times corrected' };
let view = 'week', offset = 0;

const at = (day, t) => new Date(day + 'T' + t.slice(0, 5) + ':00+05:30').getTime();

// list of weeks, each Mon-Fri; a week belongs to the month holding its Thursday
function weeks() {
  const a = new Date(today() + 'T00:00Z');
  if (view === 'month') a.setUTCMonth(a.getUTCMonth() + offset, 1);
  const month = a.getUTCMonth();
  a.setUTCDate(a.getUTCDate() - (a.getUTCDay() + 6) % 7 + (view === 'week' ? offset * 7 : 0));
  const thu = d => new Date(+d + 3 * 864e5).getUTCMonth();
  if (view === 'month' && thu(a) !== month) a.setUTCDate(a.getUTCDate() + 7);
  const list = [];
  do {
    list.push([0, 1, 2, 3, 4].map(i => new Date(+a + i * 864e5).toISOString().slice(0, 10)));
    a.setUTCDate(a.getUTCDate() + 7);
  } while (view === 'month' && thu(a) === month);
  return list;
}

function check(day, r, c) {
  if (c && c.kind !== 'time') return { excused: true, text: LABEL[c.kind][0], pct: 0 };
  const from = c ? at(day, c.in_time) : r ? Date.parse(r.check_in) : 0;
  const to = c ? at(day, c.out_time) : r?.check_out ? Date.parse(r.check_out) : 0;
  const end = to || (day === today() && from ? Date.now() : 0);
  const h = Math.max(0, Math.min(end, at(day, '16:00')) - Math.max(from, at(day, '11:00'))) / 36e5;
  const met = !!from && from <= at(day, IN_BY) + 59999 && to >= at(day, OUT_AFTER);
  const over = day < today() || (day === today() && Date.now() >= at(day, '16:30'));
  return { met, over, pct: met ? 100 : Math.min(100, h * 20), text: met ? '✓' : h ? h.toFixed(1) : over ? '✗' : '' };
}

function showFields() {
  const k = $('fkind').value;
  $('times').hidden = k !== 'time';
  $('why').hidden = k !== 'time' && k !== 'wfh';
  $('save').textContent = k ? 'Save' : 'Remove';
}
$('fkind').onchange = showFields;
showFields();

async function showStats() {
  $('week').classList.toggle('on', view === 'week');
  $('month_view').classList.toggle('on', view === 'month');
  const pick = $('person');
  if (me.is_admin && !pick.options.length) {
    const { data } = await sb.from('profiles').select().order('full_name');
    if (!pick.options.length) (data || []).forEach(p => pick.add(new Option(p.full_name, p.id, false, p.id === me.id)));
    pick.hidden = false;
  }
  const id = pick.value || me.id, list = weeks();
  const get = table => sb.from(table).select().eq('user_id', id)
    .gte('day', list[0][0]).lte('day', list.at(-1)[4]).order('day');
  const [a, c] = await Promise.all([get('attendance'), get('corrections')]);
  if (a.error || c.error) return say((a.error || c.error).message);
  $('fix').hidden = id !== me.id;

  let got = 0, goal = 0, failed = 0;
  $('rings').replaceChildren(...list.flatMap(week => {
    let met = 0, excused = 0, open = 0;
    const cells = week.map(day => {
      const s = check(day, a.data.find(x => x.day === day), c.data.find(x => x.day === day));
      if (s.excused) excused++; else if (s.met) met++; else if (!s.over) open++;
      const el = document.createElement('div'), ring = document.createElement('div'), label = document.createElement('small');
      el.className = s.over && !s.met ? 'missed' : '';
      ring.className = 'ring';
      ring.style.setProperty('--p', s.pct + '%');
      ring.textContent = s.text;
      label.textContent = date(day).replace(',', '');
      el.append(ring, label);
      el.onclick = () => { $('fday').value = day; $('fix').open = true; };
      return el;
    });
    const need = Math.max(0, NEEDED - excused);
    got += Math.min(met, need); goal += need;
    if (met + open < need) failed++;
    return cells;
  }));
  $('score').textContent = got + ' of ' + goal + ' office days';
  $('verdict').textContent = failed ? 'Not compliant' : got >= goal ? 'Compliant' : 'On track';
  $('verdict').className = failed ? 'bad' : 'good';
  $('sum').textContent = c.data.map(x => date(x.day) + ': ' + LABEL[x.kind] + (x.note ? ' (' + x.note + ')' : '')).join(' | ');
}

for (const [id, v] of [['week', 'week'], ['month_view', 'month']]) $(id).onclick = () => { view = v; offset = 0; showStats(); };
$('prev').onclick = () => { offset--; showStats(); };
$('next').onclick = () => { offset++; showStats(); };
$('person').onchange = showStats;
$('save').onclick = async () => {
  const k = $('fkind').value, timed = k === 'time';
  if (!$('fday').value) return say('Pick a date.');
  const { error } = await sb.rpc('correct_day', { d: $('fday').value, k,
    t_in: timed ? $('fin').value || null : null, t_out: timed ? $('fout').value || null : null, why: $('why').hidden ? '' : $('fnote').value });
  say(error ? error.message : 'Correction saved.');
  if (!error) { $('fnote').value = ''; showStats(); }
};
if (me) showStats();
