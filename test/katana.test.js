import test,{after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'

const dir=await mkdtemp(join(tmpdir(),'inkfold-katana-'))
process.env.INKFOLD_CACHE=dir
const {createServer}=await import('../server.js')
const {pageList}=await import('../mangakatana.js')
const {source}=await import('../mirror.js')
const bytes=await readFile(join(source,'spread.webp'))
const original=globalThis.fetch
const server=createServer().listen(0,'127.0.0.1')
await once(server,'listening')
const get=path=>original('http://127.0.0.1:'+server.address().port+path,{
  redirect:'manual',headers:{cookie:'private=test',authorization:'private'}
})
after(async()=>{
  globalThis.fetch=original
  server.close()
  await rm(dir,{recursive:true,force:true})
})

const root='https://mangakatana.com'
const series=root+'/manga/solo-leveling.21708'
const title=root+'/manga/inu-yashiki.412'
const alternative=root+'/manga/kami-sama-ga-uso-o-tsuku.10951'
const chapter=series+'/c33'
const image=n=>'https://i1.mangakatana.com/test/'+n
const render=(link,urls,count=urls.length)=>'<link rel="canonical" href="'+link+'" />'+
  '<div id="page1" class="wrap_img" data-pages="'+count+'"></div>'+
  '<script>var extra=["x"];var pages=['+urls.map(url=>"'"+url+"'").join(',')+',];</script>'
const listed=(url,name,nums)=>'<link rel="canonical" href="'+url+'"/><h1 class="heading">'+name+'</h1>'+
  nums.map(n=>'<a href="'+url+'/c'+n+'">Chapter '+n+'</a>').join('')+
  '<a href="'+root+'/manga/other.2/c990">Other</a>'
const requests=[]
globalThis.fetch=async(input,options)=>{
  const u=new URL(input)
  requests.push({u,headers:new Headers(options.headers)})
  if(u.origin===root&&u.pathname==='/'){
    const q=u.searchParams.get('search')
    if(q==='Solo Leveling')return new Response('<h3 class="title"><a href="'+series+'">Solo Leveling</a></h3>')
    if(q==='Inu Yashiki')return Response.redirect(title)
    if(q==='Kamisama ga Uso wo Tsuku.')return Response.redirect(alternative)
    return Response.redirect('https://example.org/manga/no.21')
  }
  if(u.href===series)return new Response(listed(series,'Solo Leveling',['200','33','32.5','1']))
  if(u.href===title)return new Response(listed(title,'Inu Yashiki',['4','3','1']))
  if(u.href===alternative)return new Response(listed(alternative,'Kami-sama ga Uso o Tsuku.',['5','1'])+
    '<div class="alt_name">Kamisama ga Uso wo Tsuku. ; 神様がうそをつく。</div>')
  if(u.href===chapter)return new Response(render(chapter,Array.from({length:48},(_,i)=>image(i+1))))
  if(u.hostname==='i1.mangakatana.com')return new Response(bytes)
  if(u.origin==='https://api.mangadex.org')return Response.json({result:'ok',data:[],total:0})
  return new Response('No public release',{status:403})
}

test('Solo Leveling 33 serves all 48 pages in order from the local reader without writing files',async()=>{
  const book=await(await get('/manga/book/121496')).json()
  assert(book.B.nums.includes('33'))
  assert(book.B.nums.includes('32.5'))
  assert(!book.B.nums.includes('990'))
  const index=await(await get('/manga/pages/121496B/33')).json()
  assert.equal(index.source,'MangaKatana')
  assert.equal(index.urls.length,48)
  assert.doesNotMatch(JSON.stringify(index),/https?:|link/)
  for(const [i,url] of index.urls.entries()){
    assert.equal(url,'/local/page/121496B/33/'+(i+1))
    const response=await get(url)
    assert.equal(response.status,200)
    assert.equal(response.headers.get('cache-control'),'no-store')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes)
    assert.equal(requests.at(-1).u.href,image(i+1))
  }
  for(const {u,headers} of requests){
    assert(['mangakatana.com','i1.mangakatana.com','api.mangadex.org'].includes(u.hostname))
    assert(!headers.has('cookie'))
    assert(!headers.has('authorization'))
  }
  assert.deepEqual(await readdir(dir),[])
})
test('single exact result is handled internally, without following any other origin',async()=>{
  const b=await get('/manga/book/10000412')
  assert.equal(b.status,200)
  assert.equal(b.headers.get('location'),null)
  assert.deepEqual((await b.json()).B.nums,['1','3','4'])
  const failed=await get('/manga/book/10005358')
  assert.equal(failed.status,403)
  assert(!requests.some(r=>r.u.hostname==='example.org'))
})
test('incomplete lists, conflicting lists, other chapters, scripts and foreign media are rejected',()=>{
  const a=image(1),b=image(2)
  assert.deepEqual(pageList(render(chapter,[a,b]),chapter),[a,b])
  assert.equal(pageList(render(chapter,[a,b],3),chapter),undefined)
  assert.equal(pageList(render(chapter,[a,b])+render(chapter,[b,a]),chapter),undefined)
  assert.equal(pageList(render(chapter,[a,b]),series+'/c34'),undefined)
  assert.equal(pageList(render(chapter,[a,'https://example.com/2']),chapter),undefined)
  assert.equal(pageList(render(chapter,[a,b]).replace("'"+a+"'","functionCall()"),chapter),undefined)
})
test('an exact catalog alias can resolve a series without a provider ID',async()=>{
  const book=await(await get('/manga/book/7032167352041')).json()
  assert.equal(book.B.direct,'MangaKatana')
  assert.deepEqual(book.B.nums,['1','5'])
  assert.deepEqual(await readdir(dir),[])
})
