const $=i=>document.getElementById(i),get=k=>JSON.parse(localStorage.getItem('inkfold-'+k)||'{}'),put=(k,o)=>localStorage.setItem('inkfold-'+k,JSON.stringify(o))
const webCatalog=globalThis.inkfoldCatalog
let data=[],mode='All',fav=get('saved'),mem=get('mem'),active,gen=0,scroll=0,reading=false
let selected=new Set(),offset=0,limit=36,last=[],busy,bookmap=new Map()
const find=id=>bookmap.get(String(id)),label=x=>x.name
const clean=t=>t.toLowerCase().normalize('NFKD').replace(/[\p{P}\p{M}\s]/gu,'')
const esc=t=>String(t).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const num=n=>n.toLocaleString('en-US')
function filter(m){mode=m;offset=0;$('q').value='';selected.clear();$('state').value=$('lang').value='';draw()}
function page(d){offset+=d*limit;draw();$('heading').scrollIntoView({block:'start'})}
function draw(){
 $('heading').textContent=mode=='Saved'?'Saved':mode=='Recent'?'Reading history':'The collection'
 for(let [id,v] of [['saved','Saved'],['recent','Recent'],['browse','All']])$(id).classList.toggle('current',v=='All'?!['Recent','Saved'].includes(mode):mode==v)
 $('tabs').innerHTML=['All','Manga','Manhwa','Manhua'].map(m=>'<button class="chip '+(mode==m?'on':'')+'" data-mode="'+m+'">'+m+'</button>').join('')
 const term=clean($('q').value),sort=$('order').value,status=$('state').value
 const language=$('lang').value,chosen=[...selected];const list=data.filter(x=>(!language||x.lang===language)&&(!term||x.key.includes(term))&&(!status||x.status===status)&&(mode=='All'||(mode=='Saved'?fav[x.id]:mode=='Recent'?mem[x.id]:mode==x.kind))&&chosen.every(g=>x.tags.includes(g)))
 const alpha=(a,b)=>a.name.localeCompare(b.name,'en')
 if(mode=='Recent')list.sort((a,b)=>mem[b.id].time-mem[a.id].time)
 else if(sort==='az')list.sort(alpha)
 else if(sort==='za')list.sort((a,b)=>alpha(b,a))
 else if(sort==='ch')list.sort((a,b)=>(+b.ch||0)-(+a.ch||0))
 $('order').disabled=mode=='Recent'
 if(offset>=list.length)offset=Math.max(0,Math.floor((list.length-1)/limit)*limit)
 $('count').textContent=num(list.length)+' titles'
 $('glabel').textContent=selected.size?'Genres · '+selected.size:'Genres'
 $('glabel').classList.toggle('on',!!selected.size)
 $('chips').replaceChildren()
 for(let g of selected){const b=document.createElement('button');b.className='chip';b.textContent=g+' ×';b.onclick=()=>{selected.delete(g);offset=0;draw()};$('chips').append(b)}
 for(let cb of $('genrelist').querySelectorAll('input'))cb.checked=selected.has(cb.value)
 $('clear').hidden=!selected.size&&!term&&!language&&!status&&mode=='All'&&sort==='popular'
 $('note').hidden=sort!=='popular'||mode==='Recent'
 $('range').textContent=list.length?(offset+1).toLocaleString('en-US')+' – '+num(Math.min(offset+limit,list.length))+' of '+num(list.length):''
 $('older').disabled=offset===0;$('newer').disabled=offset+limit>=list.length
 $('pager').hidden=list.length<=limit
 $('grid').innerHTML=list.slice(offset,offset+limit).map(x=>'<div class="card"><button class="pick" onclick="openBook('+x.id+')"><span class="cover"><img loading="lazy" decoding="async" alt="'+esc(x.name)+'" src="'+esc(x.cover)+'" onerror="this.parentNode.classList.add(\'noimage\');this.parentNode.dataset.name=this.alt;this.remove()"></span><strong>'+esc(x.name)+'</strong><small>'+(mem[x.id]?'Continue · Ch. '+mem[x.id].n:x.kind+(x.provider?' · '+esc(x.lang.toUpperCase())+' · '+x.provider:'')+(sort==='popular'&&x.pop?' · '+num(x.pop)+' lists':x.ch?' · Ch. '+x.ch:''))+'</small></button><button aria-label="Save '+esc(x.name)+'" aria-pressed="'+!!fav[x.id]+'" class="save '+(fav[x.id]?'yes':'')+'" onclick="save('+x.id+')"><svg width="16" height="19" viewBox="0 0 16 19"><path d="M2 2H14V17L8 13L2 17Z" stroke="white" fill="'+(fav[x.id]?'white':'none')+'" stroke-width="1.6"/></svg></button></div>').join('')||'<p class="empty">No matching titles. Try a different name or clear the filters.</p>'
}
$('tabs').onclick=e=>{if(e.target.dataset.mode){mode=e.target.dataset.mode;offset=0;draw()}}
$('clear').onclick=()=>{$('order').value='popular';filter('All')}
$('lang').onchange=$('state').onchange=$('order').onchange=()=>{offset=0;draw()}
$('genrelist').onchange=e=>{let c=e.target;if(c.checked)selected.add(c.value);else selected.delete(c.value);offset=0;draw()}
$('resetGenres').onclick=()=>{selected.clear();offset=0;draw()}
document.addEventListener('click',e=>{if(!e.target.closest('details'))$('genres').open=false})
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('genres').open=false})
function save(i){fav[i]=!fav[i];put('saved',fav);draw()}
function openBook(i){scroll=scrollY;let m=mem[i];location.hash=i+'/'+(m?.s||'B')+'/'+(m?.n||'1')}
function move(n,s=$('source').value){location.replace('#'+active.id+'/'+s+'/'+n)}
function step(d){if(!active?.[$('source').value])return;let a=active[$('source').value].nums,v=a[a.indexOf($('chapter').value)+d];if(v)move(v)}
$('q').oninput=()=>{offset=0;draw()};$('back').onclick=()=>location.replace('#');$('prev').onclick=()=>step(-1);$('next').onclick=$('more').onclick=()=>step(1)
$('zoom').onclick=()=>$('reader').classList.toggle('wide')
$('chapter').onchange=()=>move($('chapter').value)
function remember(){
 if(!active || !reading || $('reader').hidden)return
 mem[active.id]={n:$('chapter').value,s:$('source').value,time:Date.now(),y:scrollY}
 put('mem',mem)
}
async function requestData(path){
 try{
  const response=await fetch(path)
  return response.ok ? await response.json() : null
 }catch{return null}
}
function unavailable(message){
 const retry=document.createElement('button')
 retry.className='again'
 retry.textContent='Try again'
 retry.onclick=route
 $('status').replaceChildren(message+' ',retry)
}
window.addEventListener('pagehide',remember);let timer;window.onscroll=()=>{clearTimeout(timer);timer=setTimeout(remember,150)}
window.addEventListener('keydown',e=>{if(!active||e.target.tagName==='SELECT')return;if(e.key==='Escape')$('back').click();if(e.key==='ArrowRight')step(1);if(e.key==='ArrowLeft')step(-1)})
async function route(){
 const g=++gen;clearTimeout(timer);let [id,s='B',n='1']=location.hash.slice(1).split('/');active=find(id)
 // Only record history once this route has displayed a page.
 reading=false
 $('home').hidden=!!active;$('reader').hidden=!active
 if(!active){draw();scrollTo(0,scroll);return}
 if(webCatalog)return webCatalog.details(active,n)
 let x=active
 if(!x.checked||Date.now()-x.checked>300000){
 $('title').textContent=x.name
 $('paper').replaceChildren()
 $('chapter').replaceChildren()
 $('source').replaceChildren()
 $('progress').value=0
 $('status').textContent='Loading chapters…'
 $('end').hidden=true
 for(let k of ['chapter','source','prev','next'])$(k).disabled=true
 scrollTo(0,0)
 const details=await requestData('/manga/book/'+x.id)
 if(g!==gen)return
 if(details?.B?.nums?.length)Object.assign(x,details,{checked:Date.now()})
 if(!x.B?.nums?.length)return unavailable('Chapter list unavailable.')
 }
 $('chapter').disabled=false
 // Legacy embedded-reader bookmarks use the same chapter in the native reader.
 s='B'
 if(!/^\d+(?:\.\d+)?$/.test(n)||n==='1'&&!x.B.nums.includes('1'))n=x.B.nums[0]
 if(!x.B.nums.includes(n))x.B.nums=[...x.B.nums,n].sort((a,b)=>Number(a)-Number(b))
 const m=mem[id],y=m?.s==s&&m.n==n?m.y:0
 const provider=x.B.direct||x.provider||'MangaKatana'
 $('title').textContent=label(x);$('paper').replaceChildren();scrollTo(0,0)
 $('source').replaceChildren(new Option(provider,'B'))
 $('source').disabled=true
 let a=x[s].nums;$('chapter').replaceChildren(...a.map(v=>new Option(x[s].labels?.[v]||'Ch. '+v,v)));$('chapter').value=n
 $('prev').disabled=a[0]==n;$('next').disabled=$('more').disabled=a.at(-1)==n
 $('status').textContent='Opening chapter…';$('progress').value=0;$('end').hidden=true
 let urls=await requestData('/manga/pages/'+id+s+'/'+n)
 if(g!==gen)return
 if(!(Array.isArray(urls)?urls:urls?.urls)?.length)return unavailable('This chapter isn’t available here.')
 if(!Array.isArray(urls)){
 const source=urls.source||provider
 $('source').selectedOptions[0].textContent=source
 const credit=document.createElement('div')
 credit.className='credit'
 credit.textContent=[source,(x.B.language||x.lang).toUpperCase(),urls.by].filter(Boolean).join(' · ')
 $('paper').append(credit)
 urls=urls.urls
 }
 let idx=0,ok=0,fail=0,restored=false
 const imgs=urls.map((u,i)=>{const el=new Image();el.alt='Page '+(i+1);el.decoding='async';el.style.aspectRatio='auto 2 / 3';$('paper').append(el);return el})
 async function worker(){
 while(idx<urls.length&&g==gen){
 let i=idx++,el=imgs[i];el.src=urls[i]
 try{await el.decode();if(el.naturalWidth<160)throw Error();ok++}catch{fail++;el.className='problem';el.alt='Page '+(i+1)+' unavailable'}
 if(g!=gen)return
 $('progress').value=(ok+fail)/urls.length;$('status').textContent=ok+' / '+urls.length+' pages loaded'+(fail?' · '+fail+' unavailable':'')
 if(!ok&&fail>=4)idx=urls.length
 if(ok&&!reading){reading=true;if(!y)remember()}
 if(!restored&&y&&scrollY<30&&imgs.slice(0,Math.min(idx,imgs.length)).filter(e=>e.naturalWidth).reduce((a,e)=>a+e.clientHeight,0)>y+innerHeight){restored=true;scrollTo(0,y)}
 }}
 await Promise.all(Array.from({length:4},worker));if(g!=gen)return
 if(fail){
 if(!ok){
 $('paper').replaceChildren()
 unavailable('Couldn’t load this chapter.')
 }else{
 $('status').textContent=ok+' / '+urls.length+' pages loaded · '
 const b=document.createElement('button');b.className='again';b.textContent='Retry';b.onclick=route;$('status').append(b)
 }
 }
 $('end').hidden=!ok;if(!restored&&y&&scrollY<30)scrollTo(0,y);if(ok)remember()
}
async function init(){
 const [seeds,db]=webCatalog ? [[],await webCatalog.load()] : await Promise.all(['/manga/library','/manga/catalog'].map(async url=>(await fetch(url)).json()))
 const seed=new Map(seeds.map(x=>[x.id,x]))
 const genres=new Set()
 data=db.map(([id,name,path,tags,kind,status,ch,pop,aka,provider,lang='en'])=>{
 for(let t of tags)if(!['Manga','Manhwa','Manhua'].includes(t))genres.add(t)
 const item=seed.get(id)||{}
 const x={...item,id,name,lang,provider:provider==='D'?'MangaDex':provider==='K'?'Auto':'',cover:webCatalog?path:'/local/cover/'+id,tags,kind,status,ch:item.B?.nums.at(-1)||ch,pop,key:clean([name,...aka,id=='11'?'наруто':id=='13'?'ван пис':''].join('|'))}
 bookmap.set(id,x);return x})
 for(const l of [...new Set(data.map(x=>x.lang))].sort())if(l!=='en')$('lang').add(new Option(l.toUpperCase(),l))
 for(let state of ['Hiatus','Cancelled'])$('state').add(new Option(state,state))
 for(let name of Array.from(genres).sort()){const label=document.createElement('label'),c=document.createElement('input');c.type='checkbox';c.value=name;label.append(c,document.createTextNode(name));$('genrelist').append(label)}
 $('books').innerHTML=Array.from({length:26},(_,i)=>'<b style="--x:'+(26+i*41%73)+'%;--y:'+(i*47%103)+'%;--d:'+(3+i%5*.6)+'s;--t:-'+(i*.67)+'s"></b>').join('')
 $('start').onclick=()=>$('heading').scrollIntoView({
   block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'
 })
 window.onhashchange=route
 route()
}
init().catch(()=>$('grid').textContent='Could not load the library. Reload to try again.')
