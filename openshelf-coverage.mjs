import fs from "node:fs/promises";

const CONFIG = {
  input: "books.csv",
  jsonOutput: "results.json",
  csvOutput: "results.csv",
  reportOutput: "coverage-report.md",
  version: "4.0.0",
  timeoutMs: 25000,
  retries: 2,
  concurrency: 3,
  perSourceLimit: 6
};

const WIKISOURCE = {
  bn:"bn", en:"en", fr:"fr", es:"es", de:"de", it:"it", hi:"hi",
  ar:"ar", zh:"zh", ja:"ja", pt:"pt", ru:"ru", el:"el", la:""
};
const SOURCES = ["internet_archive","open_library","gutenberg","google_books","wikisource"];
const REQUIRED = ["title","author","language","category","edition_year","source","identifier","source_url","edition_ok","rights_ok","terms_ok","browser_ok","pdfjs_ok","notes"];
const sleep = ms => new Promise(r=>setTimeout(r,ms));

function parseCSV(input) {
  const lines=[]; let row=[], cell="", quoted=false;
  input=input.replace(/^\uFEFF/,"");
  for(let i=0;i<input.length;i++){
    const c=input[i], n=input[i+1];
    if(c==='"' && quoted && n==='"'){cell+='"';i++;}
    else if(c==='"') quoted=!quoted;
    else if(c==="," && !quoted){row.push(cell.trim());cell="";}
    else if((c==="\n"||c==="\r")&&!quoted){
      if(c==="\r"&&n==="\n")i++;
      row.push(cell.trim()); if(row.some(x=>x))lines.push(row);
      row=[];cell="";
    } else cell+=c;
  }
  row.push(cell.trim()); if(row.some(x=>x))lines.push(row);
  if(quoted) throw new Error("CSV contains an unclosed quote.");
  if(lines.length<2) throw new Error("books.csv has no records.");
  const headers=lines[0].map(x=>x.toLowerCase());
  const missing=REQUIRED.filter(x=>!headers.includes(x));
  if(missing.length) throw new Error("Missing columns: "+missing.join(", "));
  return lines.slice(1).map(v=>Object.fromEntries(headers.map((h,i)=>[h,v[i]||""]))).filter(x=>x.title);
}
function norm(s=""){return String(s).normalize("NFKC").toLocaleLowerCase().replace(/[\u200B-\u200D\uFEFF]/g,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();}
function esc(s){return `"${String(s??"").replace(/"/g,'""')}"`;}
function urlParams(obj){const p=new URLSearchParams();for(const [k,v] of Object.entries(obj))if(v!==undefined&&v!==null&&v!=="")p.set(k,String(v));return p.toString();}

async function fetchJSON(url, source) {
  let last;
  for(let attempt=0;attempt<=CONFIG.retries;attempt++){
    try{
      const res=await fetch(url,{headers:{"User-Agent":"OpenShelf-Coverage/4.0 (free digital library research)"},signal:AbortSignal.timeout(CONFIG.timeoutMs)});
      if(!res.ok){
        const e=new Error(`HTTP ${res.status}`); e.status=res.status;
        const ra=Number(res.headers.get("retry-after")); e.wait=Number.isFinite(ra)&&ra>0?ra*1000:0;
        if([429,500,502,503,504].includes(res.status)&&attempt<CONFIG.retries){await sleep(e.wait||1800*(attempt+1));last=e;continue;}
        throw e;
      }
      return await res.json();
    }catch(e){
      last=e;
      if(e.status && ![429,500,502,503,504].includes(e.status))break;
      if(attempt<CONFIG.retries) await sleep(1200*(attempt+1));
    }
  }
  throw new Error(`${source}: ${last?.message||"request failed"}`);
}
function candidate(source,title,author,id,url,extra={}) {
  return {source,title:String(title||""),author:Array.isArray(author)?author.join("; "):String(author||""),identifier:String(id||""),url:String(url||""),...extra};
}
async function ia(b){
  const p=urlParams({q:`title:"${b.title.replace(/"/g,"")}" AND mediatype:texts`,fl:"identifier,title,creator,year,collection,licenseurl",rows:CONFIG.perSourceLimit,output:"json"});
  const d=await fetchJSON(`https://archive.org/advancedsearch.php?${p}`,"Internet Archive");
  return (d.response?.docs||[]).map(x=>candidate("internet_archive",x.title,x.creator,x.identifier,`https://archive.org/details/${encodeURIComponent(x.identifier||"")}`,{year:x.year||"",collection:x.collection||[],license_url:x.licenseurl||""}));
}
async function ol(b){
  const p=urlParams({title:b.title,author:b.author,limit:CONFIG.perSourceLimit});
  const d=await fetchJSON(`https://openlibrary.org/search.json?${p}`,"Open Library");
  return (d.docs||[]).map(x=>candidate("open_library",x.title,x.author_name||[],x.key,`https://openlibrary.org${x.key||""}`,{first_publish_year:x.first_publish_year||null,edition_count:x.edition_count||0,isbn:x.isbn?.[0]||"",language_codes:x.language||[]}));
}
async function gutenberg(b){
  const p=urlParams({search:[b.title,b.author].filter(Boolean).join(" ")});
  const d=await fetchJSON(`https://gutendex.com/books/?${p}`,"Gutendex");
  return (d.results||[]).slice(0,CONFIG.perSourceLimit).map(x=>{
    const fm=x.formats||{};
    return candidate("gutenberg",x.title,(x.authors||[]).map(a=>a.name),x.id,`https://www.gutenberg.org/ebooks/${x.id}`,{copyright:x.copyright,languages:x.languages||[],download_url:fm["text/html"]||fm["text/plain; charset=utf-8"]||fm["application/pdf"]||"",free_access_signal:x.copyright===false});
  });
}
async function google(b){
  const q=[`intitle:${b.title}`,b.author?`inauthor:${b.author}`:""].filter(Boolean).join(" ");
  const p=urlParams({q,maxResults:CONFIG.perSourceLimit,printType:"books"});
  const d=await fetchJSON(`https://www.googleapis.com/books/v1/volumes?${p}`,"Google Books");
  return (d.items||[]).map(x=>{
    const v=x.volumeInfo||{},a=x.accessInfo||{};
    return candidate("google_books",v.title,v.authors||[],x.id,v.infoLink||"",{published_date:v.publishedDate||"",page_count:v.pageCount||null,viewability:a.viewability||"",pdf_available:!!a.pdf?.isAvailable,free_access_signal:a.viewability==="ALL_PAGES"||a.pdf?.isAvailable===true});
  });
}
async function wiki(b){
  const code=WIKISOURCE[b.language];
  if(code===undefined) return [];
  const host=code?`${code}.wikisource.org`:"wikisource.org";
  const p=urlParams({action:"query",list:"search",srsearch:`intitle:"${b.title}"`,srnamespace:0,srwhat:"title",srlimit:CONFIG.perSourceLimit,format:"json",origin:"*"});
  const d=await fetchJSON(`https://${host}/w/api.php?${p}`,"Wikisource");
  return (d.query?.search||[]).map(x=>candidate("wikisource",x.title,"",x.title,`https://${host}/wiki/${encodeURIComponent(x.title.replace(/ /g,"_"))}`,{snippet:x.snippet||"",free_access_signal:true}));
}
const SEARCH={internet_archive:ia,open_library:ol,gutenberg,google_books:google,wikisource:wiki};

async function mapLimit(items,limit,fn){
  const out=new Array(items.length);let next=0;
  const workers=Array.from({length:Math.min(limit,items.length)},async()=>{
    while(true){const i=next++;if(i>=items.length)return;try{out[i]=await fn(items[i],i);}catch(e){out[i]={error:e.message};}}
  });
  await Promise.all(workers);return out;
}
function score(book,c){
  const bt=norm(book.title),ct=norm(c.title),ba=norm(book.author),ca=norm(c.author);
  let s=0,tm="none",am="unknown";
  if(bt&&ct===bt){s+=65;tm="exact";}
  else if(bt&&ct&&(ct.includes(bt)||bt.includes(ct))&&Math.min(bt.length,ct.length)/Math.max(bt.length,ct.length)>.62){s+=30;tm="partial";}
  if(ba&&ca){
    if(ca===ba||ca.includes(ba)||ba.includes(ca)){s+=25;am="match";}
    else am="different";
  }
  if(c.free_access_signal)s+=5;
  return {...c,score:s,title_match:tm,author_match:am,candidate_quality:s>=85&&am!=="different"?"strong":s>=35?"possible":"weak",rights_status:"needs_manual_verification",reader_approved:false};
}
function dedupe(candidates){
  const seen=new Set(),out=[];
  for(const c of candidates){
    const key=c.source+":"+((c.identifier||"").toLowerCase()||norm(c.title)+"|"+norm(c.author));
    if(!seen.has(key)){seen.add(key);out.push(c);}
  }
  return out.sort((a,b)=>b.score-a.score);
}
async function main(){
  console.log(`OpenShelf Integrated Coverage ${CONFIG.version}`);
  const books=parseCSV(await fs.readFile(CONFIG.input,"utf8"));
  console.log(`Loaded ${books.length} multilingual book test records.`);
  const tasks=books.flatMap((book,bi)=>SOURCES.map(source=>({book,bi,source})));
  const taskResults=await mapLimit(tasks,CONFIG.concurrency,async(t)=>{
    await sleep(100); // small stagger; bounded global concurrency
    try{return {bi:t.bi,source:t.source,status:"success",candidates:await SEARCH[t.source](t.book)};}
    catch(e){return {bi:t.bi,source:t.source,status:"error",error:e.message,candidates:[]};}
  });
  const results=books.map((book,i)=>{
    const sr=taskResults.filter(x=>x.bi===i);
    const candidates=dedupe(sr.flatMap(x=>x.candidates||[]).map(c=>score(book,c)));
    const strong=candidates.filter(x=>x.candidate_quality==="strong").length;
    const possible=candidates.filter(x=>x.candidate_quality==="possible").length;
    return {...book,coverage_status:strong?"strong_candidate":possible?"possible_candidate":candidates.length?"weak_candidate":"no_candidate",
      candidate_count:candidates.length,strong_match_count:strong,possible_match_count:possible,
      source_results:sr.map(x=>({source:x.source,status:x.status,candidate_count:x.candidates?.length||0,error:x.error||""})),candidates};
  });
  const summary={total_books:results.length,language_count:new Set(results.map(x=>x.language)).size,
    books_with_candidates:results.filter(x=>x.candidate_count).length,no_candidate:results.filter(x=>!x.candidate_count).length,
    total_candidates:results.reduce((n,x)=>n+x.candidate_count,0),
    source_totals:Object.fromEntries(SOURCES.map(s=>[s,taskResults.filter(x=>x.source===s).reduce((n,x)=>n+(x.candidates?.length||0),0)])),
    source_errors:Object.fromEntries(SOURCES.map(s=>[s,taskResults.filter(x=>x.source===s&&x.status==="error").length])),
    free_access_signals:results.reduce((n,b)=>n+b.candidates.filter(c=>c.free_access_signal).length,0),
    rights_verified:false,reader_approved:0};
  const output={project:"OpenShelf",version:CONFIG.version,generated_at:new Date().toISOString(),
    policy:"Free-to-Read priority; access signals are not legal clearance.",rights_verified:false,pdf_verified:false,summary,results};
  await fs.writeFile(CONFIG.jsonOutput,JSON.stringify(output,null,2),"utf8");
  const cols=[...REQUIRED,"coverage_status","candidate_count","strong_match_count","possible_match_count","best_match_source","best_match_title","best_match_author","best_match_score","best_match_url","free_access_signal_count","source_errors"];
  const csv=[cols.map(esc).join(",")];
  for(const b of results){
    const best=b.candidates[0]||{};
    csv.push([...REQUIRED.map(k=>b[k]||""),b.coverage_status,b.candidate_count,b.strong_match_count,b.possible_match_count,best.source||"",best.title||"",best.author||"",best.score??"",best.url||"",b.candidates.filter(c=>c.free_access_signal).length,b.source_results.filter(x=>x.status==="error").map(x=>`${x.source}:${x.error}`).join(" | ")].map(esc).join(","));
  }
  await fs.writeFile(CONFIG.csvOutput,"\uFEFF"+csv.join("\n"),"utf8");
  const md=[
    "# OpenShelf Integrated Coverage Report","",
    `- Generated: ${output.generated_at}`,`- Version: ${CONFIG.version}`,
    `- Books tested: ${summary.total_books}`,`- Languages: ${summary.language_count}`,
    `- Books with candidates: ${summary.books_with_candidates}`,`- No candidate: ${summary.no_candidate}`,
    `- Candidate records: ${summary.total_candidates}`,`- Free-access signals (not legal approval): ${summary.free_access_signals}`,
    "- Rights verified: NO","- Reader approved: 0","",
    "## Source summary","",
    "| Source | Candidates | Errors |","|---|---:|---:|",
    ...SOURCES.map(s=>`| ${s} | ${summary.source_totals[s]} | ${summary.source_errors[s]} |`),
    "","## Important","A free-access signal, public scan, API result, or downloadable file is not by itself proof of worldwide redistribution rights. All candidates remain `needs_manual_verification`; none is Reader-approved by this automated test.","",
    "## Per-language coverage","",
    ...[...new Set(results.map(x=>x.language))].sort().map(lang=>{const a=results.filter(x=>x.language===lang);return `- ${lang}: ${a.length} books, ${a.filter(x=>x.candidate_count).length} with candidates, ${a.filter(x=>!x.candidate_count).length} without candidates`;})
  ].join("\n");
  await fs.writeFile(CONFIG.reportOutput,md,"utf8");
  console.log(JSON.stringify(summary,null,2));
  console.log(`Created ${CONFIG.jsonOutput}, ${CONFIG.csvOutput}, ${CONFIG.reportOutput}`);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
