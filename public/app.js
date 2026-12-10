const ICS_URL = "/api/timetable";
const ASU_URL = "https://asu.ru/timetable/students/16/2129441653?file=2129441653.ics";
const $ = id => document.getElementById(id);

function mondayOf(d=new Date()){
  const x=new Date(d);x.setHours(0,0,0,0);
  const day=(x.getDay()+6)%7;
  x.setDate(x.getDate()-day);
  return x;
}

function load(key, fallback){ try{return JSON.parse(localStorage.getItem(key)) ?? fallback}catch{return fallback} }

const state = {
  events: [],
  selectedDate: dateKey(new Date()),
  weekStart: mondayOf(new Date()),
  tasks: load("asu-tasks", []),
  subjects: load("asu-subjects", []),
  known: load("asu-known", []),
  skipped: load("asu-skipped", {}),
  daySkip: load("asu-day-skip", {})
};
let supabaseClient = null;
let currentUser = null;
let cloudSaveTimer = null;
let cloudBusy = false;
let editingTaskId = null;
let editingSubjectId = null;
let currentPage = "schedule";

function save(){
  localStorage.setItem("asu-tasks",JSON.stringify(state.tasks));
  localStorage.setItem("asu-subjects",JSON.stringify(state.subjects));
  localStorage.setItem("asu-known",JSON.stringify(state.known));
  localStorage.setItem("asu-skipped",JSON.stringify(state.skipped));
  localStorage.setItem("asu-day-skip",JSON.stringify(state.daySkip));
  scheduleCloudSave();
}
function localData(){return {tasks:state.tasks,subjects:state.subjects,known:state.known,skipped:state.skipped,daySkip:state.daySkip};}
function applyData(data){
  state.tasks=Array.isArray(data?.tasks)?data.tasks:[];
  state.subjects=Array.isArray(data?.subjects)?data.subjects:[];
  state.known=Array.isArray(data?.known)?data.known:[];
  state.skipped=data?.skipped&&typeof data.skipped==="object"?data.skipped:{};
  state.daySkip=data?.daySkip&&typeof data.daySkip==="object"?data.daySkip:{};
  localStorage.setItem("asu-tasks",JSON.stringify(state.tasks));
  localStorage.setItem("asu-subjects",JSON.stringify(state.subjects));
  localStorage.setItem("asu-known",JSON.stringify(state.known));
  localStorage.setItem("asu-skipped",JSON.stringify(state.skipped));
  localStorage.setItem("asu-day-skip",JSON.stringify(state.daySkip));
  renderTasks();renderSubjects();renderKnown();
}
function scheduleCloudSave(){
  if(!currentUser||!supabaseClient||cloudBusy)return;
  clearTimeout(cloudSaveTimer);
  cloudSaveTimer=setTimeout(saveToCloud,700);
}
async function saveToCloud(){
  if(!currentUser||!supabaseClient)return;
  const {error}=await supabaseClient.from("planner_data").upsert({user_id:currentUser.id,data:localData(),updated_at:new Date().toISOString()},{onConflict:"user_id"});
  if(error){setCloudStatus("Ошибка облачной синхронизации: "+error.message);return false;}
  setCloudStatus("Синхронизировано · "+new Intl.DateTimeFormat("ru-RU",{hour:"2-digit",minute:"2-digit"}).format(new Date()));
  return true;
}
function mergeById(localItems,cloudItems){
  const map=new Map();
  [...(cloudItems||[]),...(localItems||[])].forEach(item=>{if(item?.id)map.set(item.id,item)});
  return [...map.values()];
}
async function loadCloudData(){
  if(!currentUser||!supabaseClient)return;
  setCloudStatus("Загружаем данные из облака…");
  const {data,error}=await supabaseClient.from("planner_data").select("data").eq("user_id",currentUser.id).maybeSingle();
  if(error){setCloudStatus("Не удалось прочитать облако: "+error.message);return;}
  if(!data){setCloudStatus("Переносим локальные данные в облако…");if(await saveToCloud())localStorage.setItem("asu-cloud-migrated-"+currentUser.id,"1");return;}
  const cloud=data.data||{};const local=localData();
  const migrationKey="asu-cloud-migrated-"+currentUser.id;
  let merged=cloud;
  if(!localStorage.getItem(migrationKey)){
    merged={tasks:mergeById(local.tasks,cloud.tasks),subjects:mergeById(local.subjects,cloud.subjects),known:[...(cloud.known||[])],skipped:{...(cloud.skipped||{}),...(local.skipped||{})},daySkip:{...(cloud.daySkip||{}),...(local.daySkip||{})}};
    const knownMap=new Map(merged.known.map(x=>[x.key,x]));
    (local.known||[]).forEach(x=>{if(!knownMap.has(x.key))knownMap.set(x.key,x)});
    merged.known=[...knownMap.values()];
  }
  cloudBusy=true;applyData(merged);cloudBusy=false;
  if(await saveToCloud())localStorage.setItem(migrationKey,"1");
}
function setCloudStatus(message){const el=$("cloud-status");if(el)el.textContent=message;}
async function initCloud(){
  const url=window.SUPABASE_URL;const key=window.SUPABASE_ANON_KEY;
  if(!window.supabase?.createClient||!url||!key||key.includes("ВСТАВЬТЕ_СЮДА")){setCloudStatus("Нужно указать Supabase publishable/anon key в config.js");return;}
  setCloudStatus("Восстанавливаем сессию…");
  supabaseClient=window.supabase.createClient(url,key,{
    auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storage:window.localStorage,storageKey:"asu-planner-auth"}
  });
  const {data:{session}}=await supabaseClient.auth.getSession();
  if(session)await handleSignedIn(session.user);
  else setCloudStatus("Облачное хранилище не настроено — войди в аккаунт");
  supabaseClient.auth.onAuthStateChange((_event,session)=>{
    if(session)setTimeout(()=>handleSignedIn(session.user),0);
    else{currentUser=null;setCloudStatus("Вы вышли. Данные останутся на этом устройстве.");$("auth-form").classList.remove("hidden");$("logout-btn").classList.add("hidden");}
  });
}
async function handleSignedIn(user){
  currentUser=user;$("auth-form").classList.add("hidden");$("logout-btn").classList.remove("hidden");
  setCloudStatus("Вход выполнен: "+user.email);await loadCloudData();
}

function dateKey(d){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`}
function parseICSDate(value){
  const m=value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/);
  if(!m)return null;
  const [_,y,mo,d,h="0",mi="0",s="0",z]=m;
  if(z)return new Date(Date.UTC(+y,+mo-1,+d,+h,+mi,+s));
  return new Date(+y,+mo-1,+d,+h,+mi,+s);
}
function unescapeICS(s){return (s||"").replace(/\\n/gi,"\n").replace(/\\,/g,",").replace(/\\;/g,";").replace(/\\\\/g,"\\").trim()}
function parseICS(raw){
  const lines=raw.replace(/\r\n/g,"\n").replace(/\r/g,"\n").split("\n");
  const unfolded=[];
  for(const line of lines){if(/^[ \t]/.test(line)&&unfolded.length)unfolded[unfolded.length-1]+=line.slice(1);else unfolded.push(line)}
  const out=[];let event=null;
  for(const line of unfolded){
    if(line==="BEGIN:VEVENT"){event={};continue}
    if(line==="END:VEVENT"){if(event?.start)out.push(event);event=null;continue}
    if(!event)continue;
    const i=line.indexOf(":");if(i<0)continue;
    const left=line.slice(0,i),value=unescapeICS(line.slice(i+1)),key=left.split(";")[0].toUpperCase();
    if(key==="DTSTART")event.start=parseICSDate(line.slice(i+1));
    if(key==="DTEND")event.end=parseICSDate(line.slice(i+1));
    if(key==="SUMMARY")event.title=value;
    if(key==="LOCATION")event.place=value;
    if(key==="DESCRIPTION")event.description=value;
  }
  return out.sort((a,b)=>a.start-b.start);
}
function time(d){return d?new Intl.DateTimeFormat("ru-RU",{hour:"2-digit",minute:"2-digit"}).format(d):""}
function teacherFrom(description){
  if(!description)return "";
  const rows=description.split("\n");
  const row=rows.find(x=>/преподаватель|препод|teacher/i.test(x));
  return row?row.replace(/.*?(?:преподаватель|препод|teacher)\s*[:\-]?\s*/i,"").trim():description.trim();
}
function dayLabel(d){return new Intl.DateTimeFormat("ru-RU",{weekday:"short"}).format(d).replace(".","")}
function fullDate(d){return new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long",weekday:"long"}).format(d)}

function weekBounds(date=state.weekStart){
  const start=mondayOf(date);
  const end=new Date(start);end.setDate(start.getDate()+7);
  return {start,end};
}

function cleanDisciplineTitle(title){
  return (title||"")
    .replace(/^\s*\d{1,2}[:.]\d{2}\s*/,"")
    .replace(/(?:^|\s)(?:лекция|лек\.?|лабораторная работа|лабораторное занятие|лабораторная|лабораторное|лаба|лаб\.?|практическое занятие|практика|пр\.?\s*з\.?|пр\.з\.)(?=\s|$)/gi," ")
    .replace(/\s*[\(\[]?\s*\d{2,4}\s*[А-ЯA-Zа-яa-z]?\s*[\)\]]?/g," ")
    .replace(/[()\[\]–—-]/g," ")
    .replace(/\s+/g," ")
    .trim();
}
function normalizeDiscipline(title){return cleanDisciplineTitle(title).toLocaleLowerCase("ru-RU");}
function displayDiscipline(title){
  const cleaned=cleanDisciplineTitle(title);
  return cleaned || (title||"").replace(/\s+/g," ").trim();
}

function collectWeekDisciplines(){
  const {start,end}=weekBounds(new Date());
  const seen=new Map();
  state.events.filter(e=>e.start>=start&&e.start<end).forEach(e=>{
    const title=displayDiscipline(e.title);
    const key=normalizeDiscipline(e.title);
    if(key&&!seen.has(key))seen.set(key,title);
  });
  const migrated=new Map();
  state.known.forEach(item=>{
    const key=normalizeDiscipline(item.title);
    const title=displayDiscipline(item.title);
    if(!key)return;
    if(!migrated.has(key))migrated.set(key,{key,title,manual:!!item.manual});
    else if(item.manual)migrated.get(key).manual=true;
  });
  for(const [key,title] of seen){
    if(!migrated.has(key))migrated.set(key,{key,title});
  }
  state.known=[...migrated.values()];
  const newSkipped={};
  Object.keys(state.skipped||{}).forEach(oldKey=>{
    if(!state.skipped[oldKey])return;
    const cleanKey=normalizeDiscipline(oldKey);
    if(cleanKey)newSkipped[cleanKey]=true;
  });
  state.skipped=newSkipped;
  save();renderKnown();
}

function renderWeekLabel(){
  const start=state.weekStart;
  const end=new Date(start);end.setDate(start.getDate()+5);
  const fmt=d=>new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short"}).format(d);
  $("week-label").textContent=fmt(start)+" – "+fmt(end);
}

function renderDateStrip(){
  renderWeekLabel();
  const root=$("date-strip");root.innerHTML="";
  const todayKey=dateKey(new Date());
  for(let i=0;i<6;i++){
    const d=new Date(state.weekStart);d.setDate(state.weekStart.getDate()+i);
    const key=dateKey(d);
    const b=document.createElement("button");
    b.className="date-chip"+(key===state.selectedDate?" selected":"")+(key===todayKey?" today":"");
    b.innerHTML=`<span>${dayLabel(d)}</span><strong>${d.getDate()}</strong>`;
    b.addEventListener("click",()=>{state.selectedDate=key;renderSchedule()});
    root.append(b);
  }
}

function shiftWeek(delta){
  const d=new Date(state.weekStart);d.setDate(d.getDate()+delta*7);
  state.weekStart=d;
  // если выбранный день не в новой неделе — выбрать понедельник
  const {start,end}=weekBounds(d);
  const sel=new Date(state.selectedDate+"T00:00:00");
  if(sel<start||sel>=end)state.selectedDate=dateKey(start);
  renderSchedule();
}

function lessonTypeLabel(title){
  const t=(title||"").toLowerCase();
  if(/\b(лаб|лабораторн)/.test(t))return "Лаб.";
  if(/\b(пр\.?\s*з|практик)/.test(t))return "Пр.";
  if(/\b(лек)/.test(t))return "Лек.";
  return "";
}

function lessonKey(e){
  return dateKey(e.start)+"|"+time(e.start)+"|"+normalizeDiscipline(e.title);
}
function isLessonSkipped(e){
  return !!state.skipped[normalizeDiscipline(e.title)] || !!state.daySkip[lessonKey(e)];
}
function renderSchedule(){
  renderDateStrip();
  const d=new Date(state.selectedDate+"T00:00:00");
  $("schedule-date-label").textContent=fullDate(d);
  const root=$("lessons");root.innerHTML="";
  const dayEvents=state.events.filter(e=>dateKey(e.start)===state.selectedDate).sort((a,b)=>a.start-b.start);
  $("schedule-status").textContent=state.events.length?"Показываем актуальные занятия":"Расписание пока не загружено";

  // Время начала/конца только по парам, на которые идёшь
  const attending=dayEvents.filter(e=>!isLessonSkipped(e));
  const rangeEl=$("day-range");
  if(attending.length){
    const startT=time(attending[0].start);
    const endT=time(attending[attending.length-1].end||attending[attending.length-1].start);
    rangeEl.textContent=startT+" – "+endT;
    rangeEl.classList.remove("hidden");
  }else{
    rangeEl.textContent="";
    rangeEl.classList.add("hidden");
  }

  if(!dayEvents.length){root.innerHTML='<div class="empty-state">На этот день занятий нет</div>';return}
  dayEvents.forEach(e=>{
    const card=document.createElement("article");
    const skipped=isLessonSkipped(e);
    const isCurrent=!skipped&&e.start<=new Date()&&(!e.end||e.end>new Date());
    card.className="lesson-card"+(isCurrent?" current":"")+(skipped?" skipped":"");
    const teacher=teacherFrom(e.description);
    const type=lessonTypeLabel(e.title);
    const cleanTitle=displayDiscipline(e.title)||e.title||"Без названия";
    const meta=[type,e.place,teacher].filter(Boolean).join(" · ");
    card.innerHTML=`<div class="lesson-time">${time(e.start)}<small>${time(e.end)||"—"}</small></div><div><div class="lesson-title"></div><div class="lesson-meta"></div></div>`;
    card.querySelector(".lesson-title").textContent=cleanTitle+(skipped?" · не иду":"");
    card.querySelector(".lesson-meta").textContent=meta||"Кабинет и преподаватель не указаны";
    card.title=skipped?"Нажми, чтобы снова идти":"Нажми, если не идёшь на эту пару";
    card.addEventListener("click",()=>{
      const key=lessonKey(e);
      if(state.daySkip[key])delete state.daySkip[key];
      else state.daySkip[key]=true;
      save();renderSchedule();
    });
    root.append(card);
  });
}

function loadCachedSchedule(){
  try{
    const c=JSON.parse(localStorage.getItem("asu-ics-cache")||"null");
    if(c&&c.raw&&c.raw.includes("BEGIN:VCALENDAR")){
      state.events=parseICS(c.raw);
      collectWeekDisciplines();
      renderSchedule();
      $("schedule-status").textContent="Показана сохранённая копия от "+new Date(c.at).toLocaleString("ru-RU")+".";
      return true;
    }
  }catch{}
  return false;
}

function fetchWithTimeout(url, ms=4000){
  const ctrl=new AbortController();
  const t=setTimeout(()=>ctrl.abort(),ms);
  return fetch(url,{cache:"no-store",signal:ctrl.signal}).finally(()=>clearTimeout(t));
}

async function refreshSchedule(){
  $("schedule-status").textContent="Обновляем расписание…";
  let raw=null,note="",fromCache=false;
  try{
    const r=await fetchWithTimeout(ASU_URL,4000);
    if(r.ok){const t=await r.text();if(t.includes("BEGIN:VCALENDAR")){raw=t;try{localStorage.setItem("asu-ics-cache",JSON.stringify({raw,at:Date.now()}))}catch{}}}
  }catch{}
  if(!raw){
    try{
      const r=await fetchWithTimeout(ICS_URL,4000);
      if(r.ok){const t=await r.text();if(t.includes("BEGIN:VCALENDAR")){raw=t;note="Расписание с сервера (копия от "+new Date(Number(r.headers.get("X-Saved-At"))||Date.now()).toLocaleString("ru-RU")+").";try{localStorage.setItem("asu-ics-cache",JSON.stringify({raw,at:Date.now()}))}catch{}}}
    }catch{}
  }
  if(!raw){
    try{const c=JSON.parse(localStorage.getItem("asu-ics-cache")||"null");if(c&&c.raw){raw=c.raw;fromCache=true;note="Не удалось обновить — показана копия от "+new Date(c.at).toLocaleString("ru-RU")+".";}}catch{}
  }
  if(raw){
    state.events=parseICS(raw);
    collectWeekDisciplines();
    renderSchedule();
    if(note)$("schedule-status").textContent=note;
    else if(!fromCache)$("schedule-status").textContent="Расписание обновлено";
    return;
  }
  if(!state.events.length){
    $("schedule-status").textContent="Не удалось загрузить расписание. Загрузи ICS-файл вручную.";
    $("lessons").innerHTML='<div class="empty-state">Нажми «Загрузить .ics» и выбери файл расписания.</div>';
  }else{
    $("schedule-status").textContent="Не удалось обновить — оставлена предыдущая копия.";
  }
}

function knownOptionsHtml(selected=""){
  const options=state.known.slice().sort((a,b)=>a.title.localeCompare(b.title,"ru"));
  return '<option value="">Без дисциплины</option>'+options.map(x=>`<option value="${x.key}" ${x.key===selected?"selected":""}>${x.title}</option>`).join("");
}
function knownOptionsRequiredHtml(selected=""){
  const options=state.known.slice().sort((a,b)=>a.title.localeCompare(b.title,"ru"));
  return '<option value="">Выбери дисциплину</option>'+options.map(x=>`<option value="${x.key}" ${x.key===selected?"selected":""}>${x.title}</option>`).join("");
}

/* —— Modal —— */
function openModal(title, bodyHtml){
  $("modal-title").textContent=title;
  $("modal-body").innerHTML=bodyHtml;
  $("modal-backdrop").classList.add("open");
}
function closeModal(){
  $("modal-backdrop").classList.remove("open");
  $("modal-body").innerHTML="";
  editingTaskId=null;
  editingSubjectId=null;
}

function openTaskModal(task=null){
  editingTaskId=task?.id||null;
  const title=task?"Редактировать задачу":"Новая задача";
  openModal(title, `
    <form id="modal-task-form" class="form-panel panel">
      <label>Задача<input id="m-task-title" maxlength="100" placeholder="Например, сдать лабораторную" value="${task?task.title.replace(/"/g,"&quot;"):""}" required></label>
      <label>Дисциплина<select id="m-task-subject">${knownOptionsHtml(task?.subjectKey||"")}</select></label>
      <label class="check-row"><input type="checkbox" id="m-task-has-deadline" ${task?.deadline?"checked":""}> Есть крайний срок</label>
      <label id="m-deadline-wrap" class="${task?.deadline?"":"hidden"}">Срок выполнения<input id="m-task-deadline" type="datetime-local" value="${task?.deadline||""}"></label>
      <div class="modal-actions">
        <button class="secondary-btn" type="button" id="m-task-cancel">Отмена</button>
        <button class="primary-btn" type="submit">${task?"Сохранить":"Добавить"}</button>
      </div>
    </form>
  `);
  $("m-task-has-deadline").addEventListener("change",e=>$("m-deadline-wrap").classList.toggle("hidden",!e.target.checked));
  $("m-task-cancel").addEventListener("click",closeModal);
  $("modal-task-form").addEventListener("submit",e=>{
    e.preventDefault();
    const t=$("m-task-title").value.trim();if(!t)return;
    const hasDl=$("m-task-has-deadline").checked;
    const deadline=hasDl?$("m-task-deadline").value:"";
    if(hasDl&&!deadline){$("m-task-deadline").focus();return}
    if(editingTaskId){
      const item=state.tasks.find(x=>x.id===editingTaskId);
      if(item){item.title=t;item.subjectKey=$("m-task-subject").value;item.deadline=deadline;}
    }else{
      state.tasks.push({id:crypto.randomUUID(),title:t,deadline,subjectKey:$("m-task-subject").value,done:false,created:Date.now()});
    }
    save();renderTasks();closeModal();
  });
}

function openSubjectModal(subject=null){
  editingSubjectId=subject?.id||null;
  const title=subject?"Редактировать дисциплину":"Новая дисциплина";
  openModal(title, `
    <form id="modal-subject-form" class="form-panel panel">
      <label>Дисциплина<select id="m-subject-title" required>${knownOptionsRequiredHtml(subject?.subjectKey||"")}</select></label>
      <div class="form-grid">
        <label>Тип<select id="m-subject-type"><option value="Зачёт" ${subject?.type==="Зачёт"?"selected":""}>Зачёт</option><option value="Экзамен" ${subject?.type==="Экзамен"?"selected":""}>Экзамен</option></select></label>
        <label>Статус<select id="m-subject-status"><option value="Не сдано" ${subject?.status!=="Сдано"?"selected":""}>Не сдано</option><option value="Сдано" ${subject?.status==="Сдано"?"selected":""}>Сдано</option></select></label>
      </div>
      <label>Требования<textarea id="m-subject-requirements" rows="3" maxlength="500" placeholder="Лабораторные, курсовая, допуск…">${subject?.requirements||""}</textarea></label>
      <div class="modal-actions">
        <button class="secondary-btn" type="button" id="m-subject-cancel">Отмена</button>
        <button class="primary-btn" type="submit">${subject?"Сохранить":"Добавить"}</button>
      </div>
    </form>
  `);
  $("m-subject-cancel").addEventListener("click",closeModal);
  $("modal-subject-form").addEventListener("submit",e=>{
    e.preventDefault();
    const selected=state.known.find(x=>x.key===$("m-subject-title").value);if(!selected)return;
    if(editingSubjectId){
      const item=state.subjects.find(x=>x.id===editingSubjectId);
      if(item){
        item.title=selected.title;item.subjectKey=selected.key;
        item.type=$("m-subject-type").value;item.status=$("m-subject-status").value;
        item.requirements=$("m-subject-requirements").value.trim();
      }
    }else{
      state.subjects.push({
        id:crypto.randomUUID(),title:selected.title,subjectKey:selected.key,
        type:$("m-subject-type").value,status:$("m-subject-status").value,
        requirements:$("m-subject-requirements").value.trim()
      });
    }
    save();renderSubjects();closeModal();
  });
}

function daysUntilDeadline(deadline){
  if(!deadline)return null;
  const now=new Date();now.setHours(0,0,0,0);
  const dl=new Date(deadline);dl.setHours(0,0,0,0);
  return Math.round((dl-now)/86400000);
}
function reminderLabel(days){
  if(days===null)return null;
  if(days<0)return {text:"Просрочено",cls:"urgent"};
  if(days===0)return {text:"Сегодня дедлайн",cls:"urgent"};
  if(days===1)return {text:"Завтра дедлайн",cls:"urgent"};
  if(days<=3)return {text:"Через "+days+" дн.",cls:"soon"};
  if(days<=7)return {text:"Через "+days+" дн.",cls:"soon"};
  return null;
}
function getActiveReminders(){
  return state.tasks.filter(t=>!t.done&&t.deadline).map(t=>{
    const days=daysUntilDeadline(t.deadline);
    if(days===null||days>7)return null;
    return {task:t,days,label:reminderLabel(days)};
  }).filter(Boolean).sort((a,b)=>a.days-b.days);
}
function renderTaskReminders(){
  const box=$("task-reminders");if(!box)return;
  const items=getActiveReminders();
  if(!items.length){box.classList.add("hidden");box.innerHTML="";return}
  box.classList.remove("hidden");
  box.innerHTML=items.map(x=>{
    const when=x.days<0?"просрочена":x.days===0?"сегодня":x.days===1?"завтра":"через "+x.days+" дн.";
    return `<div class="reminder-item"><strong>${when}:</strong> ${x.task.title}</div>`;
  }).join("");
}
function fireDeadlineNotifications(){
  if(!("Notification" in window)||Notification.permission!=="granted")return;
  const shown=load("asu-reminders-shown",{});
  const today=dateKey(new Date());
  getActiveReminders().forEach(({task,days,label})=>{
    if(!label||![7,3,1,0].includes(days)&&days>0)return;
    // напоминаем на отметках 7, 3, 1 и в день дедлайна
    if(days>0&&![7,3,1].includes(days))return;
    const key=task.id+"|"+days+"|"+today;
    if(shown[key])return;
    try{
      new Notification("Дедлайн задачи",{body:(label?label.text+": ":"")+task.title,tag:key});
      shown[key]=true;
    }catch{}
  });
  try{localStorage.setItem("asu-reminders-shown",JSON.stringify(shown))}catch{}
}
async function ensureNotificationPermission(){
  if(!("Notification" in window))return;
  if(Notification.permission==="default"){
    try{await Notification.requestPermission()}catch{}
  }
}

function renderTasks(){
  const root=$("tasks-list");root.innerHTML="";
  renderTaskReminders();
  const sorted=[...state.tasks].sort((a,b)=>{
    if(a.done!==b.done)return a.done?1:-1;
    if(a.deadline&&b.deadline)return new Date(a.deadline)-new Date(b.deadline);
    if(a.deadline)return -1;if(b.deadline)return 1;return b.created-a.created;
  });
  $("task-counter").textContent=state.tasks.filter(t=>!t.done).length;
  if(!sorted.length){root.innerHTML='<div class="empty-state">Пока задач нет. Нажми ＋ чтобы добавить.</div>';return}
  sorted.forEach(task=>{
    const card=document.createElement("article");card.className="task-card"+(task.done?" completed":"");
    const check=document.createElement("input");check.type="checkbox";check.className="task-check";check.checked=task.done;
    check.addEventListener("click",e=>e.stopPropagation());
    check.addEventListener("change",()=>{task.done=check.checked;save();renderTasks()});
    const content=document.createElement("div");content.className="task-content";
    const name=document.createElement("div");name.className="task-name";name.textContent=task.title;content.append(name);
    if(task.subjectKey){const sub=state.known.find(x=>x.key===task.subjectKey);if(sub){const label=document.createElement("div");label.className="task-detail";label.textContent=sub.title;content.append(label)}}
    if(task.deadline){
      const detail=document.createElement("div");detail.className="task-detail deadline";
      detail.textContent="До "+new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}).format(new Date(task.deadline));
      content.append(detail);
      if(!task.done){
        const rem=reminderLabel(daysUntilDeadline(task.deadline));
        if(rem){const badge=document.createElement("span");badge.className="task-badge "+rem.cls;badge.textContent=rem.text;content.append(badge)}
      }
    }else{const detail=document.createElement("div");detail.className="task-detail";detail.textContent="Без срока";content.append(detail)}
    const del=document.createElement("button");del.className="delete-btn";del.textContent="×";del.setAttribute("aria-label","Удалить");
    del.addEventListener("click",e=>{e.stopPropagation();state.tasks=state.tasks.filter(t=>t.id!==task.id);save();renderTasks()});
    card.append(check,content,del);
    card.addEventListener("click",()=>openTaskModal(task));
    root.append(card);
  });
}

function renderSubjects(){
  const root=$("subjects-list");root.innerHTML="";
  const total=state.subjects.length;
  const doneCount=state.subjects.filter(s=>s.status==="Сдано").length;
  const remaining=total-doneCount;
  $("subject-counter").textContent=remaining+" / "+total;
  const label=$("session-progress-label");
  const fill=$("session-progress-fill");
  if(label)label.textContent=doneCount+" / "+total;
  if(fill)fill.style.width=(total?Math.round(doneCount/total*100):0)+"%";

  if(!state.subjects.length){root.innerHTML='<div class="empty-state">Добавь дисциплины через ＋</div>';return}
  const sorted=[...state.subjects].sort((a,b)=>{
    const aDone=a.status==="Сдано",bDone=b.status==="Сдано";
    if(aDone!==bDone)return aDone?1:-1;
    return (a.title||"").localeCompare(b.title||"","ru");
  });
  sorted.forEach(subject=>{
    const done=subject.status==="Сдано";
    const card=document.createElement("article");card.className="subject-card"+(done?" completed":"");
    const content=document.createElement("div");content.className="subject-content";
    const tag=document.createElement("button");tag.type="button";tag.className="tag"+(subject.type==="Экзамен"?" exam":"")+(done?" done":"");
    tag.textContent=subject.type+" · "+subject.status;
    tag.title="Нажми, чтобы изменить статус";
    tag.addEventListener("click",e=>{
      e.stopPropagation();
      subject.status=done?"Не сдано":"Сдано";
      save();renderSubjects();
    });
    const name=document.createElement("div");name.className="subject-name";name.textContent=subject.title;
    const req=document.createElement("div");req.className="subject-detail";req.textContent=subject.requirements||"Требования не указаны";
    content.append(tag,name,req);
    const del=document.createElement("button");del.className="delete-btn";del.textContent="×";del.setAttribute("aria-label","Удалить");
    del.addEventListener("click",e=>{e.stopPropagation();state.subjects=state.subjects.filter(s=>s.id!==subject.id);save();renderSubjects()});
    card.append(content,del);
    card.addEventListener("click",()=>openSubjectModal(subject));
    root.append(card);
  });
}

function renderKnown(){
  const root=$("known-disciplines");if(!root)return;root.innerHTML="";$("known-counter").textContent=state.known.length;
  if(!state.known.length){root.innerHTML='<div class="empty-state">Список пока пуст. Обнови расписание — дисциплины появятся здесь.</div>';return}
  state.known.slice().sort((a,b)=>a.title.localeCompare(b.title,"ru")).forEach(item=>{
    const row=document.createElement("label");row.className="known-row";
    const name=document.createElement("span");name.textContent=item.title;
    const check=document.createElement("input");check.type="checkbox";check.checked=!!state.skipped[item.key];
    check.addEventListener("change",()=>{state.skipped[item.key]=check.checked;save();renderSchedule()});
    const caption=document.createElement("small");caption.textContent="Не посещаю";
    const wrap=document.createElement("span");wrap.className="known-toggle";wrap.append(caption,check);row.append(name,wrap);root.append(row);
  });
}
function refreshKnownList(){state.known=[];state.skipped={};collectWeekDisciplines();renderSchedule();}

function updateFab(){
  const fab=$("fab-add");
  if(currentPage==="tasks"||currentPage==="session")fab.classList.add("visible");
  else fab.classList.remove("visible");
}

function showPage(name){
  currentPage=name;
  document.querySelectorAll(".page").forEach(p=>p.classList.toggle("active",p.id===name+"-page"));
  document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.page===name));
  $("page-title").textContent={schedule:"Расписание",tasks:"Задания",session:"Сессия",settings:"Настройки"}[name];
  $("refresh-btn").classList.toggle("hidden",name!=="schedule");
  updateFab();
}

document.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",()=>showPage(b.dataset.page)));
$("refresh-btn").addEventListener("click",refreshSchedule);
$("week-prev").addEventListener("click",()=>shiftWeek(-1));
$("week-next").addEventListener("click",()=>shiftWeek(1));
$("fab-add").addEventListener("click",()=>{
  if(currentPage==="tasks")openTaskModal();
  else if(currentPage==="session")openSubjectModal();
});
$("modal-close").addEventListener("click",closeModal);
$("modal-backdrop").addEventListener("click",e=>{if(e.target===$("modal-backdrop"))closeModal()});

$("import-ics-btn").addEventListener("click",()=>$("ics-file").click());
$("ics-file").addEventListener("change",async e=>{
  const file=e.target.files[0];if(!file)return;
  try{
    const raw=await file.text();
    state.events=parseICS(raw);
    try{localStorage.setItem("asu-ics-cache",JSON.stringify({raw,at:Date.now()}))}catch{}
    collectWeekDisciplines();
    renderSchedule();
    $("schedule-status").textContent="Расписание загружено из файла: "+file.name+" (сохранено в кэш)";
  }catch{$("schedule-status").textContent="Не удалось прочитать этот ICS-файл"}
});
$("settings-btn").addEventListener("click",()=>{renderKnown();showPage("settings")});
$("clear-known-btn").addEventListener("click",()=>{if(confirm("Очистить список дисциплин и заново собрать его по расписанию текущей недели?"))refreshKnownList()});
$("manual-discipline-form").addEventListener("submit",e=>{
  e.preventDefault();const title=displayDiscipline($("manual-discipline-name").value);const key=normalizeDiscipline(title);if(!key)return;
  const existing=state.known.find(x=>x.key===key);
  if(existing){alert("Такая дисциплина уже есть в списке.");return;}
  state.known.push({key,title,manual:true});save();$("manual-discipline-name").value="";renderKnown();
});
$("export-data").addEventListener("click",()=>{
  const backup={version:1,createdAt:new Date().toISOString(),tasks:state.tasks,subjects:state.subjects,known:state.known,skipped:state.skipped,daySkip:state.daySkip};
  const blob=new Blob([JSON.stringify(backup,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="asu-planner-backup.json";a.click();URL.revokeObjectURL(url);
});
$("import-data").addEventListener("click",()=>$("backup-file").click());
$("backup-file").addEventListener("change",async e=>{
  const file=e.target.files[0];if(!file)return;
  try{const data=JSON.parse(await file.text());if(!Array.isArray(data.tasks)||!Array.isArray(data.subjects)||!Array.isArray(data.known))throw new Error("bad backup");
    state.tasks=data.tasks;state.subjects=data.subjects;state.known=data.known;state.skipped=data.skipped||{};state.daySkip=data.daySkip||{};save();renderTasks();renderSubjects();renderKnown();renderSchedule();alert("Резервная копия восстановлена.");
  }catch{alert("Не удалось прочитать резервную копию.")}e.target.value="";
});
$("auth-form").addEventListener("submit",async e=>{
  e.preventDefault();if(!supabaseClient){alert("Сначала укажи publishable/anon key в config.js и опубликуй проект заново.");return;}
  const email=$("auth-email").value.trim();const password=$("auth-password").value;
  setCloudStatus("Выполняем вход…");const {data,error}=await supabaseClient.auth.signInWithPassword({email,password});
  if(error){setCloudStatus("Ошибка входа: "+error.message);return;}await handleSignedIn(data.user);
});
$("signup-btn").addEventListener("click",async()=>{
  if(!supabaseClient){alert("Сначала укажи publishable/anon key в config.js и опубликуй проект заново.");return;}
  const email=$("auth-email").value.trim();const password=$("auth-password").value;
  if(!email||password.length<6){alert("Укажи почту и пароль минимум из 6 символов.");return;}
  setCloudStatus("Создаём аккаунт…");const {data,error}=await supabaseClient.auth.signUp({email,password});
  if(error){setCloudStatus("Ошибка регистрации: "+error.message);return;}
  if(data.session)await handleSignedIn(data.user);else setCloudStatus("Аккаунт создан. Проверь почту и подтверди регистрацию, затем войди.");
});
$("logout-btn").addEventListener("click",async()=>{if(supabaseClient)await supabaseClient.auth.signOut();});

renderTasks();renderSubjects();renderKnown();
loadCachedSchedule();
refreshSchedule();
initCloud();
ensureNotificationPermission().then(()=>fireDeadlineNotifications());

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("./sw.js").catch(()=>{});
