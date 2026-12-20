export const config = { rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip"] } };
const reply = status => Response.json({recorded:status===200},{status,headers:{"Cache-Control":"no-store"}});
export default async function handler(req) {
  if(req.method!=="POST")return reply(405);
  if(!["https://flatironscreativestudio.com","https://www.flatironscreativestudio.com"].includes(req.headers.get("origin")) ||
     req.headers.get("content-type")?.split(";")[0]!=="application/json")return reply(403);
  if(Number(req.headers.get("content-length"))>2048)return reply(413);
  let p;
  try{p=await req.json()}catch{return reply(400)}
  if(!p || ![p.name,p.company].every(x=>typeof x==="string"&&x.length<=80&&!/[<>\x00-\x1f]/.test(x)) ||
     typeof p.email!=="string"||p.email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(p.email)||/[<>,;\x00-\x1f]/.test(p.email)||p.email.split('@').length!==2)return reply(400);
  const scored = p.scores !== undefined || p.submission_id !== undefined;
  if (scored && (!Array.isArray(p.scores) || p.scores.length!==4 ||
    !p.scores.every(n=>Number.isInteger(n)&&n>=-1&&n<=4) ||
    typeof p.submission_id!=="string" || !/^firm-[a-f0-9-]{36}$/.test(p.submission_id))) return reply(400);
  const readKey = name => globalThis.Netlify?.env?.get?.(name) || process.env[name];
  const key = readKey("LEADFLOW_API_KEY") || readKey("LEADFLOW_API_key");
  if(!key){console.warn("Leadflow configuration unavailable");return reply(503);}
  const [first,...last]=p.name.trim().split(/\s+/);
  // Leadflow selects the first stage for new opportunities and keeps existing open deals in place.
  const lead={...(scored?{scores:p.scores,submission_id:p.submission_id}:{}),pipeline_id:"d4040d25-fb36-49bf-92bd-55ed3dbb3c29",email:p.email.toLowerCase(),first_name:first||undefined,last_name:last.join(" ")||undefined,
    company:p.company.trim()||undefined,tags:["fcs-workflow-report"],utm_source:"flatironscreativestudio.com",
    utm_medium:"website",utm_campaign:"professional_firms",landing_page:"https://flatironscreativestudio.com/services/ai-for-professional-firms/"};
  try{
    const response=await fetch("https://app.leadflowdesk.app/api/v1/leads",{method:"POST",redirect:"error",
      headers:{"Authorization":"Bearer "+key.trim(),"Content-Type":"application/json"},body:JSON.stringify(lead),signal:AbortSignal.timeout(10000)});
    if(!response.ok){console.warn("Leadflow request failed",response.status);return reply(502);}
    const data=await response.json();
    return reply(data.ok===true&&data.contact_id&&data.opportunity_id&&(!scored||data.follow_up==="recorded")?200:502);
  }catch{return reply(502)}
}
