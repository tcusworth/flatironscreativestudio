const reply=(statusCode,status)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify({status})});
export async function handler(event){
  if(event.httpMethod!=='POST')return reply(405,'post-required');
  const h=event.headers||{};
  if(!['https://flatironscreativestudio.com','https://www.flatironscreativestudio.com'].includes(h.origin)||!h['content-type']?.startsWith('application/json'))return reply(403,'invalid');
  if(!event.body||event.body.length>2500)return reply(400,'invalid');
  let p;
  try{p=JSON.parse(event.body)}catch{return reply(400,'invalid')}
  if(!p||p.website||p.request!==true||typeof p.email!=='string'||!/^[^\s@<>]{1,64}@[^\s@<>]+\.[^\s@<>]+$/.test(p.email)||p.email.length>254||
     ![p.name,p.company].every(v=>typeof v==='string'&&v.length<=80&&!/[<>\x00-\x1f]/.test(v))||
     !Array.isArray(p.scores)||p.scores.length!==4||!p.scores.every(n=>Number.isInteger(n)&&n>=-1&&n<=4)||
     typeof p.id!=='string'||!/^firm-[a-f0-9-]{36}$/.test(p.id))return reply(400,'invalid');
  const key=process.env.FCS_CRM_LEADS_KEY;
  if(!key)return reply(503,'manual');
  const body={email:p.email,source:'report_download',reportName:'Professional firm workflow check',submissionId:p.id,
    ...(p.name?{fullName:p.name}:{}),...(p.company?{company:p.company}:{}),
    consent:false,consentText:'One requested report only. No marketing opt-in.',
    note:{title:'Flatirons workflow report requested',body:['Admin','Software costs','Client follow-up','AI review'].map((s,i)=>s+' '+(p.scores[i]<0?'unknown':p.scores[i]+'/4')).join(', ')+' — Trevor to review before sending.'}};
  try{
    const r=await fetch('https://clientrecordcrm.com/api/v1/contacts/upsert',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(4500)});
    if(r.ok&&['created','updated','duplicate'].includes((await r.json()).action))return reply(200,'recorded');
  }catch{}
  return reply(503,'manual');
}
