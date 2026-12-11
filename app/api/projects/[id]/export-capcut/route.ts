import {NextRequest} from 'next/server';
import {spawn} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import {clientRootForProject,projectDir,readTimeline} from '@/lib/projects';
import type {ClientOS} from '@/lib/projects';

export const runtime='nodejs';
export const maxDuration=300;

export async function POST(req:NextRequest,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  try{
    const body=await req.json().catch(()=>({}));
    const targetOs=body?.targetOs??'linux';
    if(targetOs!=='linux'&&targetOs!=='windows')return Response.json({error:'targetOs must be "linux" or "windows"'},{status:400});
    const target=targetOs as ClientOS;
    const timeline=await readTimeline(id);
    const root=projectDir(id);
    if(!timeline.paths?.linuxRoot)return Response.json({error:'timeline.paths.linuxRoot is required'},{status:400});
    const clientRoot=clientRootForProject(id,target);
    const python=process.env.CAPCUT_PYTHON||path.resolve(process.cwd(),'.venv-capcut/bin/python');
    const script=path.resolve(process.cwd(),'scripts/capcut-draft/export_capcut.py');
    const out=path.join(root,'capcut-draft');
    await fs.mkdir(out,{recursive:true});
    const result=await new Promise<{code:number|null;stdout:string;stderr:string}>((resolve,reject)=>{
      const child=spawn(python,[script,path.join(root,'timeline.json'),out,target,clientRoot],{stdio:['ignore','pipe','pipe']});
      let stdout='',stderr='';
      child.stdout.on('data',b=>stdout+=b);
      child.stderr.on('data',b=>stderr+=b);
      child.on('error',reject);
      child.on('close',code=>resolve({code,stdout,stderr}));
    });
    if(result.code!==0)return Response.json({error:result.stderr||`CapCut exporter exited ${result.code}`,setup:'Create .venv-capcut and install scripts/requirements-capcut.txt'}, {status:500});
    const summary=JSON.parse(result.stdout.trim().split('\n').at(-1)||'{}');
    return Response.json({ok:true,targetOs:target,clientRoot,...summary,outputRoot:out,openInstructions:'Copy the generated draft folder into CapCut Desktop User Data/Projects/com.lveditor.draft on the editor laptop.'});
  }catch(e){
    return Response.json({error:e instanceof Error?e.message:String(e),setup:'Create .venv-capcut and install scripts/requirements-capcut.txt'}, {status:500});
  }
}
