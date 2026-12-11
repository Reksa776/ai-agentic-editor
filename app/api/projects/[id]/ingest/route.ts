import {NextRequest} from 'next/server';
import {IngestError, ingestProjectVideo} from '@/lib/ingest';
export const runtime='nodejs';
export const maxDuration=900;

export async function POST(req:NextRequest,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  if(!/^[\w-]+$/.test(id))return Response.json({ok:false,error:'Invalid project id.'},{status:400});
  let body:{filename?:unknown};
  try{body=await req.json()}catch{return Response.json({ok:false,error:'Request body must be valid JSON.'},{status:400})}
  if(typeof body.filename!=='string'||!body.filename.trim())return Response.json({ok:false,error:'filename is required.'},{status:400});
  try{
    const result=await ingestProjectVideo(id,body.filename.trim());
    return Response.json({ok:true,...result});
  }catch(error){
    if(error instanceof IngestError){
      return Response.json({ok:false,code:error.code,error:error.message},{status:error.status});
    }
    const message=error instanceof Error?error.message:String(error);
    if(/executable was not found|install ffmpeg|set FFMPEG_BIN|set FFPROBE_BIN/i.test(message))return Response.json({ok:false,code:'DEPENDENCY',error:message},{status:503});
    if(/speech-to-text failed/i.test(message))return Response.json({ok:false,code:'STT',error:message},{status:502});
    if((error as NodeJS.ErrnoException)?.code==='ENOENT')return Response.json({ok:false,code:'MEDIA',error:'Input video was not found inside the project directory.'},{status:404});
    return Response.json({ok:false,code:'UNKNOWN',error:message},{status:422});
  }
}
