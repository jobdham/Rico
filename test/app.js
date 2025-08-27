const TEST_DURATION_MIN = 60; // minutes
const MAX_VIOLATIONS = 2;     // after this, auto-submit

// ========= State =========
let questions = [];            // loaded from questions.json
let currentIndex = 0;
let answers = {};              // { qid: optionIndex }
let timerSeconds = TEST_DURATION_MIN * 60;
let timerInterval = null;
let subjectFilter = 'All';
let violations = 0;
let student = null;            // {name,email,mobile,roll}

// ========= Helpers =========
const $ = (sel)=>document.querySelector(sel);
const $$ = (sel)=>document.querySelectorAll(sel);
function shuffle(arr){for(let i=arr.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[arr[i],arr[j]]=[arr[j],arr[i]]}return arr}
function formatTime(s){const m=Math.floor(s/60).toString().padStart(2,'0'); const sec=(s%60).toString().padStart(2,'0'); return `${m}:${sec}`}
function inFullscreen(){return document.fullscreenElement || document.webkitFullscreenElement}

// ========= Registration =========
$('#registerForm').addEventListener('submit', async (e)=>{
  e.preventDefault();
  student = {
    name: $('#name').value.trim(),
    email: $('#email').value.trim(),
    mobile: $('#mobile').value.trim(),
    roll: $('#roll').value.trim()
  };

  // Go fullscreen
  const root = document.documentElement;
  if(root.requestFullscreen){await root.requestFullscreen()} else if(root.webkitRequestFullscreen){root.webkitRequestFullscreen()}

  // Security: disable selection & context menu
  document.body.classList.add('noselect');
  document.addEventListener('contextmenu', (e)=>e.preventDefault());
  document.addEventListener('copy', flagViolation);
  document.addEventListener('paste', flagViolation);
  document.addEventListener('keydown', (e)=>{
    if((e.ctrlKey||e.metaKey) && ['c','v','x','s','p'].includes(e.key.toLowerCase())){e.preventDefault(); flagViolation();}
  });
  document.addEventListener('visibilitychange', ()=>{ if(document.hidden){ flagViolation(); }});
  window.addEventListener('blur', ()=>flagViolation());
  document.addEventListener('fullscreenchange', ()=>{ if(!inFullscreen()){ flagViolation(); }});

  // Save student to DB
  try{
    await fetch('api/save_student.php',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(student)});
  }catch(err){ console.warn('save_student failed (dev mode ok):', err); }

  // Load questions
  const res = await fetch('questions.json');
  const all = await res.json();
  questions = balanceAndShuffle(all);
  renderSubjects(all);

  $('#registerSection').classList.add('hidden');
  $('#testSection').classList.remove('hidden');
  currentIndex = 0;
  renderQuestion();
  renderPalette();
  startTimer();
});

function balanceAndShuffle(all){
  // Keep order mixed but balanced by subject
  const map = all.reduce((acc,q)=>{(acc[q.subject]??=[]).push(q);return acc},{})
  Object.values(map).forEach(shuffle)
  const buckets = Object.keys(map)
  const out = []
  let added = true
  while(added){
    added = false
    for(const s of buckets){
      const q = map[s].shift()
      if(q){ out.push(q); added = true }
    }
  }
  return out
}

// ========= Timer =========
function startTimer(){
  timerSeconds = TEST_DURATION_MIN * 60;
  updateTimerUI();
  clearInterval(timerInterval);
  timerInterval = setInterval(()=>{
    timerSeconds--; updateTimerUI();
    if(timerSeconds<=0){ clearInterval(timerInterval); submitTest(true); }
  },1000);
}
function updateTimerUI(){ $('#timer').textContent = formatTime(timerSeconds); }

// ========= Security =========
function flagViolation(){
  violations++;
  $('#violationInfo').textContent = `Security Violations: ${violations}`;
  if(violations>=MAX_VIOLATIONS){ submitTest(true); }
}

// ========= Rendering =========
function renderSubjects(all){
  const subjects = ['All',...Array.from(new Set(all.map(q=>q.subject)))];
  const chips = $('#subjectChips'); chips.innerHTML = '';
  subjects.forEach(s=>{
    const b = document.createElement('button'); b.className = 'chip'+(s===subjectFilter?' active':''); b.textContent = s; b.onclick=()=>{subjectFilter=s; document.querySelectorAll('.chip').forEach(c=>c.classList.remove('active')); b.classList.add('active'); renderPalette(); const idx = questions.findIndex(q=>subjectFilter==='All' || q.subject===subjectFilter); if(idx>-1){ currentIndex=idx; renderQuestion();}}
    chips.appendChild(b);
  })
}

function renderPalette(){
  const pal = $('#palette'); pal.innerHTML = '';
  questions.forEach((q,i)=>{
    if(subjectFilter!=='All' && q.subject!==subjectFilter) return;
    const b = document.createElement('button');
    b.className = 'pill';
    if(answers[q.id]!==undefined) b.classList.add('ans');
    if(i===currentIndex) b.classList.add('current');
    if(answers[q.id]===undefined && i!==currentIndex) b.classList.add('nv');
    b.textContent = i+1; b.onclick = ()=>{currentIndex=i; renderQuestion(); renderPalette();};
    pal.appendChild(b);
  })
}

function renderQuestion(){
  const q = questions[currentIndex];
  if(!q) return;
  $('#qMeta').innerHTML = `<div class="qmeta">Q ${currentIndex+1} / ${questions.length} • <b>${q.subject}</b></div>`;
  const box = $('#questionBox');
  box.innerHTML = '';
  const wrap = document.createElement('div'); wrap.className='q';
  const stem = document.createElement('div'); stem.innerHTML = q.question; wrap.appendChild(stem);
  const opts = document.createElement('div'); opts.className='options';
  q.options.forEach((opt,idx)=>{
    const row = document.createElement('label'); row.className = 'option';
    const input = document.createElement('input'); input.type='radio'; input.name='opt'; input.value=idx; input.checked = answers[q.id]===idx; input.onchange = ()=>{answers[q.id]=idx; renderPalette(); saveProgress();};
    const span = document.createElement('div'); span.innerHTML = opt;
    row.appendChild(input); row.appendChild(span); opts.appendChild(row);
  })
  wrap.appendChild(opts);
  box.appendChild(wrap);

  $('#prevBtn').onclick = ()=>{ currentIndex = Math.max(0,currentIndex-1); renderQuestion(); renderPalette();}
  $('#nextBtn').onclick = ()=>{ currentIndex = Math.min(questions.length-1,currentIndex+1); renderQuestion(); renderPalette();}
  $('#submitBtn').onclick = ()=>submitTest(false);
}

function saveProgress(){
  const payload = {student, answers, ts: Date.now()};
  try{ localStorage.setItem('jee_progress', JSON.stringify(payload)); }catch{}
}

// ========= Submit =========
function submitTest(forced){
  clearInterval(timerInterval);
  // Score
  let correct=0; let attempted=0;
  questions.forEach(q=>{ if(answers[q.id]!==undefined){ attempted++; if(answers[q.id]===q.answer){ correct++; } }});
  const score = correct; // 1 mark each; adjust if needed
  const timeTaken = TEST_DURATION_MIN*60 - timerSeconds;

  // Show result
  $('#testSection').classList.add('hidden');
  $('#resultSection').classList.remove('hidden');
  $('#resultSummary').innerHTML = `
    <p><b>Name:</b> ${student?.name || ''}</p>
    <p><b>Email:</b> ${student?.email || ''}</p>
    <p><b>Mobile:</b> ${student?.mobile || ''}</p>
    <hr/>
    <p><b>Attempted:</b> ${attempted}/${questions.length}</p>
    <p><b>Correct:</b> ${correct}</p>
    <p><b>Score:</b> ${score}</p>
    <p><b>Time Taken:</b> ${Math.floor(timeTaken/60)}m ${timeTaken%60}s</p>
    <p><b>Security Violations:</b> ${violations}${forced? ' (Auto-submitted)':''}</p>
  `;

  // Save result to DB
  const resultPayload = {student, score, attempted, correct, timeTaken, violations, answers};
  fetch('api/save_result.php',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(resultPayload)}).catch(err=>console.warn('save_result failed (dev mode ok):',err));

  // Exit fullscreen
  if(document.exitFullscreen){document.exitFullscreen().catch(()=>{})}
}
