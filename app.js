'use strict';
{
// ---------- Outils ----------
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const now=()=>new Date().toISOString();
const uid=p=>p+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const fmtDate=d=>new Date(d).toLocaleString('fr-FR',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const toast=m=>{const t=$('#toast');t.textContent=m;t.style.display='block';clearTimeout(t._h);t._h=setTimeout(()=>t.style.display='none',3500)};
const FAM={bio:['Biophonie (vivant)','var(--bio)'],geo:['Géophonie (eau, vent)','var(--geo)'],anth:['Empreinte humaine','var(--anth)'],traf:['Trafic','var(--traf)']};
const famColor=f=>(FAM[f]||FAM.bio)[1];

// ---------- Stockage (IndexedDB, dans le téléphone) ----------
let idb;
const openDB=()=>new Promise((ok,ko)=>{const r=indexedDB.open('carte-sonore',1);
  r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('lieux',{keyPath:'id'});d.createObjectStore('photos',{keyPath:'id'});d.createObjectStore('meta')};
  r.onsuccess=()=>ok(r.result);r.onerror=()=>ko(r.error)});
const tx=(store,mode,fn)=>new Promise((ok,ko)=>{const t=idb.transaction(store,mode);const s=t.objectStore(store);const res=fn(s);t.oncomplete=()=>ok(res&&'result' in res?res.result:res);t.onerror=()=>ko(t.error)});
const getAll=store=>tx(store,'readonly',s=>s.getAll());
const put=(store,v,k)=>tx(store,'readwrite',s=>k===undefined?s.put(v):s.put(v,k));
const get=(store,k)=>tx(store,'readonly',s=>s.get(k));
const del=(store,k)=>tx(store,'readwrite',s=>s.delete(k));

let lieux={},sel=null,view='carte',me=null,meAcc=null,heading=null,goal=null,placing=null,pendingPhoto=null,urls=[];
async function save(l){l.maj=now();lieux[l.id]=l;await put('lieux',l)}
const visibles=()=>Object.values(lieux).filter(l=>!l.supprime).sort((a,b)=>(a.num||999)-(b.num||999));

// ---------- Carte ----------
const map=L.map('map',{zoomSnap:.25,minZoom:13,maxZoom:20,attributionControl:true});
map.attributionControl.setPrefix('').addAttribution('© contributeurs OpenStreetMap, via Overture Maps');
let B={W:6.163,E:6.224,S:48.698,N:48.746};
map.fitBounds([[48.703,6.171],[48.7415,6.215]]);
const layer=L.layerGroup().addTo(map);
let meMk=null,meCircle=null,line=null,fitted=false;
async function loadBasemap(){try{B=await (await fetch('bounds.json')).json();const t=await (await fetch('map.svg')).text();
  const el=new DOMParser().parseFromString(t,'image/svg+xml').documentElement;
  L.svgOverlay(el,[[B.S,B.W],[B.N,B.E]],{interactive:false}).addTo(map).bringToBack();
  map.setMaxBounds([[B.S-.01,B.W-.02],[B.N+.01,B.E+.02]])}catch(e){toast('Fond de carte indisponible')}}
function pin(l){const fait=(l.visites||[]).length>0;return L.divIcon({className:'',html:`<div class="pin${l.approx?' approx':''}${sel===l.id?' sel':''}${fait?' fait':''}" style="background:${famColor(l.famille)}"><b>${esc(l.num)}</b></div>`,iconSize:[32,32],iconAnchor:[16,32]})}
function draw(){layer.clearLayers();for(const l of visibles()){if(l.lat==null)continue;L.marker([l.lat,l.lng],{icon:pin(l),title:l.nom,keyboard:true}).on('click',()=>openLieu(l.id)).addTo(layer)}}

// ---------- Position GPS ----------
const R=Math.PI/180;
function dist(a,b){const dl=(b[0]-a[0])*R,dn=(b[1]-a[1])*R,x=Math.sin(dl/2)**2+Math.cos(a[0]*R)*Math.cos(b[0]*R)*Math.sin(dn/2)**2;return 2*6371e3*Math.asin(Math.sqrt(x))}
function bearing(a,b){const y=Math.sin((b[1]-a[1])*R)*Math.cos(b[0]*R),x=Math.cos(a[0]*R)*Math.sin(b[0]*R)-Math.sin(a[0]*R)*Math.cos(b[0]*R)*Math.cos((b[1]-a[1])*R);return(Math.atan2(y,x)/R+360)%360}
const fmtD=m=>m<1000?Math.round(m)+' m':(m/1000).toFixed(1).replace('.',',')+' km';
const CARD=['N','NE','E','SE','S','SO','O','NO'];
let watchId=null;
let course=null,prev=null;
const meIcon=()=>L.divIcon({className:'',html:'<div class="me"><i class="cone" id="cone"></i><b></b></div>',iconSize:[44,44],iconAnchor:[22,22]});
function startWatch(){if(watchId!=null||!navigator.geolocation)return;
  watchId=navigator.geolocation.watchPosition(p=>{const c=p.coords;me=[c.latitude,c.longitude];meAcc=c.accuracy;
    if(c.heading!=null&&!isNaN(c.heading)&&(c.speed??0)>.6)course=c.heading;
    else if(prev&&dist(prev,me)>8){course=bearing(prev,me)}
    if(!prev||dist(prev,me)>8)prev=me;
    if(!meMk){meMk=L.marker(me,{icon:meIcon(),zIndexOffset:1000,interactive:false}).addTo(map);meCircle=L.circle(me,{radius:meAcc,weight:1,color:'#1a73e8',fillOpacity:.08,interactive:false}).addTo(map)}
    else{meMk.setLatLng(me);meCircle.setLatLng(me).setRadius(meAcc)}
    updCone();updNav()},e=>{if(e.code===1)toast('Position refusée : autorise la localisation pour ce site dans Safari');watchId=null},{enableHighAccuracy:true,maximumAge:2000})}
const dir=()=>heading!=null?heading:course;
function updCone(){const c=document.getElementById('cone');if(!c)return;const d=dir();c.style.display=d==null?'none':'block';if(d!=null)c.style.transform=`rotate(${d.toFixed(0)}deg)`}
function getPos(){return new Promise(ok=>{if(!navigator.geolocation)return ok(null);
  navigator.geolocation.getCurrentPosition(p=>ok({lat:p.coords.latitude,lng:p.coords.longitude,acc:Math.round(p.coords.accuracy)}),()=>ok(me?{lat:me[0],lng:me[1],acc:Math.round(meAcc||0)}:null),{enableHighAccuracy:true,timeout:15000,maximumAge:5000})})}
$('#moi').addEventListener('click',()=>{startWatch();if(me)map.setView(me,Math.max(map.getZoom(),17));else toast('Recherche de ta position…')});

// Boussole : oriente le triangle et la flèche dans le sens du téléphone
let compassOn=false;
function onOrient(e){let h=null;if(e.webkitCompassHeading!=null)h=e.webkitCompassHeading;else if(e.absolute&&e.alpha!=null)h=360-e.alpha;if(h==null)return;heading=(h+(screen.orientation?.angle||0))%360;updCone();updArrow()}
function startCompass(){if(compassOn)return;const go=()=>{compassOn=true;addEventListener('deviceorientationabsolute',onOrient);addEventListener('deviceorientation',onOrient)};
  try{if(typeof DeviceOrientationEvent!=='undefined'&&DeviceOrientationEvent.requestPermission){DeviceOrientationEvent.requestPermission().then(r=>r==='granted'?go():toast('Boussole refusée : la flèche suivra ta marche')).catch(()=>{})}else go()}catch{}}

// ---------- Y aller : bandeau de guidage sur la carte ----------
const bar=document.createElement('div');bar.id='gpsbar';bar.hidden=true;document.querySelector('main').appendChild(bar);
function startGo(id){startCompass();goal=id;fitted=false;startWatch();const l=lieux[id];side.classList.remove('open');sel=null;draw();
  bar.hidden=false;bar.innerHTML=`<svg class="arrow" viewBox="-42 -42 84 84" aria-hidden="true"><circle r="40" fill="var(--card)" stroke="var(--line)" stroke-width="2"/><g id="rose"><text y="-27" text-anchor="middle" font-size="12" font-weight="700" fill="#c0392b">N</text></g><path id="fleche" d="M0,-30 L16,20 L0,9 L-16,20Z" fill="#1a73e8"/></svg>
  <button class="info" data-a="fiche"><span class="dist" id="navD">…</span><span class="mute" id="navT">Recherche de ta position…</span><span class="nom">${esc(l.num)}. ${esc(l.nom)} · voir la fiche</span></button>
  <button class="x" data-a="stopgo" aria-label="Arrêter le guidage">×</button>`;
  if(!me)map.setView([l.lat,l.lng],17);updNav()}
function stopGo(){goal=null;bar.hidden=true;bar.innerHTML='';if(line){map.removeLayer(line);line=null}}
bar.addEventListener('click',e=>{const t=e.target.closest('[data-a]');if(!t)return;if(t.dataset.a==='stopgo')stopGo();else if(t.dataset.a==='fiche'&&goal)openLieu(goal)});
function updArrow(){const f=$('#fleche'),l=lieux[goal];if(!f||!l||!me)return;const b=bearing(me,[l.lat,l.lng]),h=dir();
  f.setAttribute('transform',`rotate(${(h==null?b:b-h).toFixed(0)})`);const r=$('#rose');if(r)r.setAttribute('transform',`rotate(${h==null?0:(-h).toFixed(0)})`)}
function updNav(){const l=lieux[goal];if(!l||!me)return;const t=[l.lat,l.lng],d=dist(me,t),b=bearing(me,t);
  if(line)line.setLatLngs([me,t]);else line=L.polyline([me,t],{color:'#1a73e8',weight:4,dashArray:'8 8',interactive:false}).addTo(map);
  const bb=L.latLngBounds([me,t]);const op=side.classList.contains('open'),narrow=innerWidth<=760;const top=bar.offsetHeight+30;
  const pad={paddingTopLeft:[30,top],paddingBottomRight:[op&&!narrow?430:30,op&&narrow?side.offsetHeight+30:40],maxZoom:18};
  if(!fitted||!map.getBounds().pad(-.08).contains(bb)){map.fitBounds(bb,pad);fitted=true}
  const D=$('#navD'),T=$('#navT');if(D){D.textContent=fmtD(d);T.textContent=d<25?'Tu y es ! Touche ici pour ouvrir la fiche':`à vol d'oiseau, vers le ${CARD[Math.round(b/45)%8]} · ~${Math.max(1,Math.round(d/75))} min · GPS ± ${Math.round(meAcc)} m`}
  updArrow()}

// ---------- Panneau ----------
const side=$('#side');
const IC={
 go:'<svg viewBox="0 0 24 24"><path d="M12 2 4 21l8-4 8 4z" fill="currentColor"/></svg>',
 here:'<svg viewBox="0 0 24 24"><path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" fill="currentColor"/></svg>',
 photo:'<svg viewBox="0 0 24 24"><path d="M9 3 7.2 5H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3zm3 14a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z" fill="currentColor"/></svg>',
 clock:'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v5l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
 ear:'<svg viewBox="0 0 24 24"><path d="M7 9a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-5 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M10 9a2 2 0 0 1 4 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'};
function openSide(h,full,head){side.innerHTML=(head||'<button class="close" aria-label="Fermer" data-a="close">×</button>')+'<div class="sbody">'+h+'</div>';side.classList.add('open');side.classList.toggle('full',!!full);side.scrollTop=0}
function closeSide(){side.classList.remove('open');sel=null;draw()}
function freeUrls(){urls.forEach(u=>URL.revokeObjectURL(u));urls=[]}
const head=(l,sub)=>`<div class="shead" style="--fc:${famColor(l.famille)}"><span class="grip"></span><button class="close" aria-label="Fermer" data-a="close">×</button>
  <div class="num">${esc(l.num)}</div><div><div class="fam">${esc((FAM[l.famille]||FAM.bio)[0])}${l.approx?' · position à vérifier':''}</div><h2>${esc(l.nom)}</h2>${sub?`<div class="sub">${sub}</div>`:''}</div></div>`;
const chip=(t,c)=>t?`<span class="chip${c?' '+c:''}">${esc(t)}</span>`:'';
async function openLieu(id){sel=id;const l=lieux[id];if(!l)return;draw();freeUrls();
  const photos=[];for(const pid of l.photos||[]){const p=await get('photos',pid);if(p){const u=URL.createObjectURL(p.blob);urls.push(u);photos.push(`<div class="ph"><img src="${u}" alt="Photo du lieu"><button class="del" data-a="delphoto" data-id="${esc(pid)}" aria-label="Supprimer la photo">✕</button></div>`)}}
  const nv=(l.visites||[]).length;
  const vis=(l.visites||[]).slice().reverse().map(v=>{const k=[v.geo&&'géo',v.bio&&'bio',v.anth&&'anthropo'].filter(Boolean).join(' · ');const vide=!v.meteo&&!v.vent&&!v.db&&!v.phrase&&!k;
    return `<button class="vcard" data-a="editvis" data-id="${esc(v.id)}"><div class="vtop"><b>${esc(fmtDate(v.at))}</b><span class="mute">${v.lat!=null?'GPS ± '+esc(v.acc)+' m':'sans GPS'}</span></div>
    <div class="chips">${chip(v.meteo)}${chip(v.vent&&'vent '+v.vent)}${chip(v.db&&v.db+' dB')}${chip(v.jour)}${chip(k,'k')}${v.calme?chip('calme '+v.calme+'/5'):''}${v.vivant?chip('vivant '+v.vivant+'/5'):''}</div>
    ${v.phrase?`<div class="phrase">« ${esc(v.phrase)} »</div>`:''}<div class="vlink">${vide?'Remplir la fiche':'Modifier la fiche'} ›</div></button>`}).join('');
  openSide(`
  <div class="actions">${l.lat!=null?`<button class="act main" data-a="go">${IC.go}<span>Y aller</span></button>`:`<button class="act main" data-a="gps">${IC.here}<span>Placer ici</span></button>`}
    <button class="act" data-a="here">${IC.here}<span>Je suis sur place</span></button><button class="act" data-a="photo">${IC.photo}<span>Photo</span></button></div>
  ${l.lat==null?'<p class="warnbox">Ce lieu n\'est pas encore placé sur la carte.</p>':''}
  <div class="info2"><div class="icard">${IC.clock}<div><small>Quand y aller</small>${esc(l.moments)||'<span class="mute">À préciser</span>'}</div></div>
  <div class="icard">${IC.ear}<div><small>Quoi chercher</small>${esc(l.technique)||'<span class="mute">À préciser</span>'}</div></div></div>
  <div id="photoPrev"></div>
  <h3>Photos <span class="count">${photos.length}</span></h3>${photos.length?`<div class="strip">${photos.join('')}</div>`:`<button class="empty" data-a="photo">${IC.photo}Ajouter une première photo</button>`}
  <h3>Visites <span class="count">${nv}</span></h3>${vis||'<p class="empty">Touche « Je suis sur place » en arrivant. L\'heure notée servira à retrouver tes fichiers du H5.</p>'}
  <h3>Notes</h3><textarea id="notes" rows="3" placeholder="Ce que tu entends, ce qui change… (enregistré automatiquement)">${esc(l.notes)}</textarea>
  <details class="reglages"><summary>Réglages du lieu</summary><div class="row"><button class="btn alt" data-a="gps">Placer à ma position</button><button class="btn alt" data-a="place">Placer sur la carte</button><button class="btn alt" data-a="editlieu">Modifier le nom, la famille…</button></div></details>`,false,head(l));
}

function editLieu(l){openSide(`
  <label>Nom<input id="eNom" value="${esc(l.nom)}" placeholder="Ex. : lavoir de la rue…"></label>
  <label>Famille</label><div class="seg wrap">${Object.entries(FAM).map(([k,v])=>`<label style="--fc:${v[1]}"><input type="radio" name="eFam" value="${k}"${k===l.famille?' checked':''}><span>${esc(v[0])}</span></label>`).join('')}</div>
  <label>Quand y aller<input id="eMom" value="${esc(l.moments)}" placeholder="Aube de mai, nuit d'été…"></label>
  <label>Quoi chercher<input id="eTech" value="${esc(l.technique)}" placeholder="Ce qui fait l'empreinte du lieu"></label>
  <div class="row"><button class="btn" data-a="savelieu">Enregistrer</button>${l._new?'':'<button class="btn warn" data-a="dellieu">Supprimer le lieu</button>'}</div>`,true,
  `<div class="shead plain"><button class="close" aria-label="Fermer" data-a="close">×</button><h2>${l._new?'Nouveau lieu':'Modifier le lieu'}</h2></div>`)}

const seg=(n,opts,val,cls)=>`<div class="seg${cls?' '+cls:''}">${opts.map(o=>{const[v,t]=Array.isArray(o)?o:[o,o];return `<label><input type="radio" name="v_${n}" value="${esc(v)}"${String(val??'')===String(v)?' checked':''}><span>${esc(t)}</span></label>`}).join('')}</div>`;
function editVisite(l,v){
  const k=(n,t,c)=>`<div class="kz${v[n]?' on':''}" style="--fc:${c}"><label class="ktog"><input type="checkbox" id="v_${n}"${v[n]?' checked':''}><span>${t}</span></label><input id="v_${n}T" value="${esc(v[n+'T'])}" placeholder="Quoi exactement ?"></div>`;
  openSide(`
  <section class="card"><h4>Conditions</h4>
  <label>Météo<input id="v_meteo" value="${esc(v.meteo)}" placeholder="Soleil, 8 °C"></label>
  <label>Vent</label>${seg('vent',['nul','faible','fort'],v.vent)}
  <label>Jour</label>${seg('jour',['semaine','dimanche','férié','vacances','neige'],v.jour,'wrap j')}
  <label>Niveau moyen (dB)<input id="v_db" inputmode="decimal" value="${esc(v.db)}" placeholder="Lu sur l'appli sonomètre"></label></section>
  <section class="card"><h4>Ce qu'on entend</h4>${k('geo','Géophonie · vent, eau, pluie','var(--geo)')}${k('bio','Biophonie · oiseaux, insectes','var(--bio)')}${k('anth','Anthropophonie · trafic, voix, cloches','var(--anth)')}</section>
  <section class="card"><h4>Lecture à la Schafer</h4><label>Tonalité, le fond permanent<input id="v_tonalite" value="${esc(v.tonalite)}"></label><label>Signaux, ce qui ressort<input id="v_signaux" value="${esc(v.signaux)}"></label><label>Empreinte, le son propre au lieu<input id="v_empreinte" value="${esc(v.empreinte)}"></label></section>
  <section class="card"><h4>Ressenti</h4><label>Calme</label>${seg('calme',[1,2,3,4,5],v.calme)}<label>Vivant</label>${seg('vivant',[1,2,3,4,5],v.vivant)}
  <label>Une phrase<textarea id="v_phrase" rows="2" placeholder="Ce que tu retiens de ce moment">${esc(v.phrase)}</textarea></label></section>
  <div class="row sticky"><button class="btn" data-a="savevis" data-id="${esc(v.id)}">Enregistrer la fiche</button><button class="btn alt" data-a="delvis" data-id="${esc(v.id)}">Supprimer</button></div>`,true,
  `<div class="shead" style="--fc:${famColor(l.famille)}"><button class="close" aria-label="Fermer" data-a="close">×</button><div class="num">${esc(l.num)}</div><div><div class="fam">${esc(l.nom)}</div><h2>Visite du ${esc(fmtDate(v.at))}</h2><div class="sub" id="vgps">${v.lat!=null?`GPS ${v.lat.toFixed(5)}, ${v.lng.toFixed(5)} · ± ${esc(v.acc)} m`:'Position GPS en cours…'}</div></div></div>`)}
const radio=n=>document.querySelector(`input[name="${n}"]:checked`)?.value||'';
function readVisite(v){for(const n of ['meteo','db','tonalite','signaux','empreinte','phrase'])v[n]=$('#v_'+n).value.trim();for(const n of ['vent','jour','calme','vivant'])v[n]=radio('v_'+n);for(const n of ['geo','bio','anth']){v[n]=$('#v_'+n).checked;v[n+'T']=$('#v_'+n+'T').value.trim()}v.maj=now();return v}
side.addEventListener('change',async e=>{const l=lieux[sel];
  if(e.target.id==='notes'&&l){l.notes=e.target.value;await save(l);toast('Notes enregistrées')}
  const kz=e.target.closest('.kz');if(kz&&e.target.type==='checkbox')kz.classList.toggle('on',e.target.checked)});

function showList(){const arr=visibles().map(l=>({l,d:me&&l.lat!=null?dist(me,[l.lat,l.lng]):null}));
  if(me)arr.sort((a,b)=>(a.d??1e9)-(b.d??1e9));
  openSide(`<h2>Les lieux</h2><p class="mute">${arr.length} lieux${me?', du plus proche au plus loin':''}. Pointillés : position à vérifier. Halo jaune : déjà visité.</p>
  <ul class="list">${arr.map(({l,d})=>`<li data-a="open" data-id="${esc(l.id)}"><i class="dot" style="background:${famColor(l.famille)}"></i><div style="flex:1"><b>${esc(l.num)}. ${esc(l.nom)}</b><div class="mute">${l.lat==null?'Pas encore placé · ':''}${(l.visites||[]).length} visite(s) · ${(l.photos||[]).length} photo(s)</div></div>${d!=null?`<span class="mute">${fmtD(d)}</span>`:''}</li>`).join('')}</ul>
  <div class="row"><button class="btn" data-a="new">Ajouter un lieu ici</button></div>`,true)}

// ---------- Envoi au Mac ----------
const b64=blob=>new Promise(ok=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.readAsDataURL(blob)});
async function showEnvoi(){const all=await getAll('photos'),sent=new Set((await get('meta','envoyees'))||[]),last=await get('meta','dernierEnvoi');
  const nv=all.filter(p=>!sent.has(p.id)).length,nvis=visibles().reduce((a,l)=>a+(l.visites||[]).length,0);
  openSide(`<h2>Envoyer au Mac</h2>
  <div class="stat"><div><b>${visibles().length}</b>lieux</div><div><b>${nvis}</b>visites</div><div><b>${all.length}</b>photos</div><div><b>${nv}</b>photos jamais envoyées</div></div>
  <p class="mute">${last?'Dernier envoi : '+esc(fmtDate(last)):'Aucun envoi pour l\'instant.'}</p>
  <p>Crée un fichier avec tes lieux, tes fiches et tes photos, puis choisis <b>AirDrop</b> et ton Mac. Le logiciel du Mac le rangera.</p>
  <label class="chk"><input type="checkbox" id="toutes">Inclure toutes les photos (sinon seulement les nouvelles)</label>
  <div class="row"><button class="btn big" data-a="export">Envoyer</button></div>
  <h3>Recevoir</h3><p class="mute">Pour restaurer une sauvegarde ou récupérer les données du Mac.</p>
  <div class="row"><button class="btn alt" data-a="import">Importer un fichier</button></div>
  <h3>Sécurité des données</h3><p class="mute" id="persist">Vérification…</p>`,true);
  try{const p=navigator.storage&&await navigator.storage.persist();$('#persist').textContent=p?'Les données sont protégées contre l\'effacement automatique de Safari.':'Safari peut effacer les données d\'une appli peu utilisée : envoie-les au Mac régulièrement.'}catch{$('#persist').textContent='Envoie tes données au Mac régulièrement.'}}
async function doExport(){const toutes=$('#toutes')?.checked;toast('Préparation du fichier…');
  const sent=new Set((await get('meta','envoyees'))||[]);const all=await getAll('photos');const ph=[];
  for(const p of all){if(!toutes&&sent.has(p.id))continue;ph.push({id:p.id,lieu:p.lieu,at:p.at,lat:p.lat,lng:p.lng,jpeg:await b64(p.blob)})}
  const data={format:'carte-sonore-malzeville',version:1,exporte:now(),lieux:Object.values(lieux),photos:ph};
  const d=new Date(),p2=n=>String(n).padStart(2,'0');
  const name=`carte-sonore-${d.getFullYear()}${p2(d.getMonth()+1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.json`;
  const file=new File([JSON.stringify(data)],name,{type:'application/json'});
  const done=async()=>{for(const x of ph)sent.add(x.id);await put('meta',[...sent],'envoyees');await put('meta',now(),'dernierEnvoi');showEnvoi()};
  if(navigator.canShare&&navigator.canShare({files:[file]})){try{await navigator.share({files:[file],title:name});await done();toast('Envoyé')}catch(e){if(e.name!=='AbortError')toast('Partage impossible : '+e.message)}}
  else{const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=name;document.body.appendChild(a);a.click();a.remove();await done();toast('Fichier enregistré : '+name)}}
async function doImport(file){try{const data=JSON.parse(await file.text());if(data.format!=='carte-sonore-malzeville')throw new Error('ce fichier ne vient pas de la carte sonore');
  let n=0,np=0;for(const l of data.lieux||[]){const cur=lieux[l.id];if(!cur||(l.maj||'')>(cur.maj||'')){lieux[l.id]=l;await put('lieux',l);n++}}
  for(const p of data.photos||[]){if(await get('photos',p.id))continue;const bin=Uint8Array.from(atob(p.jpeg),c=>c.charCodeAt(0));await put('photos',{id:p.id,lieu:p.lieu,at:p.at,lat:p.lat,lng:p.lng,blob:new Blob([bin],{type:'image/jpeg'})});np++}
  draw();toast(`${n} lieu(x) et ${np} photo(s) mis à jour`);showEnvoi()}catch(e){toast('Import impossible : '+e.message)}}

// ---------- Photo ----------
async function shrink(file){const img=await createImageBitmap(file).catch(()=>null);if(!img)return file;const s=Math.min(1,1600/Math.max(img.width,img.height));const c=document.createElement('canvas');c.width=Math.round(img.width*s);c.height=Math.round(img.height*s);c.getContext('2d').drawImage(img,0,0,c.width,c.height);return await new Promise(r=>c.toBlob(r,'image/jpeg',.82))}
$('#photoIn').addEventListener('change',e=>{const f=e.target.files[0];e.target.value='';if(!f)return;pendingPhoto=f;const u=URL.createObjectURL(f);urls.push(u);
  const box=$('#photoPrev');if(box){box.innerHTML=`<h3>Nouvelle photo</h3><img src="${u}" alt="Aperçu" style="width:100%;border-radius:10px"><div class="row"><button class="btn" data-a="okphoto">Valider et ajouter</button><button class="btn alt" data-a="nophoto">Annuler</button></div>`;box.scrollIntoView({behavior:'smooth'})}});

// ---------- Actions ----------
let tmpLieu=null;
side.addEventListener('click',async e=>{const t=e.target.closest('[data-a]');if(!t)return;const a=t.dataset.a,l=lieux[sel];
  const confirm2=()=>{if(t.classList.contains('sure'))return true;t.classList.add('sure');const old=t.textContent;t.textContent='Sûr ?';setTimeout(()=>{if(t.isConnected){t.classList.remove('sure');t.textContent=old}},4000);return false};
  switch(a){
  case 'close':if(e.target.closest('.shead')&&sel&&lieux[sel]&&side.querySelector('#v_meteo,#eNom')&&!lieux[sel]._new){openLieu(sel)}else setView('carte');break;
  case 'open':openLieu(t.dataset.id);break;
  case 'go':startGo(sel);break;
  case 'here':{const v={id:uid('v'),at:now()};l.visites=[...(l.visites||[]),v];await save(l);toast('Visite notée à '+new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}));
    editVisite(l,v);const p=await getPos();if(p){Object.assign(v,p);await save(l)}const g=$('#vgps');if(g)g.textContent=p?`GPS ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)} · ± ${p.acc} m`:'Pas de position GPS';break}
  case 'editvis':editVisite(l,l.visites.find(v=>v.id===t.dataset.id));break;
  case 'savevis':{const v=l.visites.find(v=>v.id===t.dataset.id);readVisite(v);await save(l);toast('Fiche enregistrée');openLieu(l.id);break}
  case 'delvis':if(!confirm2())return;l.visites=l.visites.filter(v=>v.id!==t.dataset.id);await save(l);openLieu(l.id);break;
  case 'photo':$('#photoIn').click();break;
  case 'okphoto':{if(!pendingPhoto)return;$('#photoPrev').innerHTML='<p class="mute">Enregistrement…</p>';const blob=await shrink(pendingPhoto);const id=uid('p');
    await put('photos',{id,lieu:l.id,at:now(),lat:me?.[0]??null,lng:me?.[1]??null,blob});l.photos=[...(l.photos||[]),id];await save(l);pendingPhoto=null;toast('Photo ajoutée');openLieu(l.id);break}
  case 'nophoto':pendingPhoto=null;$('#photoPrev').innerHTML='';break;
  case 'delphoto':if(!confirm2())return;await del('photos',t.dataset.id);l.photos=l.photos.filter(x=>x!==t.dataset.id);await save(l);toast('Photo supprimée');openLieu(l.id);break;
  case 'gps':{toast('Recherche de ta position…');const p=await getPos();if(!p){toast('Position introuvable : vérifie que la localisation est autorisée');return}
    Object.assign(l,{lat:+p.lat.toFixed(6),lng:+p.lng.toFixed(6),approx:false});await save(l);map.setView([l.lat,l.lng],18);draw();openLieu(l.id);toast(`Lieu placé (précision ± ${p.acc} m)`);break}
  case 'place':placing=sel;side.classList.remove('open');toast('Touche la carte à l\'endroit du lieu');break;
  case 'editlieu':editLieu(l);break;
  case 'savelieu':{const x=tmpLieu&&tmpLieu.id===sel?tmpLieu:l;x.nom=$('#eNom').value.trim()||'Lieu sans nom';x.famille=radio('eFam')||'bio';x.moments=$('#eMom').value;x.technique=$('#eTech').value;delete x._new;tmpLieu=null;await save(x);draw();openLieu(x.id);break}
  case 'dellieu':if(!confirm2())return;l.supprime=true;await save(l);toast('Lieu supprimé');closeSide();break;
  case 'new':{toast('Recherche de ta position…');const p=await getPos();const c=p?[p.lat,p.lng]:[map.getCenter().lat,map.getCenter().lng];
    const num=Math.max(0,...Object.values(lieux).map(x=>+x.num||0))+1;tmpLieu={id:uid('l'),num,nom:'',famille:'bio',lat:+c[0].toFixed(6),lng:+c[1].toFixed(6),approx:!p,moments:'',technique:'',notes:'',photos:[],visites:[],_new:true};
    lieux[tmpLieu.id]=tmpLieu;sel=tmpLieu.id;editLieu(tmpLieu);if(!p)toast('Pas de GPS : lieu placé au centre de la carte, à déplacer');break}
  case 'export':doExport();break;
  case 'import':$('#importIn').click();break}
});
$('#importIn').addEventListener('change',e=>{const f=e.target.files[0];e.target.value='';if(f)doImport(f)});
map.on('click',async e=>{if(!placing)return;const l=lieux[placing];placing=null;if(!l)return;Object.assign(l,{lat:+e.latlng.lat.toFixed(6),lng:+e.latlng.lng.toFixed(6),approx:false});await save(l);draw();openLieu(l.id);toast('Lieu placé')});

function setView(v){view=v;document.querySelectorAll('nav button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.v===v));
  if(tmpLieu&&tmpLieu._new){delete lieux[tmpLieu.id];tmpLieu=null}
  if(v==='carte')closeSide();else if(v==='lieux')showList();else if(v==='envoi')showEnvoi()}
document.querySelector('nav').addEventListener('click',e=>{const b=e.target.closest('button');if(b)setView(b.dataset.v)});

// ---------- Démarrage ----------
(async()=>{try{idb=await openDB()}catch{toast('Stockage indisponible : ouvre l\'appli dans Safari, hors navigation privée');return}
  loadBasemap();
  if(!(await get('meta','initialise'))){try{const seed=await (await fetch('lieux-depart.json')).json();for(const l of seed)await put('lieux',l);await put('meta',now(),'initialise')}catch{toast('Lieux de départ introuvables')}}
  for(const l of await getAll('lieux'))lieux[l.id]=l;draw();startWatch()})();
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
}
