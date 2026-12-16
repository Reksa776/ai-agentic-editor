import {NextRequest} from 'next/server';
import {readTimeline} from '@/lib/projects';
import {publish} from '@/lib/events';
import {checkAgentAvailability,runAgentEdit} from '@/lib/agent';

export const runtime='nodejs';
export const maxDuration=900;

export async function GET(_req:NextRequest,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  if(!/^[\w-]+$/.test(id))return Response.json({error:'Invalid project id.'},{status:400});
  return Response.json(await checkAgentAvailability());
}

type SkillInput={name?:unknown;rule?:unknown;description?:unknown};

function normalizeSkills(value:unknown){
  if(!Array.isArray(value))return [];
  return value
    .map((entry)=>entry as SkillInput)
    .filter((entry)=>typeof entry?.name==='string'&&typeof entry?.rule==='string'&&entry.name.trim()&&entry.rule.trim())
    .slice(0,20)
    .map((entry)=>({name:String(entry.name).trim().slice(0,80),rule:String(entry.rule).trim().slice(0,2000),description:typeof entry.description==='string'?entry.description.slice(0,500):undefined}));
}

export async function POST(req:NextRequest,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  if(!/^[\w-]+$/.test(id))return Response.json({error:'Invalid project id.'},{status:400});
  let body:{prompt?:unknown;skills?:unknown;referenceNotes?:unknown};
  try{body=await req.json()}catch{return Response.json({error:'Invalid JSON request body.'},{status:400})}
  const prompt=typeof body.prompt==='string'?body.prompt.trim():'';
  if(!prompt)return Response.json({error:'prompt is required'},{status:400});
  const timeline=await readTimeline(id).catch(()=>null);
  if(!timeline)return Response.json({error:'Project not found'},{status:404});

  publish(id,'agent-status',{status:'claude_generating',reason:'Menjalankan Claude Code CLI + MCP video-editor…'});
  const result=await runAgentEdit({
    projectId:id,
    label:'Agent edit',
    prompt,
    skills:normalizeSkills(body.skills),
    referenceNotes:typeof body.referenceNotes==='string'?body.referenceNotes.slice(0,2000):undefined,
    onLog:(entry)=>publish(id,'agent-log',entry),
  });
  publish(id,'agent-status',{status:result.status,reason:result.reason});
  publish(id,'timeline-updated',{projectId:id});

  if(result.ok)return Response.json({ok:true,agentStatus:result.status,agentReason:result.reason,output:result.stdout,claudeBin:result.claudeBin});
  if(!result.claudeBin){
    return Response.json({error:result.error||'Claude Code CLI is unavailable.',agentStatus:result.status,agentReason:result.reason,hint:'Install Claude Code and authenticate the service account, or set CLAUDE_BIN.'},{status:503});
  }
  if(/Invalid MCP configuration|must define video-editor/.test(result.error||'')){
    return Response.json({error:result.error,agentStatus:result.status,agentReason:result.reason},{status:500});
  }
  // A killed stall (no output for AGENT_STALL_TIMEOUT_MS) is a timeout from the client's point of view.
  const timedOut=/timed out|stalled/i.test(result.error||'');
  return Response.json({error:result.error||'Claude Code CLI failed',agentStatus:result.status,agentReason:result.reason,code:result.code,signal:result.signal,details:result.stderr||result.stdout||null},{status:timedOut?504:502});
}
