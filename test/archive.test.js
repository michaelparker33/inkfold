import test,{after} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdir,mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import vm from 'node:vm'
import {once} from 'node:events'

const temp=await mkdtemp(join(tmpdir(),'inkfold-archive-'))
process.env.INKFOLD_CACHE=join(temp,'cache')
const {createServer}=await import('../server.js')
const {parseName,room,download,transfer,availableJobs}=await import('../archive.js')
const {pagePath,manifestPath,write,read,source}=await import('../mirror.js')
const {inventory}=await import('../library.js')
const sample=await readFile(join(source,'spread.webp'))
const job=parseName('11B--3.json')
after(()=>rm(temp,{recursive:true,force:true}))

test('a clean checkout reports an empty library without creating a cache',async()=>{
  const {chapters,pages,covers,phase}=await inventory()
  assert.deepEqual({chapters,pages,covers,phase},{chapters:0,pages:0,covers:0,phase:'idle'})
  assert.deepEqual(await readdir(temp),[])
})
test('reserve and known chapter paths',()=>{
  assert.equal(room(50*1024**3),false)
  assert.equal(room(51*1024**3),true)
  assert.equal(parseName('11B--1.5.json').key,'11B/1.5')
  for(const s of ['11B--../../.json','11B--3.json.tmp','0B--1.json','11A--3.json'])assert.equal(parseName(s),undefined)
})
test('images require a valid source and response, and stop on rate limits',async()=>{
  await mkdir(process.env.INKFOLD_CACHE,{recursive:true})
  let calls=0
  const file=pagePath(job.key,1)
  const get=async()=>{calls++;return {code:429}}
  await assert.rejects(download('https://example.org/file',file,get))
  assert.equal(await download('https://i1.mangakatana.com/1.jpg',file,get),'HTTP 429')
  assert.equal(await download('https://i1.mangakatana.com/2.jpg',file,get),'source paused')
  assert.equal(calls,1)
  assert.equal(await download('https://i2.mangakatana.com/1.jpg',file,async()=>({code:200,bytes:Buffer.from('error')})),'invalid image')
  assert.equal(await read(file),undefined)
})
test('partial transfers stay queued and never publish an incomplete chapter',async()=>{
  await write(job.file,JSON.stringify(['https://i1.mangakatana.com/1.jpg','https://i1.mangakatana.com/2.jpg']))
  await write(pagePath(job.key,1),sample)
  await transfer(job)
  assert.equal(await read(manifestPath(job.key)),undefined)
  const partial=await inventory()
  assert.equal(partial.queued,1)
  assert.equal(partial.chapters,0)
  assert.equal((await availableJobs()).length,0)
  await write(job.file,JSON.stringify(['https://i2.mangakatana.com/1.jpg','https://i2.mangakatana.com/2.jpg']))
  assert.equal((await availableJobs()).length,1)
  await write(pagePath(job.key,2),sample)
  await transfer(job)
  assert.equal(await read(job.file),undefined)
  assert.deepEqual(JSON.parse(await read(manifestPath(job.key))),['/local/page/11B/3/1','/local/page/11B/3/2'])
  const ready=await inventory()
  assert.equal(ready.chapters,1)
  assert.equal(ready.pages,2)
  assert.equal(ready.queued,0)
  assert.deepEqual(ready.series.map(s=>s.nums),[['3']])
})
test('downloads page and reader serve local content without publishing the queue',async()=>{
  const server=createServer({offline:true}).listen(0,'127.0.0.1')
  await once(server,'listening')
  const get=p=>fetch('http://127.0.0.1:'+server.address().port+p)
  try{
    const page=await (await get('/downloads')).text()
    assert.match(page,/Ready to read/)
    new vm.Script(page.match(/<script>([\s\S]*?)<\/script>/)[1])
    const json=await (await get('/local/archive.json')).json()
    assert.doesNotMatch(JSON.stringify(json),/https:|\.incoming|\/Users\//)
    assert.equal(json.chapters,1)
    assert.equal((await get('/cache/.incoming/pages/11B--3.json')).status,404)
    const data=await (await get('/manga/pages/11B/3')).json()
    assert.equal(data.length,2)
    assert.deepEqual(Buffer.from(await(await get(data[0])).arrayBuffer()),sample)
  }finally{server.close()}
})

test('only authorized data rows with known books and supported images are staged',async()=>{
  const {spawnSync}=await import('node:child_process')
  const rows=[
    ['book/10024487',200,false,{B:{nums:['1','1.5']}}],
    ['pages/10024487B/1',200,false,['https://i1.mangakatana.com/example.jpg']],
    ['pages/10024487B/1.5',200,false,['/manga/sheet/example']],
    ['pages/10024487B/2',403,false,{}],
    ['pages/0B/2',200,false,[]],
    ['book/../outside',200,false,{}],
    ['book/10018416',200,true,{}]
  ]
  const res=spawnSync('python3',['ingest.py'],{input:JSON.stringify(rows),encoding:'utf8'})
  assert.equal(res.status,0,res.stderr)
  const report=JSON.parse(res.stdout)
  assert.equal(report.books,1)
  assert.equal(report.chapters,1)
  assert.equal(report.issues.length,5)
  assert.equal(JSON.parse(await read(parseName('10024487B--1.json').file)).length,1)
  assert.equal(await read(parseName('10024487B--1.5.json').file),undefined)
  assert.equal(await read(manifestPath('10024487B/1')),undefined)
  const plan=spawnSync(process.execPath,['plan.js','50'],{encoding:'utf8'})
  assert.equal(plan.status,0,plan.stderr)
  const pending=JSON.parse(plan.stdout)
  assert(!pending.includes('pages/10024487B/1'))
  assert(pending.includes('pages/10024487B/1.5'))
})

test('missing files make the index repairable, including for seeded titles with new metadata',async()=>{
  const {spawnSync}=await import('node:child_process')
  const {savedBook,completeIndex}=await import('../saved.js')
  await rm(pagePath(job.key,1))
  assert.equal(await completeIndex(job.key),undefined)
  assert.equal((await inventory()).chapters,0)
  const rows=[
    ['book/11',200,false,{B:{nums:['3','701']}}],
    ['pages/11B/3',200,false,['https://i2.mangakatana.com/1.jpg','https://i2.mangakatana.com/2.jpg']]
  ]
  const res=spawnSync('python3',['ingest.py'],{input:JSON.stringify(rows),encoding:'utf8'})
  assert.equal(res.status,0,res.stderr)
  assert.equal(JSON.parse(res.stdout).chapters,1)
  const book=await savedBook('11')
  assert(book.B.nums.includes('701'))
  assert.deepEqual(book.B.nums.slice(0,4),['1','2','3','4'])
  assert.deepEqual(book.B.nums.slice(-2),['700','701'])
  await write(pagePath(job.key,1),sample)
  await transfer(job)
  assert(await completeIndex(job.key))
  assert.equal(await read(job.file),undefined)
})
