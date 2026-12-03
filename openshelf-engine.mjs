import fs from "node:fs/promises";

const CONFIG = {
  version: "5.0.0",
  input: "books.csv",
  outputs: { json: "results.json", csv: "results.csv", report: "coverage-report.md" },
  timeoutMs: 22000,
  retries: 3,
  // Independent source limits: Google Books is deliberately serialized.
  sourceConcurrency: {
    internet_archive: 2,
    open_library: 2,
    gutenberg: 1,
    google_books: 1,
    wikisource: 2
  },
  sourceDelayMs: {
    internet_archive: 350,
    open_library: 450,
    gutenberg: 900,
    google_books: 1800,
    wikisource: 500
  },
  perSourceLimit: 8
};

const SOURCES = ["internet_archive", "open_library", "gutenberg", "google_books", "wikisource"];
const REQUIRED = ["title","author","language","category","edition_year","source","identifier","source_url","edition_ok","rights_ok","terms_ok","browser_ok","pdfjs_ok","notes"];
const WIKISOURCE = {
  bn:"bn", en:"en", fr:"fr", es:"es", de:"de", it:"it", hi:"hi",
  ar:"ar", zh:"zh", ja:"ja", pt:"pt", ru:"ru", el:"el"
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => String(s ?? "").normalize("NFKC").toLocaleLowerCase()
  .replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const esc = s => `"${String(s ?? "").replace(/"/g, '""')}"`;
const params = o => {
  const p = new URLSearchParams();
  for (const [k,v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  return p.toString();
};

function parseCSV(input) {
  const rows=[]; let row=[], cell="", quoted=false;
  input=input.replace(/^\uFEFF/,"");
  for(let i=0;i<input.length;i++){
    const c=input[i], n=input[i+1];
    if(c==='"' && quoted && n==='"'){cell+='"';i++;}
    else if(c==='"') quoted=!quoted;
    else if(c==="," && !quoted){row.push(cell.trim());cell="";}
    else if((c==="\n"||c==="\r")&&!quoted){
      if(c==="\r"&&n==="\n")i++;
      row.push(cell.trim()); if(row.some(Boolean)) rows.push(row);
      row=[];cell="";
    } else cell+=c;
  }
  row.push(cell.trim()); if(row.some(Boolean)) rows.push(row);
  if(quoted) throw new Error("CSV contains an unclosed quote.");
  if(rows.length<2) throw new Error("books.csv has no book records.");
  const headers=rows[0].map(x=>x.toLowerCase());
  const missing=REQUIRED.filter(x=>!headers.includes(x));
  if(missing.length) throw new Error("Missing CSV columns: "+missing.join(", "));
  return rows.slice(1).map(values => Object.fromEntries(headers.map((h,i)=>[h,values[i]||""])))
    .filter(x=>x.title).map((b,i)=>({...b,book_id:b.book_id||`${b.language}-${i+1}`}));
}

async function requestJSON(url, source) {
  let lastError;
  for(let attempt=0;attempt<=CONFIG.retries;attempt++){
    try{
      const response=await fetch(url,{
        headers:{
          "User-Agent":"OpenShelf/5.0 (multilingual free-to-read discovery; contact: project repository)",
          "Accept":"application/json"
        },
        signal:AbortSignal.timeout(CONFIG.timeoutMs)
      });
      if(!response.ok){
        const error=new Error(`HTTP ${response.status}`);
        error.status=response.status;
        const retryAfter=response.headers.get("retry-after");
        error.retryMs=retryAfter ? (Number(retryAfter)*1000 || 0) : 0;
        if([408,429,500,502,503,504].includes(response.status) && attempt<CONFIG.retries){
          await sleep(Math.max(error.retryMs, 1500*(2**attempt)) + Math.floor(Math.random()*500));
          lastError=error; continue;
        }
        throw error;
      }
      return await response.json();
    }catch(error){
      lastError=error;
      if(error.status && ![408,429,500,502,503,504].includes(error.status)) break;
      if(attempt<CONFIG.retries) await sleep(1000*(2**attempt)+Math.floor(Math.random()*400));
    }
  }
  throw new Error(`${source}: ${lastError?.message || "request failed after retries"}`);
}

function candidate(source,title,author,identifier,url,extra={}) {
  return {
    source, title:String(title||""),
    author:Array.isArray(author)?author.join("; "):String(author||""),
    identifier:String(identifier||""), url:String(url||""), ...extra
  };
}

async function internetArchive(book) {
  const q = `title:(${book.title.replace(/[()"]/g," " )}) AND mediatype:texts`;
  const query=params({q,fl:"identifier,title,creator,year,collection,licenseurl",rows:CONFIG.perSourceLimit,output:"json"});
  const data=await requestJSON(`https://archive.org/advancedsearch.php?${query}`,"Internet Archive");
  return (data.response?.docs||[]).map(x=>candidate(
    "internet_archive",x.title,x.creator,x.identifier,
    `https://archive.org/details/${encodeURIComponent(x.identifier||"")}`,
    {year:x.year||"",collection:x.collection||[],license_url:x.licenseurl||"",access_evidence:"catalog_record_only"}
  ));
}
async function openLibrary(book) {
  const query=params({title:book.title,author:book.author,limit:CONFIG.perSourceLimit});
  const data=await requestJSON(`https://openlibrary.org/search.json?${query}`,"Open Library");
  return (data.docs||[]).map(x=>candidate(
    "open_library",x.title,x.author_name||[],x.key,`https://openlibrary.org${x.key||""}`,
    {first_publish_year:x.first_publish_year||null,edition_count:x.edition_count||0,
     isbn:x.isbn?.[0]||"",language_codes:x.language||[],access_evidence:"bibliographic_record_only"}
  ));
}
async function gutenberg(book) {
  const query=params({search:[book.title,book.author].filter(Boolean).join(" ")});
  const data=await requestJSON(`https://gutendex.com/books/?${query}`,"Gutendex");
  return (data.results||[]).slice(0,CONFIG.perSourceLimit).map(x=>{
    const formats=x.formats||{};
    const download=Object.entries(formats).find(([k,v])=>/text\/html|text\/plain|application\/pdf/i.test(k)&&v)?.[1]||"";
    return candidate("gutenberg",x.title,(x.authors||[]).map(a=>a.name),x.id,
      `https://www.gutenberg.org/ebooks/${x.id}`,
      {copyright:x.copyright,languages:x.languages||[],download_url:download,
       access_evidence:download?"provider_download_format_listed":"provider_record_only",
       provider_rights_statement:x.copyright===false?"provider_marks_not_copyrighted":"not_established"}
    );
  });
}
async function googleBooks(book) {
  const q=[`intitle:${book.title}`,book.author && book.author!=="Various authors"?`inauthor:${book.author}`:""].filter(Boolean).join(" ");
  const query=params({q,maxResults:CONFIG.perSourceLimit,printType:"books"});
  const data=await requestJSON(`https://www.googleapis.com/books/v1/volumes?${query}`,"Google Books");
  return (data.items||[]).map(x=>{
    const v=x.volumeInfo||{},a=x.accessInfo||{};
    return candidate("google_books",v.title,v.authors||[],x.id,v.infoLink||"",
      {published_date:v.publishedDate||"",page_count:v.pageCount||null,viewability:a.viewability||"",
       pdf_available:!!a.pdf?.isAvailable,epub_available:!!a.epub?.isAvailable,
       access_evidence:a.viewability==="ALL_PAGES"?"google_all_pages_signal":
         a.viewability==="PARTIAL"?"google_partial_preview":"metadata_or_no_viewability"});
  });
}
async function wikiSource(book) {
  const code=WIKISOURCE[book.language];
  if(!code) return [];
  const host=`${code}.wikisource.org`;
  const query=params({action:"query",list:"search",srsearch:`"${book.title}"`,srnamespace:0,srlimit:CONFIG.perSourceLimit,format:"json",origin:"*"});
  const data=await requestJSON(`https://${host}/w/api.php?${query}`,"Wikisource");
  return (data.query?.search||[]).map(x=>candidate(
    "wikisource",x.title,"",x.title,`https://${host}/wiki/${encodeURIComponent(x.title.replace(/ /g,"_"))}`,
    {snippet:x.snippet||"",access_evidence:"wikisource_public_page_signal"}
  ));
}
const SEARCH={internet_archive:internetArchive,open_library:openLibrary,gutenberg,google_books:googleBooks,wikisource:wikiSource};

function titleMatch(bookTitle,candidateTitle){
  const a=norm(bookTitle),b=norm(candidateTitle);
  if(!a||!b) return {kind:"none",score:0};
  if(a===b) return {kind:"exact",score:65};
  // Avoid declaring a match on one short shared word.
  const aa=new Set(a.split(" ")),bb=new Set(b.split(" "));
  const common=[...aa].filter(x=>bb.has(x));
  const overlap=common.length/Math.max(aa.size,bb.size);
  const containment=(a.includes(b)||b.includes(a)) && Math.min(a.length,b.length)/Math.max(a.length,b.length)>=0.78;
  if(containment || (overlap>=0.8 && Math.min(aa.size,bb.size)>=2)) return {kind:"close",score:42};
  if(overlap>=0.45) return {kind:"partial",score:18};
  return {kind:"none",score:0};
}
function authorMatch(bookAuthor,candidateAuthor){
  const a=norm(bookAuthor),b=norm(candidateAuthor);
  if(!a||!b||a==="various authors"||b==="") return {kind:"unknown",score:0};
  if(a===b) return {kind:"exact",score:30};
  const aa=new Set(a.split(" ")),bb=new Set(b.split(" "));
  const common=[...aa].filter(x=>bb.has(x));
  if(common.length>=2 || (common.length===1 && [...aa].some(x=>x.length>=7 && bb.has(x))))
    return {kind:"probable",score:18};
  return {kind:"different",score:-35};
}
function assess(book,item){
  const tm=titleMatch(book.title,item.title);
  const am=authorMatch(book.author,item.author);
  const score=tm.score+am.score;
  const quality=tm.kind==="exact" && am.kind==="exact" ? "strong" :
    (tm.kind==="exact" && am.kind==="probable") || (tm.kind==="close" && ["exact","probable"].includes(am.kind)) ? "possible" :
    score>0 ? "weak" : "reject";
  return {...item,match:{title:tm.kind,author:am.kind,score},quality,
    access_status:"not_independently_verified",
    rights_status:"not_verified",
    reader_approved:false};
}
function uniqueCandidates(items){
  const seen=new Set(),out=[];
  for(const item of items){
    const key=`${item.source}:${item.identifier||norm(item.title)+"|"+norm(item.author)}`;
    if(!seen.has(key)){seen.add(key);out.push(item);}
  }
  return out.sort((a,b)=>b.match.score-a.match.score);
}
async function runPool(items,limit,worker){
  const out=new Array(items.length);let cursor=0;
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
    while(true){
      const i=cursor++;if(i>=items.length)return;
      try{out[i]=await worker(items[i],i);}catch(e){out[i]={error:e.message};}
    }
  }));
  return out;
}
async function searchSourceForBooks(books,source){
  const fn=SEARCH[source],delay=CONFIG.sourceDelayMs[source];
  return runPool(books,CONFIG.sourceConcurrency[source],async(book,index)=>{
    if(index) await sleep(delay);
    try{return {book_id:book.book_id,source,status:"success",candidates:await fn(book)};}
    catch(error){return {book_id:book.book_id,source,status:"error",error:error.message,candidates:[]};}
  });
}

function classifyBook(candidates){
  const strong=candidates.filter(x=>x.quality==="strong").length;
  const possible=candidates.filter(x=>x.quality==="possible").length;
  const weak=candidates.filter(x=>x.quality==="weak").length;
  return {strong,possible,weak,status:strong?"strong_match":possible?"possible_match":weak?"weak_match":"no_match"};
}
function makeCSV(rows,columns){
  return "\uFEFF"+[columns.map(esc).join(","),...rows.map(r=>columns.map(c=>esc(r[c])).join(","))].join("\n");
}
async function main(){
  console.log(`OpenShelf Discovery & Verification Engine ${CONFIG.version}`);
  const books=parseCSV(await fs.readFile(CONFIG.input,"utf8"));
  console.log(`Loaded ${books.length} regression catalog records across ${new Set(books.map(x=>x.language)).size} languages.`);
  const allSourceResults=[];
  // Each source has its own controlled queue; sources run together, not as separate test projects.
  const sourceRuns=await Promise.all(SOURCES.map(async source=>{
    const rows=await searchSourceForBooks(books,source);
    allSourceResults.push(...rows);
    return rows;
  }));
  const byBook=new Map(books.map(b=>[b.book_id,[]]));
  for(const row of allSourceResults){
    if(row.status==="success") byBook.get(row.book_id).push(...row.candidates.map(c=>assess(books.find(b=>b.book_id===row.book_id),c)));
  }
  const results=books.map(book=>{
    const candidates=uniqueCandidates(byBook.get(book.book_id)||[]);
    const counts=classifyBook(candidates);
    const best=candidates.find(c=>c.quality!=="reject")||{};
    return {...book,...counts,candidate_count:candidates.length,
      candidate_counts:{strong:counts.strong,possible:counts.possible,weak:counts.weak},
      best_match_source:best.source||"",best_match_title:best.title||"",best_match_author:best.author||"",
      best_match_score:best.match?.score??"",best_match_url:best.url||"",
      source_results:allSourceResults.filter(x=>x.book_id===book.book_id).map(x=>({
        source:x.source,status:x.status,candidate_count:x.candidates?.length||0,error:x.error||""
      })),candidates};
  });
  const sourceSummary=Object.fromEntries(SOURCES.map(source=>{
    const rows=allSourceResults.filter(x=>x.source===source);
    return [source,{requests:rows.length,success:rows.filter(x=>x.status==="success").length,
      errors:rows.filter(x=>x.status==="error").length,
      candidates:rows.reduce((n,x)=>n+(x.candidates?.length||0),0)}];
  }));
  const summary={
    engine_version:CONFIG.version,total_catalog_records:books.length,
    language_count:new Set(books.map(x=>x.language)).size,
    books_with_any_match:results.filter(x=>x.candidate_counts.strong+x.candidate_counts.possible+x.candidate_counts.weak>0).length,
    strong_match_books:results.filter(x=>x.status==="strong_match").length,
    possible_match_books:results.filter(x=>x.status==="possible_match").length,
    weak_match_books:results.filter(x=>x.status==="weak_match").length,
    no_match_books:results.filter(x=>x.status==="no_match").length,
    candidate_records:results.reduce((n,x)=>n+x.candidate_count,0),
    source_summary:sourceSummary,
    access_independently_verified:0,rights_verified:0,reader_approved:0
  };
  const output={
    project:"OpenShelf",engine_version:CONFIG.version,generated_at:new Date().toISOString(),
    policy:{
      motto:"Every Book. Every Language. Free to Read.",
      principle:"Discovery, access evidence, copyright status, and redistribution permission are separate checks.",
      automatic_reader_approval:false
    },
    summary,results
  };
  await fs.writeFile(CONFIG.outputs.json,JSON.stringify(output,null,2),"utf8");
  const flat=[];
  for(const b of results){
    for(const c of b.candidates){
      flat.push({book_id:b.book_id,book_title:b.title,book_author:b.author,language:b.language,
        candidate_source:c.source,candidate_title:c.title,candidate_author:c.author,
        match_quality:c.quality,title_match:c.match.title,author_match:c.match.author,
        match_score:c.match.score,access_evidence:c.access_evidence||"",
        access_status:c.access_status,rights_status:c.rights_status,reader_approved:false,
        candidate_url:c.url,identifier:c.identifier});
    }
  }
  await fs.writeFile(CONFIG.outputs.csv,makeCSV(flat,[
    "book_id","book_title","book_author","language","candidate_source","candidate_title","candidate_author",
    "match_quality","title_match","author_match","match_score","access_evidence","access_status",
    "rights_status","reader_approved","candidate_url","identifier"
  ]),"utf8");
  const report=[
    "# OpenShelf Discovery & Verification Report","",
    `- Engine: ${CONFIG.version}`,`- Generated: ${output.generated_at}`,
    `- Regression catalog: ${summary.total_catalog_records} books`,
    `- Languages: ${summary.language_count}`,
    `- Books with any match: ${summary.books_with_any_match}`,
    `- Strong matches: ${summary.strong_match_books}`,
    `- Possible matches: ${summary.possible_match_books}`,
    `- Weak matches: ${summary.weak_match_books}`,
    `- No matches: ${summary.no_match_books}`,
    `- Candidate records: ${summary.candidate_records}`,"",
    "## Source health","",
    "| Source | Requests | Success | Errors | Candidates |",
    "|---|---:|---:|---:|---:|",
    ...SOURCES.map(s=>`| ${s} | ${sourceSummary[s].requests} | ${sourceSummary[s].success} | ${sourceSummary[s].errors} | ${sourceSummary[s].candidates} |`),
    "","## Access and rights gate","",
    "- Independently verified full-text access: 0",
    "- Rights verified: 0",
    "- Reader-approved records: 0",
    "- All discovered candidates remain unapproved until edition, actual full-text access, applicable territory, license, source terms, and redistribution permissions are reviewed.",
    "- A metadata record, preview, public scan, downloadable file, or source-level access flag is not legal clearance.",
    "","## Scope note","",
    "This run searches the supplied multilingual catalog against the configured public discovery APIs. It does not crawl every book ever published, and a missing match does not prove a book is unavailable. Add catalog records or invoke the same engine for a reader's query to expand discovery without creating separate language-specific test projects."
  ].join("\n");
  await fs.writeFile(CONFIG.outputs.report,report,"utf8");
  console.log(JSON.stringify(summary,null,2));
  console.log(`Created ${CONFIG.outputs.json}, ${CONFIG.outputs.csv}, ${CONFIG.outputs.report}`);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
