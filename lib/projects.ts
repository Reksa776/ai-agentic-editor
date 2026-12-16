import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import { normalizeTimeline, type Timeline, type Transcript } from '../types/timeline';
const BASE = path.resolve(process.env.PROJECTS_ROOT || '/srv/video-projects');
export type ClientOS = 'linux' | 'windows';
export function projectsRoot(){ return BASE; }
export function clientRootForProject(id: string, targetOS: ClientOS): string {
  projectDir(id); // Reuse project ID validation before embedding it in a client path.
  const configuredRoot = targetOS === 'linux'
    ? process.env.CLIENT_ROOT_LINUX || '/mnt/video-projects'
    : process.env.CLIENT_ROOT_WINDOWS || 'Z:/';
  const root = configuredRoot.replace(/[\\/]+$/, '');
  return `${root}/${id}`;
}
export function projectDir(id:string){ if(!/^[\w-]+$/.test(id)) throw new Error('Invalid project id'); return path.join(BASE,id); }
export async function ensureProject(id:string){ await fs.mkdir(projectDir(id),{recursive:true}); }

export const VIDEO_EXTENSIONS = new Set(['.mp4','.mov','.mkv','.webm','.avi','.m4v','.mpg','.mpeg','.mts','.ts']);
export const AUDIO_EXTENSIONS = new Set(['.wav','.mp3','.m4a','.aac','.flac','.ogg','.opus','.aiff']);
export function isVideoFilename(filename:string){ return VIDEO_EXTENSIONS.has(path.extname(filename).toLowerCase()); }
export function isAudioFilename(filename:string){ return AUDIO_EXTENSIONS.has(path.extname(filename).toLowerCase()); }

/** Resolve a path inside a project directory, rejecting traversal outside it. */
export function projectFilePath(id:string, relative:string){
  projectDir(id);
  const normalized=relative.replaceAll('\\','/');
  if(normalized.startsWith('/')||normalized.split('/').some(segment=>segment==='..')) throw new Error('Invalid project-relative path');
  const root=projectDir(id);
  const resolved=path.resolve(root,normalized);
  if(resolved!==root&&!resolved.startsWith(root+path.sep)) throw new Error('Path must stay inside the project directory');
  return resolved;
}

export async function readTimeline(id:string):Promise<Timeline>{ return normalizeTimeline(JSON.parse(await fs.readFile(path.join(projectDir(id),'timeline.json'),'utf8')), id); }
export async function writeProjectJson(id:string,filename:string,value:unknown){
  if(path.basename(filename)!==filename) throw new Error('Project JSON filename must not contain a path');
  const directory=projectDir(id);
  await ensureProject(id);
  const destination=path.join(directory,filename);
  const temporary=`${destination}.${process.pid}.${randomUUID()}.tmp`;
  try{
    await fs.writeFile(temporary,JSON.stringify(value,null,2));
    await fs.rename(temporary,destination);
  }catch(error){
    await fs.rm(temporary,{force:true}).catch(()=>{});
    throw error;
  }
}
export async function readProjectJson<T>(id:string,filename:string,fallback:T):Promise<T>{
  try{return JSON.parse(await fs.readFile(path.join(projectDir(id),filename),'utf8')) as T}catch{return fallback}
}
export async function writeTimeline(id:string,t:Timeline){ const timeline=normalizeTimeline(t,id); timeline.updatedAt=new Date().toISOString(); await writeProjectJson(id,'timeline.json',timeline); return timeline; }
export async function readTranscript(id:string):Promise<Transcript>{ try{return JSON.parse(await fs.readFile(path.join(projectDir(id),'transcript.json'),'utf8'));}catch{return {words:[]};} }

export type ProjectSummary = { id:string; name:string; updatedAt?:string; clipCount:number; createdAt?:string };
export async function listProjects():Promise<ProjectSummary[]>{
  let entries;
  try{ entries=await fs.readdir(BASE,{withFileTypes:true}); }catch{ return []; }
  const projects:ProjectSummary[]=[];
  for(const entry of entries){
    if(!entry.isDirectory()||! /^[\w-]+$/.test(entry.name)) continue;
    try{
      const [timeline,stat]=await Promise.all([
        readTimeline(entry.name),
        fs.stat(path.join(BASE,entry.name)),
      ]);
      projects.push({id:entry.name,name:timeline.name||entry.name,updatedAt:timeline.updatedAt,createdAt:stat.birthtime.toISOString(),clipCount:timeline.tracks?.video?.length||0});
    }catch{ /* not a project directory */ }
  }
  return projects.sort((a,b)=>(b.updatedAt||'').localeCompare(a.updatedAt||'')||a.name.localeCompare(b.name));
}

export async function createProject(name:string){
  const label=name.trim()||'New Project';
  const slug=label.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40)||'project';
  const id=`${slug}-${randomUUID().slice(0,6)}`;
  const root=projectDir(id);
  await ensureProject(id);
  const timeline:Timeline={projectId:id,name:label,fps:30,width:1080,height:1920,paths:{linuxRoot:root,clientRoot:`Z:\\${id}`},tracks:{video:[],broll:[],captions:[],audio:[],motionGraphics:[],cartoons:[]},updatedAt:new Date().toISOString()};
  await writeProjectJson(id,'timeline.json',timeline);
  return {id,timeline};
}

export type SourceFile = { name:string; path:string; size:number; modifiedAt:string; ingested:boolean };
export async function listSources(id:string):Promise<SourceFile[]>{
  const root=projectDir(id);
  let timeline:Timeline|null=null;
  try{ timeline=await readTimeline(id); }catch{}
  const used=new Set(timeline?.tracks.video.map(clip=>clip.src)||[]);
  const results:SourceFile[]=[];
  async function walk(directory:string,prefix:string,depth:number){
    if(depth>3) return;
    let entries;
    try{ entries=await fs.readdir(directory,{withFileTypes:true}); }catch{ return; }
    for(const entry of entries){
      if(entry.name.startsWith('.')) continue;
      const absolute=path.join(directory,entry.name);
      const relative=prefix?`${prefix}/${entry.name}`:entry.name;
      if(entry.isDirectory()){ await walk(absolute,relative,depth+1); continue; }
      if(!isVideoFilename(entry.name)) continue;
      const stat=await fs.stat(absolute).catch(()=>null);
      if(!stat) continue;
      results.push({name:entry.name,path:relative,size:stat.size,modifiedAt:stat.mtime.toISOString(),ingested:used.has(relative)});
    }
  }
  await walk(root,'',0);
  // Hide the reference clip and generated renders from the raw-footage list.
  return results.filter(file=>!file.path.startsWith('capcut-draft/')&&!file.path.startsWith('reference/')&&!file.path.startsWith('editor-brain/')&&!file.path.startsWith('outputs/')&&file.path!=='output.mp4');
}

export async function toClientPath(id:string,p:string,targetOS:ClientOS='windows'){
  const root=projectDir(id);
  const resolved=path.resolve(p);
  if(!resolved.startsWith(path.resolve(root)+path.sep)) throw new Error('Asset path outside project');
  const rel=path.relative(root,resolved).split(path.sep).join('/');
  const clientRoot=clientRootForProject(id,targetOS);
  return targetOS==='windows' && !clientRoot.startsWith('/')
    ? `${clientRoot.replaceAll('/','\\')}\\${rel.replaceAll('/','\\')}`
    : `${clientRoot}/${rel}`;
}


/** Delete a whole project folder (timeline, footage, renders, voice over). Returns false when it does not exist. */
export async function deleteProject(id:string):Promise<boolean>{
  const dir=projectDir(id);
  if(path.resolve(dir)===path.resolve(BASE)) throw new Error('Invalid project id');
  const stat=await fs.stat(dir).catch(()=>null);
  if(!stat?.isDirectory()) return false;
  // Only real projects (they always have a timeline.json) are removable through the API.
  await fs.access(path.join(dir,'timeline.json'));
  await fs.rm(dir,{recursive:true,force:true});
  return true;
}
