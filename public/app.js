const ICS_URL = "/api/timetable";
const ASU_URL = "https://asu.ru/timetable/students/16/2129441653?file=2129441653.ics";
const $ = id => document.getElementById(id);
const state = { events: [], selectedDate: dateKey(new Date()), tasks: load("asu-tasks", []), subjects: load("asu-subjects", []), known: load("asu-known", []), skipped: load("asu-skipped", {}) };
let supabaseClient = null;
let currentUser = null;
let cloudSaveTimer = null;
let cloudBusy = false;

function load(key, fallback){ try{return JSON.parse(localStorage.getItem(key)) ?? fallback}catch{return fallback} }
function save(){
  localStorage.setItem("asu-tasks",JSON.stringify(state.tasks));
  localStorage.setItem("asu-subjects",JSON.stringify(state.subjects));
  localStorage.setItem("asu-known",JSON.stringify(state.known));
  localStorage.setItem("asu-skipped",JSON.stringify(state.skipped));
  scheduleCloudSave();
}
function localData(){return {tasks:state.tasks,subjects:state.subjects,known:state.known,skipped:state.skipped};}
function applyData(data){
  state.tasks=Array.isArray(data?.tasks)?data.tasks:[];
  state.subjects=Array.isArray(data?.subjects)?data.subjects:[];
  state.known=Array.isArray(data?.known)?data.known:[];
  state.skipped=data?.skipped&&typeof data.skipped==="object"?data.skipped:{};
  localStorage.setItem("asu-tasks",JSON.stringify(state.tasks));
  localStorage.setItem("asu-subjects",JSON.stringify(state.subjects));
  localStorage.setItem("asu-known",JSON.stringify(state.known));
  localStorage.setItem("asu-skipped",JSON.stringify(state.skipped));
  renderTasks();renderSubjects();renderDisciplineSelectors();renderKnown();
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
    merged={tasks:mergeById(local.tasks,cloud.tasks),subjects:mergeById(local.subjects,cloud.subjects),known:[...(cloud.known||[])],skipped:{...(cloud.skipped||{}),...(local.skipped||{})}};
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
    auth:{
      persistSession:true,
      autoRefreshToken:true,
      detectSessionInUrl:true,
      storage:window.localStorage,
      storageKey:"asu-planner-auth"
    }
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
function parseICSDate(value, params=""){
  const m=value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/);
  if(!m)return null;
  const [_,y,mo,d,h="0",mi="0",s="0",z]=m;
  if(z)return new Date(Date.UTC(+y,+mo-1,+d,+h,+mi,+s));
  // Local campus times are interpreted in the device's local timezone.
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
    if(key==="DTSTART")event.start=parseICSDate(line.slice(i+1),left);
    if(key==="DTEND")event.end=parseICSDate(line.slice(i+1),left);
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
function renderDateStrip(){
  const root=$("date-strip");root.innerHTML="";
  const today=new Date();today.setHours(0,0,0,0);
  for(let i=0;i<7;i++){
    const d=new Date(today);d.setDate(today.getDate()+i);
    const b=document.createElement("button");b.className="date-chip"+(dateKey(d)===state.selectedDate?" selected":"");
    b.innerHTML=`<span>${i===0?"сегодня":dayLabel(d)}</span><strong>${d.getDate()}</strong>`;
    b.addEventListener("click",()=>{state.selectedDate=dateKey(d);renderSchedule()});root.append(b);
  }
}
function weekBounds(date=new Date()){
  const start=new Date(date);start.setHours(0,0,0,0);const day=(start.getDay()+6)%7;start.setDate(start.getDate()-day);
  const end=new Date(start);end.setDate(start.getDate()+7);return {start,end};
}
function cleanDisciplineTitle(title){
  return (title||"")
    // убираем время в начале (11:20, 9:00, 13.20 и т.п.)
    .replace(/^\s*\d{1,2}[:.]\d{2}\s*/,"")
    // убираем тип занятия (лаб. / пр.з. / лекция и т.д.)
    .replace(/(?:^|\s)(?:лекция|лек\.?|лабораторная работа|лабораторное занятие|лабораторная|лабораторное|лаба|лаб\.?|практическое занятие|практика|пр\.?\s*з\.?|пр\.з\.)(?=\s|$)/gi," ")
    // убираем аудиторию в скобках и без: (225Л), 225Л, (327М)
    .replace(/\s*[\(\[]?\s*\d{2,4}\s*[А-ЯA-Zа-яa-z]?\s*[\)\]]?/g," ")
    .replace(/[()\[\]–—-]/g," ")
    .replace(/\s+/g," ")
    .trim();
}
function normalizeDiscipline(title){
  return cleanDisciplineTitle(title).toLocaleLowerCase("ru-RU");
}
function displayDiscipline(title){
  const cleaned=cleanDisciplineTitle(title);
  return cleaned || (title||"").replace(/\s+/g," ").trim();
}
function collectWeekDisciplines(){
  const {start,end}=weekBounds();const seen=new Map();
  state.events.filter(e=>e.start>=start&&e.start<end).forEach(e=>{
    const title=displayDiscipline(e.title);
    const key=normalizeDiscipline(e.title);
    if(key&&!seen.has(key))seen.set(key,title);
  });

  // Миграция: перечищаем старые «грязные» записи (время + аудитория в названии)
  const migrated=new Map();
  state.known.forEach(item=>{
    const key=normalizeDiscipline(item.title);
    const title=displayDiscipline(item.title);
    if(!key)return;
    if(!migrated.has(key))migrated.set(key,{key,title,manual:!!item.manual});
    else if(item.manual)migrated.get(key).manual=true;
  });
  // Добавляем новые из расписания (старые не удаляем — только кнопка «Очистить»)
  for(const [key,title] of seen){
    if(!migrated.has(key))migrated.set(key,{key,title});
  }
  state.known=[...migrated.values()];

  // Переносим отметки «не посещаю» на новые ключи
  const newSkipped={};
  Object.keys(state.skipped||{}).forEach(oldKey=>{
    if(!state.skipped[oldKey])return;
    const cleanKey=normalizeDiscipline(oldKey);
    if(cleanKey)newSkipped[cleanKey]=true;
  });
  state.skipped=newSkipped;

  save();renderDisciplineSelectors();renderKnown();
}
function renderDisciplineSelectors(){
  const options=state.known.slice().sort((a,b)=>a.title.localeCompare(b.title,"ru"));
  const task=$("task-subject"),session=$("subject-title");
  const taskValue=task.value,sessionValue=session.value;
  task.innerHTML='<option value="">Без дисциплины</option>';
  session.innerHTML='<option value="">Выбери дисциплину</option>';
  options.forEach(item=>{const a=document.createElement("option");a.value=item.key;a.textContent=item.title;task.append(a);const b=document.createElement("option");b.value=item.key;b.textContent=item.title;session.append(b)});
  task.value=options.some(x=>x.key===taskValue)?taskValue:"";session.value=options.some(x=>x.key===sessionValue)?sessionValue:"";
}
function renderKnown(){
  const root=$("known-disciplines");if(!root)return;root.innerHTML="";$("known-counter").textContent=state.known.length;
  if(!state.known.length){root.innerHTML='<div class="empty-state">Список пока пуст. Обнови расписание — дисциплины появятся здесь.</div>';return}
  state.known.slice().sort((a,b)=>a.title.localeCompare(b.title,"ru")).forEach(item=>{
    const row=document.createElement("label");row.className="known-row";
    const name=document.createElement("span");name.textContent=item.title;
    const check=document.createElement("input");check.type="checkbox";check.checked=!!state.skipped[item.key];check.addEventListener("change",()=>{state.skipped[item.key]=check.checked;save();renderSchedule()});
    const caption=document.createElement("small");caption.textContent="Не посещаю";
    const wrap=document.createElement("span");wrap.className="known-toggle";wrap.append(caption,check);row.append(name,wrap);root.append(row);
  });
}
function refreshKnownList(){state.known=[];state.skipped={};collectWeekDisciplines();renderSchedule();}
function lessonTypeLabel(title){
  const t=(title||"").toLowerCase();
  if(/\b(лаб|лабораторн)/.test(t))return "Лаб.";
  if(/\b(пр\.?\s*з|практик)/.test(t))return "Пр.";
  if(/\b(лек)/.test(t))return "Лек.";
  return "";
}
function renderSchedule(){
  renderDateStrip();
  const d=new Date(state.selectedDate+"T00:00:00");
  $("schedule-date-label").textContent=fullDate(d);
  const root=$("lessons");root.innerHTML="";
  const dayEvents=state.events.filter(e=>dateKey(e.start)===state.selectedDate && (!e.end||e.end>new Date())).sort((a,b)=>a.start-b.start);
  $("schedule-status").textContent=state.events.length?"Показываем актуальные занятия":"Расписание пока не загружено";
  if(!dayEvents.length){root.innerHTML='<div class="empty-state">На этот день занятий нет 🎉</div>';return}
  dayEvents.forEach(e=>{
    const card=document.createElement("article");const skipped=!!state.skipped[normalizeDiscipline(e.title)];
    card.className="lesson-card"+(e.start<=new Date()&&(!e.end||e.end>new Date())?" current":"")+(skipped?" skipped":"");
    const teacher=teacherFrom(e.description);
    const type=lessonTypeLabel(e.title);
    const cleanTitle=displayDiscipline(e.title)||e.title||"Без названия";
    const meta=[type,e.place,teacher].filter(Boolean).join(" · ");
    card.innerHTML=`<div class="lesson-time">${time(e.start)}<small>${time(e.end)||"—"}</small></div><div><div class="lesson-title"></div><div class="lesson-meta"></div></div>`;
    card.querySelector(".lesson-title").textContent=cleanTitle;
    card.querySelector(".lesson-meta").textContent=meta||"Кабинет и преподаватель не указаны";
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
  // 1) напрямую с АГУ (с российского IP; таймаут 4 сек)
  try{
    const r=await fetchWithTimeout(ASU_URL,4000);
    if(r.ok){const t=await r.text();if(t.includes("BEGIN:VCALENDAR")){raw=t;try{localStorage.setItem("asu-ics-cache",JSON.stringify({raw,at:Date.now()}))}catch{}}}
  }catch{}
  // 2) копия с Worker (таймаут 4 сек)
  if(!raw){
    try{
      const r=await fetchWithTimeout(ICS_URL,4000);
      if(r.ok){const t=await r.text();if(t.includes("BEGIN:VCALENDAR")){raw=t;note="Расписание с сервера (копия от "+new Date(Number(r.headers.get("X-Saved-At"))||Date.now()).toLocaleString("ru-RU")+").";try{localStorage.setItem("asu-ics-cache",JSON.stringify({raw,at:Date.now()}))}catch{}}}
    }catch{}
  }
  // 3) последняя копия в браузере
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
    $("lessons").innerHTML='<div class="empty-state">Нажми «Загрузить .ics» и выбери файл расписания, скачанный с сайта АГУ.</div>';
  }else{
    $("schedule-status").textContent="Не удалось обновить — оставлена предыдущая копия.";
  }
}
function renderTasks(){
  const root=$("tasks-list");root.innerHTML="";
  const sorted=[...state.tasks].sort((a,b)=>{
    if(a.done!==b.done)return a.done?1:-1;
    if(a.deadline&&b.deadline)return new Date(a.deadline)-new Date(b.deadline);
    if(a.deadline)return -1;if(b.deadline)return 1;return b.created-a.created;
  });
  $("task-counter").textContent=state.tasks.filter(t=>!t.done).length;
  if(!sorted.length){root.innerHTML='<div class="empty-state">Пока задач нет. Самое время выдохнуть.</div>';return}
  sorted.forEach(task=>{
    const card=document.createElement("article");card.className="task-card"+(task.done?" completed":"");
    const check=document.createElement("input");check.type="checkbox";check.className="task-check";check.checked=task.done;check.addEventListener("change",()=>{task.done=check.checked;save();renderTasks()});
    const content=document.createElement("div");content.className="task-content";
    const name=document.createElement("div");name.className="task-name";name.textContent=task.title;content.append(name);
    if(task.subjectKey){const sub=state.known.find(x=>x.key===task.subjectKey);if(sub){const label=document.createElement("div");label.className="task-detail";label.textContent=sub.title;content.append(label)}}
    if(task.deadline){const detail=document.createElement("div");detail.className="task-detail deadline";detail.textContent="До "+new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}).format(new Date(task.deadline));content.append(detail)}
    else{const detail=document.createElement("div");detail.className="task-detail";detail.textContent="Без срока";content.append(detail)}
    const del=document.createElement("button");del.className="delete-btn";del.textContent="×";del.setAttribute("aria-label","Удалить");del.addEventListener("click",()=>{state.tasks=state.tasks.filter(t=>t.id!==task.id);save();renderTasks()});
    card.append(check,content,del);root.append(card);
  });
}
function renderSubjects(){
  const root=$("subjects-list");root.innerHTML="";
  const remaining=state.subjects.filter(s=>s.status!=="Сдано").length;
  $("subject-counter").textContent=remaining+" / "+state.subjects.length;
  if(!state.subjects.length){root.innerHTML='<div class="empty-state">Добавь дисциплины, чтобы собрать план подготовки к сессии.</div>';return}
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
    tag.addEventListener("click",()=>{
      subject.status=done?"Не сдано":"Сдано";
      save();renderSubjects();
    });
    const name=document.createElement("div");name.className="subject-name";name.textContent=subject.title;
    const req=document.createElement("div");req.className="subject-detail";req.textContent=subject.requirements||"Требования не указаны";
    content.append(tag,name,req);
    const del=document.createElement("button");del.className="delete-btn";del.textContent="×";del.setAttribute("aria-label","Удалить");del.addEventListener("click",()=>{state.subjects=state.subjects.filter(s=>s.id!==subject.id);save();renderSubjects()});
    card.append(content,del);root.append(card);
  });
}
function showPage(name){
  document.querySelectorAll(".page").forEach(p=>p.classList.toggle("active",p.id===name+"-page"));
  document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.page===name));
  $("page-title").textContent={schedule:"Расписание",tasks:"Задания",session:"Сессия",settings:"Настройки"}[name];
  $("refresh-btn").classList.toggle("hidden",name!=="schedule");
}
document.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",()=>showPage(b.dataset.page)));
$("refresh-btn").addEventListener("click",refreshSchedule);
$("task-has-deadline").addEventListener("change",e=>$("deadline-wrap").classList.toggle("hidden",!e.target.checked));
$("task-form").addEventListener("submit",e=>{
  e.preventDefault();const title=$("task-title").value.trim();if(!title)return;
  const deadline=$("task-has-deadline").checked?$("task-deadline").value:"";
  if($("task-has-deadline").checked&&!deadline){$("task-deadline").focus();return}
  state.tasks.push({id:crypto.randomUUID(),title,deadline,subjectKey:$("task-subject").value,done:false,created:Date.now()});save();e.target.reset();$("deadline-wrap").classList.add("hidden");renderTasks();
});
$("subject-form").addEventListener("submit",e=>{
  e.preventDefault();const selected=state.known.find(x=>x.key===$("subject-title").value);if(!selected)return;state.subjects.push({id:crypto.randomUUID(),title:selected.title,subjectKey:selected.key,type:$("subject-type").value,status:$("subject-status").value,requirements:$("subject-requirements").value.trim()});save();e.target.reset();renderSubjects();
});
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
  state.known.push({key,title,manual:true});save();$("manual-discipline-name").value="";renderDisciplineSelectors();renderKnown();
});
$("export-data").addEventListener("click",()=>{
  const backup={version:1,createdAt:new Date().toISOString(),tasks:state.tasks,subjects:state.subjects,known:state.known,skipped:state.skipped};
  const blob=new Blob([JSON.stringify(backup,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="asu-planner-backup.json";a.click();URL.revokeObjectURL(url);
});
$("import-data").addEventListener("click",()=>$("backup-file").click());
$("backup-file").addEventListener("change",async e=>{
  const file=e.target.files[0];if(!file)return;
  try{const data=JSON.parse(await file.text());if(!Array.isArray(data.tasks)||!Array.isArray(data.subjects)||!Array.isArray(data.known))throw new Error("bad backup");
    state.tasks=data.tasks;state.subjects=data.subjects;state.known=data.known;state.skipped=data.skipped||{};save();renderTasks();renderSubjects();renderKnown();renderDisciplineSelectors();alert("Резервная копия восстановлена.");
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
renderTasks();renderSubjects();renderDisciplineSelectors();renderKnown();
// Сначала показываем сохранённую копию (работает и с VPN), потом пробуем обновить
loadCachedSchedule();
refreshSchedule();
initCloud();

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("./sw.js").catch(()=>{});
