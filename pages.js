// GitHub Pages can serve the catalog without a running copy of the reader.
// Contact the local app only when the reader explicitly chooses to open it.
globalThis.inkfoldCatalog={
  chapterNumber(value){
    if(!/^\d{1,8}(?:\.\d{1,3})?$/.test(value))return ''
    // Fractional labels such as 315.10 can be distinct from 315.1.
    return value.replace(/^0+(?=\d)/,'').replace(/\.0+$/,'')
  },
  async load(){
    const response=await fetch('/inkfold/manga/catalog.json')
    if(!response.ok)throw Error('Catalog unavailable')
    return response.json()
  },
  details(book,number){
    for(const id of ['prev','next','chapter','source','zoom','progress','end','status'])$(id).hidden=true
    $('title').textContent=book.name
    const panel=document.createElement('article')
    panel.style.cssText='width:min(90%,580px);margin:32px auto;padding-bottom:32px;line-height:1.55;text-align:center;overflow-wrap:anywhere'
    panel.innerHTML=`
      <img alt="" style="width:min(190px,55%);margin:auto;border-radius:10px">
      <h1 style="font-size:28px;margin:20px 0 8px"></h1>
      <div class="credit"></div>
      <div class="tags" style="color:#d4d4d0"></div>
      <button class="again" style="margin:18px 0"></button>
      <div style="border-top:1px solid #ffffff30;padding-top:22px">
        <strong>Read in Inkfold on this device</strong>
        <p style="color:#d4d4d0;margin:8px auto 16px;max-width:44ch">This web catalog lists titles only. To read chapters, start Open Inkfold.command or run <code>npm start</code> in your Inkfold folder.</p>
        <label>Chapter <input style="font:inherit;width:6em;padding:6px;border-radius:6px;border:none;color:#191918;background:#fff" type="text" inputmode="decimal" maxlength="12"></label>
        <a style="display:inline-block;margin:8px;color:#ffaf91;text-underline-offset:4px" rel="noreferrer">Open local reader →</a>
      </div>`
    const node=sel=>panel.querySelector(sel)
    node('img').onerror=()=>node('img').hidden=true
    node('img').src=book.cover
    node('h1').textContent=book.name
    node('.credit').textContent=[book.kind,book.lang.toUpperCase(),book.status,book.ch&&'Listed through Ch. '+book.ch].filter(Boolean).join(' · ')
    node('.tags').textContent=book.tags.filter(t=>t!==book.kind).join(' · ')
    const button=node('button')
    function refresh(){
      button.textContent=fav[book.id]?'Remove from Saved':'Save title'
      button.setAttribute('aria-pressed',!!fav[book.id])
    }
    button.onclick=()=>{save(book.id);refresh()}
    refresh()
    const chapter=node('input'),link=node('a')
    chapter.value=this.chapterNumber(number)||'1'
    chapter.oninput=()=>{
      const n=this.chapterNumber(chapter.value)
      chapter.setAttribute('aria-invalid',!n)
      if(n)link.href='http://127.0.0.1:4177/manga#'+book.id+'/B/'+n
      else link.removeAttribute('href')
      link.textContent=n?'Open local reader →':'Enter a chapter number'
    }
    chapter.oninput()
    $('paper').replaceChildren(panel)
    scrollTo(0,0)
  }
}
