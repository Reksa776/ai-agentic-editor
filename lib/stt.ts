import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import type {Transcript,TranscriptWord} from '../types/timeline';
import {executableSearchPath,resolveExecutable} from './executables';
const normalize=(v:any,provider:string):Transcript=>{
  const words:TranscriptWord[]=(Array.isArray(v.words)?v.words:[]).map((w:any)=>({word:String(w.word??'').trim(),start:Number(w.start),end:Number(w.end)})).filter((w:TranscriptWord)=>w.word&&Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.end>=w.start);
  return {words,fullText:String(v.fullText??v.text??words.map(w=>w.word).join(' ')).trim(),language:v.language,sttProvider:provider};
};
async function localTranscribe(audioPath:string):Promise<Transcript>{
  const searchPath=await executableSearchPath();
  const python=await resolveExecutable('python3',process.env.PYTHON_BIN,{searchPath,fallbackPaths:['/usr/local/bin/python3','/usr/bin/python3','/bin/python3']});
  const ffmpeg=await resolveExecutable('ffmpeg',process.env.FFMPEG_BIN,{searchPath,fallbackPaths:['/usr/bin/ffmpeg','/usr/local/bin/ffmpeg','/bin/ffmpeg','/snap/bin/ffmpeg','/opt/ffmpeg/bin/ffmpeg']});
  return await new Promise((resolve,reject)=>{
    const child=spawn(python,[path.resolve(process.cwd(),'scripts/faster_whisper_transcribe.py'),audioPath],{stdio:['ignore','pipe','pipe'],env:{...process.env,FFMPEG_BIN:ffmpeg,PATH:searchPath}});let out='',err='';
    child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b);child.on('error',reject);child.on('close',code=>{if(code!==0)return reject(new Error(err||`faster-whisper exited ${code}`));try{resolve(normalize(JSON.parse(out),'faster-whisper'))}catch(e){reject(e)}});
  });
}
async function apiTranscribe(audioPath:string):Promise<Transcript>{
  const key=process.env.WHISPER_API_KEY;if(!key)throw new Error('WHISPER_API_KEY is required when faster-whisper is unavailable');
  const endpoint=process.env.WHISPER_API_URL||'https://api.openai.com/v1/audio/transcriptions';
  const model=process.env.WHISPER_MODEL||'whisper-1';
  const bytes=await readFile(audioPath);const form=new FormData();form.set('file',new Blob([bytes],{type:'audio/wav'}),path.basename(audioPath));form.set('model',model);form.set('response_format','verbose_json');form.append('timestamp_granularities[]','word');
  const response=await fetch(endpoint,{method:'POST',headers:{Authorization:`Bearer ${key}`},body:form});
  const data=await response.json() as any;if(!response.ok)throw new Error(`Whisper API ${response.status}: ${data.error?.message||JSON.stringify(data)}`);
  const words=(Array.isArray(data.words)?data.words:[]).map((w:any)=>({word:w.word,start:w.start,end:w.end}));
  if(!words.length&&data.text)throw new Error('Whisper API returned no word timestamps; verify timestamp_granularities support for this endpoint/model.');
  return normalize({words,text:data.text,language:data.language},process.env.WHISPER_PROVIDER||'whisper-api');
}
export async function transcribeAudio(audioPath:string):Promise<Transcript>{
  if(process.env.WHISPER_PROVIDER==='mock')return {words:[{word:'Sample',start:0,end:0.5},{word:'transcript',start:0.55,end:1.2}],fullText:'Sample transcript',language:'en',sttProvider:'mock'};
  if(process.env.WHISPER_PROVIDER!=='api'){
    try{return await localTranscribe(audioPath)}catch(e){if(process.env.WHISPER_PROVIDER==='local'||!process.env.WHISPER_API_KEY)throw new Error(`Local faster-whisper unavailable: ${e instanceof Error?e.message:String(e)}`)}
  }
  return apiTranscribe(audioPath);
}
