import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { readTimeline, writeTimeline, readTranscript, projectDir } from '../lib/projects.js';
import {
  CARTOON_CHARACTERS, CARTOON_EFFECTS, CARTOON_EXPRESSIONS, CARTOON_PALETTES, CARTOON_POSES, CARTOON_PRESETS,
  MOTION_GRAPHIC_PRESETS,
  type CartoonClip, type MotionGraphicClip, type OverlayKeyframe, type Timeline, type CaptionStyle,
} from '../types/timeline.js';
import {
  CARTOON_CHARACTER_CATALOG, CARTOON_PRESET_CATALOG, MOTION_GRAPHIC_CATALOG,
} from '../lib/overlays.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const server = new Server({name:'video-editor-mcp',version:'0.2.0'},{capabilities:{tools:{}}});

const transformProperties={
  x:{type:'number',description:'Horizontal centre as a percentage of the frame (50 = centre).'},
  y:{type:'number',description:'Vertical centre as a percentage of the frame (50 = centre).'},
  scale:{type:'number',description:'Scale multiplier (0.05-8).'},
  rotation:{type:'number',description:'Rotation in degrees.'},
  opacity:{type:'number',description:'Opacity 0-1.'},
  easing:{type:'string',enum:['linear','easeIn','easeOut','easeInOut','spring']},
  speed:{type:'number',description:'Animation pacing multiplier (0.1-5).'},
  keyframes:{type:'array',description:'Optional property keyframes relative to the clip start.',items:{type:'object',properties:{frame:{type:'number'},x:{type:'number'},y:{type:'number'},scale:{type:'number'},rotation:{type:'number'},opacity:{type:'number'}},required:['frame']}},
};

const schemas=[
{name:'get_project_context',description:'Read project timeline (including motion-graphics and cartoon tracks), word-level transcript, and the overlay preset catalog.',inputSchema:{type:'object',properties:{projectId:{type:'string'}},required:['projectId']}},
{name:'remove_silences',description:'Remove long gaps between transcript words and close the timeline.',inputSchema:{type:'object',properties:{projectId:{type:'string'},minSilenceSec:{type:'number',default:0.7}},required:['projectId']}},
{name:'cut_video_segment',description:'Remove a time range and ripple later clips (video, b-roll, captions and overlays) left.',inputSchema:{type:'object',properties:{projectId:{type:'string'},startSec:{type:'number'},endSec:{type:'number'}},required:['projectId','startSec','endSec']}},
{name:'insert_broll',description:'Place a project asset as a B-roll overlay.',inputSchema:{type:'object',properties:{projectId:{type:'string'},startSec:{type:'number'},durationSec:{type:'number'},assetFilename:{type:'string'}},required:['projectId','startSec','durationSec','assetFilename']}},
{name:'generate_captions',description:'Generate caption clips from word-level transcript.',inputSchema:{type:'object',properties:{projectId:{type:'string'},style:{type:'string',enum:['hormozi','minimal']}},required:['projectId','style']}},
{name:'apply_zoom_effect',description:'Set punch-in scale for a video clip.',inputSchema:{type:'object',properties:{projectId:{type:'string'},clipId:{type:'string'},targetScale:{type:'number'}},required:['projectId','clipId','targetScale']}},
{name:'add_motion_graphic',description:`Place an animated motion graphic on the motionGraphics track. Presets: ${MOTION_GRAPHIC_CATALOG.map((preset)=>`${preset.value} (${preset.description})`).join('; ')}. Use 2-6 word copy. Vary timing, duration, accent and lane between clips (headlines y 16-34, emphasis y 56-70, top progress bar y 5-10) and never place text below y 74 (caption safe zone). Pass keyframes for a pop/slide/rise entrance so clips do not all enter the same way.`,inputSchema:{type:'object',properties:{projectId:{type:'string'},preset:{type:'string',enum:MOTION_GRAPHIC_PRESETS as unknown as string[]},startSec:{type:'number'},durationSec:{type:'number'},text:{type:'string'},subtext:{type:'string'},accent:{type:'string',description:'Accent/shape colour (hex).'},textColor:{type:'string'},align:{type:'string',enum:['left','center','right']},direction:{type:'string',enum:['left','right','up','down']},progress:{type:'number',description:'Progress 0-1 for the progress preset.'},assetFilename:{type:'string',description:'Optional transparent PNG/SVG in the project assets folder.'},...transformProperties},required:['projectId','preset','startSec','durationSec']}},
{name:'add_cartoon_animation',description:`Place a layered cartoon animation on the cartoons track. Presets: ${CARTOON_PRESET_CATALOG.map((preset)=>`${preset.value} (${preset.description})`).join('; ')}. Characters: ${CARTOON_CHARACTER_CATALOG.map((character)=>character.value).join(', ')}. Characters blink, squash and sway automatically; pick a pose/expression that matches the beat, keep the character between y 45-62 (above the caption band), and pair it with a popup or effect clip on a different beat instead of repeating the same composition.`,inputSchema:{type:'object',properties:{projectId:{type:'string'},preset:{type:'string',enum:CARTOON_PRESETS as unknown as string[]},startSec:{type:'number'},durationSec:{type:'number'},character:{type:'string',enum:CARTOON_CHARACTERS as unknown as string[]},pose:{type:'string',enum:CARTOON_POSES as unknown as string[]},expression:{type:'string',enum:CARTOON_EXPRESSIONS as unknown as string[]},effect:{type:'string',enum:CARTOON_EFFECTS as unknown as string[]},palette:{type:'string',enum:CARTOON_PALETTES as unknown as string[]},text:{type:'string',description:'Speech bubble / popup text.'},subtext:{type:'string'},speechStartSec:{type:'number',description:'Speech timing relative to the clip start.'},speechEndSec:{type:'number'},assetFilename:{type:'string',description:'Optional transparent PNG/SVG or sprite sheet in assets/.'},spriteColumns:{type:'number'},spriteRows:{type:'number'},spriteFps:{type:'number'},...transformProperties},required:['projectId','preset','startSec','durationSec']}}
];

server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:schemas as any}));

const frame=(s:number,t:Timeline)=>Math.max(0,Math.round(s*t.fps));
const clamp=(value:unknown,min:number,max:number,fallback:number)=>{
  const n=Number(value);
  return Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;
};
const text=(value:unknown,max=200)=>typeof value==='string'&&value.trim()?value.trim().slice(0,max):undefined;
const oneOf=<T extends string>(values:readonly T[],value:unknown,fallback:T):T=>
  (typeof value==='string'&&(values as readonly string[]).includes(value)?value as T:fallback);

function keyframes(value:unknown):OverlayKeyframe[]|undefined{
  if(!Array.isArray(value))return undefined;
  const frames=value
    .filter((entry):entry is Record<string,unknown>=>Boolean(entry)&&typeof entry==='object')
    .map((entry)=>{
      const normalized:OverlayKeyframe={frame:clamp(entry.frame,0,100000,0)};
      for(const property of ['x','y','scale','rotation','opacity'] as const){
        if(typeof entry[property]==='number'&&Number.isFinite(entry[property]))normalized[property]=entry[property] as number;
      }
      return normalized;
    })
    .sort((a,b)=>a.frame-b.frame);
  return frames.length?frames:undefined;
}

async function assetSrc(projectId:string,filename:unknown){
  if(filename===undefined||filename===null||filename==='')return undefined;
  const name=String(filename);
  if(path.basename(name)!==name)throw Error('assetFilename must be a filename in the project assets folder');
  if(!/\.(png|svg|webp|gif|jpe?g)$/i.test(name))throw Error('assetFilename must be a PNG, SVG, WebP, GIF or JPEG image');
  await fs.access(path.join(projectDir(projectId),'assets',name));
  return `assets/${name}`;
}

async function cut(t:Timeline,a:number,b:number){
  if(b<=a)throw Error('endSec must exceed startSec');
  const s=frame(a,t),e=frame(b,t),d=e-s;
  const remap=(start:number,dur:number)=>{const end=start+dur;if(end<=s)return {start,dur};if(start>=e)return {start:start-d,dur};const left=Math.max(0,s-start),right=Math.max(0,end-e);return {start:Math.min(start,s),dur:left+right};};
  const ripple=<T extends {startFrame:number;durationInFrames:number}>(clips:T[])=>clips.flatMap(c=>{const r=remap(c.startFrame,c.durationInFrames);return r.dur?[{...c,startFrame:r.start,durationInFrames:r.dur}]:[]});
  t.tracks.video=ripple(t.tracks.video);
  t.tracks.broll=ripple(t.tracks.broll);
  t.tracks.captions=ripple(t.tracks.captions);
  t.tracks.audio=ripple(t.tracks.audio);
  t.tracks.motionGraphics=ripple(t.tracks.motionGraphics);
  t.tracks.cartoons=ripple(t.tracks.cartoons);
}

server.setRequestHandler(CallToolRequestSchema,async(req)=>{const a=req.params.arguments as any;try{const id=String(a.projectId);const t=await readTimeline(id);let result:unknown;
switch(req.params.name){
case'get_project_context':result={timeline:t,transcript:await readTranscript(id),overlayCatalog:{motionGraphics:MOTION_GRAPHIC_CATALOG,cartoons:CARTOON_PRESET_CATALOG,characters:CARTOON_CHARACTER_CATALOG}};break;
case'remove_silences':{const tr=await readTranscript(id);const threshold=Number(a.minSilenceSec??.7);for(let i=tr.words.length-1;i>0;i--){const gap=tr.words[i].start-tr.words[i-1].end;if(gap>=threshold)await cut(t,tr.words[i-1].end,tr.words[i].start);}await writeTimeline(id,t);result={removedGaps:true,timeline:t};break;}
case'cut_video_segment':await cut(t,Number(a.startSec),Number(a.endSec));await writeTimeline(id,t);result=t;break;
case'insert_broll':{const filename=String(a.assetFilename);if(path.basename(filename)!==filename)throw Error('assetFilename must be a filename in the project assets folder');const abs=path.join(projectDir(id),'assets',filename);await fs.access(abs);t.tracks.broll.push({id:randomUUID(),src:`assets/${filename}`,startFrame:frame(Number(a.startSec),t),durationInFrames:frame(Number(a.durationSec),t),opacity:1});await writeTimeline(id,t);result=t;break;}
case'generate_captions':{const tr=await readTranscript(id);const style=a.style as CaptionStyle;const words=tr.words;const lines=[];for(let i=0;i<words.length;i+=5){const group=words.slice(i,i+5);if(group.length)lines.push({id:randomUUID(),text:group.map(w=>w.word).join(' '),startFrame:frame(group[0].start,t),durationInFrames:Math.max(1,frame(group[group.length-1].end-group[0].start,t)),style});}t.tracks.captions=lines;await writeTimeline(id,t);result={count:lines.length};break;}
case'apply_zoom_effect':{const c=t.tracks.video.find(x=>x.id===a.clipId);if(!c)throw Error('Clip not found');const scale=Number(a.targetScale);if(scale<1||scale>3)throw Error('targetScale must be 1..3');c.scale=scale;await writeTimeline(id,t);result=c;break;}
case'add_motion_graphic':{
  const src=await assetSrc(id,a.assetFilename);
  const startFrame=frame(clamp(a.startSec,0,100000,0),t);
  const clip:MotionGraphicClip={
    id:randomUUID(),
    kind:'motion-graphic',
    preset:oneOf(MOTION_GRAPHIC_PRESETS,a.preset,'title'),
    startFrame,
    durationInFrames:Math.max(1,frame(clamp(a.durationSec,0.1,3600,2),t)),
    x:clamp(a.x,-200,300,50),
    y:clamp(a.y,-200,300,30),
    scale:clamp(a.scale,0.05,8,1),
    rotation:clamp(a.rotation,-1440,1440,0),
    opacity:clamp(a.opacity,0,1,1),
    easing:oneOf(['linear','easeIn','easeOut','easeInOut','spring'] as const,a.easing,'easeOut'),
    speed:clamp(a.speed,0.1,5,1),
    ...(text(a.text,240)?{text:text(a.text,240)}:{}),
    ...(text(a.subtext,160)?{subtext:text(a.subtext,160)}:{}),
    ...(text(a.accent,32)?{accent:text(a.accent,32)}:{}),
    ...(text(a.textColor,32)?{textColor:text(a.textColor,32)}:{}),
    align:oneOf(['left','center','right'] as const,a.align,'center'),
    direction:oneOf(['left','right','up','down'] as const,a.direction,'right'),
    progress:clamp(a.progress,0,1,1),
    ...(src?{src}:{}),
    ...(keyframes(a.keyframes)?{keyframes:keyframes(a.keyframes)}:{}),
  };
  t.tracks.motionGraphics.push(clip);
  await writeTimeline(id,t);
  result={clip,count:t.tracks.motionGraphics.length};
  break;
}
case'add_cartoon_animation':{
  const src=await assetSrc(id,a.assetFilename);
  const startFrame=frame(clamp(a.startSec,0,100000,0),t);
  const durationInFrames=Math.max(1,frame(clamp(a.durationSec,0.1,3600,3),t));
  const sprite=src&&a.spriteColumns&&a.spriteRows?{
    columns:clamp(a.spriteColumns,1,64,1),
    rows:clamp(a.spriteRows,1,64,1),
    fps:clamp(a.spriteFps,1,60,12),
  }:undefined;
  const speechStartSec=Number(a.speechStartSec);
  const speechEndSec=Number(a.speechEndSec);
  const clip:CartoonClip={
    id:randomUUID(),
    kind:'cartoon',
    preset:oneOf(CARTOON_PRESETS,a.preset,'character'),
    startFrame,
    durationInFrames,
    x:clamp(a.x,-200,300,76),
    y:clamp(a.y,-200,300,56),
    scale:clamp(a.scale,0.05,8,0.62),
    rotation:clamp(a.rotation,-1440,1440,0),
    opacity:clamp(a.opacity,0,1,1),
    easing:oneOf(['linear','easeIn','easeOut','easeInOut','spring'] as const,a.easing,'spring'),
    speed:clamp(a.speed,0.1,5,1),
    character:oneOf(CARTOON_CHARACTERS,a.character,'milo'),
    pose:oneOf(CARTOON_POSES,a.pose,'idle'),
    expression:oneOf(CARTOON_EXPRESSIONS,a.expression,'happy'),
    effect:oneOf(CARTOON_EFFECTS,a.effect,'none'),
    palette:oneOf(CARTOON_PALETTES,a.palette,'sunset'),
    ...(text(a.text,240)?{text:text(a.text,240)}:{}),
    ...(text(a.subtext,160)?{subtext:text(a.subtext,160)}:{}),
    ...(src?{src}:{}),
    ...(sprite?{sprite}:{}),
    speechStartFrame:Number.isFinite(speechStartSec)?Math.max(0,Math.round(speechStartSec*t.fps)):Math.round(t.fps*0.25),
    speechEndFrame:Number.isFinite(speechEndSec)?Math.max(1,Math.round(speechEndSec*t.fps)):Math.max(2,durationInFrames-Math.round(t.fps*0.25)),
    ...(keyframes(a.keyframes)?{keyframes:keyframes(a.keyframes)}:{}),
  };
  t.tracks.cartoons.push(clip);
  await writeTimeline(id,t);
  result={clip,count:t.tracks.cartoons.length};
  break;
}
default:throw Error('Unknown tool');}return {content:[{type:'text',text:JSON.stringify(result)}]};}catch(e){return {isError:true,content:[{type:'text',text:e instanceof Error?e.message:String(e)}]}}});

async function main() {
  await server.connect(new StdioServerTransport());
}

main().catch((error) => {
  // stdout is reserved for MCP protocol frames; diagnostics must go to stderr.
  console.error(error);
  process.exit(1);
});
