// Read public series and chapter pages only. No page scripts are executed.
import {books,imageUrl} from './mirror.js'
import {savedBook} from './saved.js'
import {setTimeout as wait} from 'node:timers/promises'

const origin='https://mangakatana.com'
const seriesPattern=/^https:\/\/mangakatana\.com\/manga\/[\w%-]+\.\d+$/
const seriesCache=new Map()
const searchURL=name=>origin+'/?'+new URLSearchParams({search:name,search_by:'book_name'})
let nextSearch=0

async function html(url,allowSeriesRedirect=false) {
  const response=await fetch(url,{
    headers:{'User-Agent':'InkfoldLocal/1.0',Accept:'text/html'},
    redirect:'manual',signal:AbortSignal.timeout(12000)
  })
  if(!response.ok){
    await response.body?.cancel()
    if(allowSeriesRedirect&&[301,302,303,307,308].includes(response.status)){
      const location=new URL(response.headers.get('location'),origin).href
      if(seriesPattern.test(location)){
        const page=await html(location)
        if(canonical(page)===location)return page
      }
    }
    throw Error('Public reader unavailable')
  }
  return response.text()
}

function title(text) {
  return text.trim().replaceAll('&amp;','&').replace(/&#0?39;|&apos;/g,"'")
    .replaceAll('&quot;','"').replace(/\s+/g,' ').normalize('NFC').toLowerCase()
}

function canonical(page) {
  return page.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i)?.[1]
}

function chapterNumbers(page,series) {
  const nums=new Set()
  for(const [,url,n] of page.matchAll(/href="([^"]+)\/c(\d+(?:\.\d+)?)"/g)){
    if(url===series)nums.add(n)
  }
  return [...nums].sort((a,b)=>Number(a)-Number(b))
}

async function resolve(id) {
  const cached=seriesCache.get(id)
  if(cached?.expires>Date.now())return cached
  const {name,aliases,provider}=books.get(id)
  const expected=new Set([name,...aliases].map(title))
  // A Japanese title with both English and romanized catalog entries is
  // often indexed under the romanized spelling.
  const alternate=aliases.find(a=>/^[\p{Script=Latin}\p{P}\d\s]+$/u.test(a)&&/[a-z]{3}/i.test(a)&&title(a)!==title(name))
  const romanized=provider==='K'&&alternate&&aliases.some(a=>/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(a))
  const primary=await search(romanized?alternate:name,expected)
  if(primary!==undefined)return primary
  // Some English listings use the romanized title. Try one catalog alias
  // only after an empty result, never after a denial or ambiguous result.
  if(alternate)return search(romanized?name:alternate,expected)
}

async function search(name,expected) {
  const now=Date.now(),start=Math.max(now,nextSearch)
  if(start-now>6000)return null
  nextSearch=start+3200
  if(start>now)await wait(start-now)
  const page=await html(searchURL(name),true)
  if(!page.trim())return null
  const expires=Date.now()+15*60*1000
  // A single search result can land on the series page directly.
  const url=canonical(page)
  if(seriesPattern.test(url)){
    const heading=page.match(/<h1 class="heading">([^<]+)<\/h1>/i)?.[1]
    const aliases=page.match(/<div class="alt_name">([^<]+)<\/div>/i)?.[1]?.split(/\s+;\s+/)||[]
    if(!heading||![heading,...aliases].some(label=>expected.has(title(label))))return
    return {url,expires,nums:chapterNumbers(page,url)}
  }
  const matches=new Set()
  for(const [,url,label] of page.matchAll(/<h3 class="title">\s*<a href="([^"]+)"[^>]*>([^<]+)<\/a>/gi)){
    if(seriesPattern.test(url)&&expected.has(title(label)))matches.add(url)
  }
  if(matches.size>1)return null
  if(!matches.size)return
  return {url:[...matches][0],expires}
}

function remember(id,series) {
  seriesCache.delete(id)
  seriesCache.set(id,series)
  if(seriesCache.size>32)seriesCache.delete(seriesCache.keys().next().value)
}

export async function katanaBook(id) {
  const series=await resolve(id)
  if(!series)return
  if(!series.nums){
    const page=await html(series.url)
    if(canonical(page)!==series.url)return
    series.nums=chapterNumbers(page,series.url)
  }
  if(!series.nums.length)return
  remember(id,series)
  return {id,B:{nums:series.nums,direct:'MangaKatana',language:'en'}}
}

// A page may include unrelated image arrays. Use only a complete, unambiguous
// list of literal image URLs matching the reader's declared page count.
export function pageList(page,link) {
  if(canonical(page)!==link)return
  const count=Number(page.match(/<div id="page1"[^>]*\bdata-pages="(\d+)"/i)?.[1])
  if(!count||count>2000)return
  let result
  for(const [,literal] of page.matchAll(/\bvar\s+\w+\s*=\s*\[([^\[\]]*)\]/g)){
    const values=literal.trim().replace(/,$/,'').split(',')
    if(values.length!==count)continue
    const urls=values.map(s=>s.trim().match(/^(['"])(https:\/\/[a-z0-9-]+\.mangakatana\.com\/[^'"\s\\?#]+)\1$/i)?.[2])
    if(urls.some(url=>!url||url.length>4096))continue
    for(const url of urls)imageUrl(url)
    if(result&&result.some((url,i)=>url!==urls[i]))return
    result=urls
  }
  return result
}

export async function katanaPages(id,n) {
  const saved=await savedBook(id)
  if(!saved?.B?.nums?.includes(n)){
    const live=await katanaBook(id)
    if(!live?.B.nums.includes(n))return
  }
  const series=await resolve(id)
  if(!series)return
  const link=series.url+'/c'+n
  const urls=pageList(await html(link),link)
  if(!urls)return
  remember(id,series)
  return {urls,source:'MangaKatana'}
}
