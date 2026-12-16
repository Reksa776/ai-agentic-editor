import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { readTimeline, writeTimeline, readTranscript, projectDir } from '../lib/projects.js';
import {
  CARTOON_CHARACTERS, CARTOON_EFFECTS, CARTOON_EXPRESSIONS, CARTOON_PALETTES, CARTOON_POSES, CARTOON_PRESETS,
  MOTION_GRAPHIC_PRESETS, SCENE_MOODS, SCENE_SETTINGS, SCENE_SUBJECTS, SCENE_WEATHERS,
  type CartoonClip, type MotionGraphicClip, type OverlayKeyframe, type Timeline, type CaptionStyle,
} from '../types/timeline.js';
import {
  CARTOON_CHARACTER_CATALOG, CARTOON_PRESET_CATALOG, MOTION_GRAPHIC_CATALOG,
} from '../lib/overlays.js';
import { reviewVariety } from '../lib/variety.js';
import { generateBackdrop } from '../lib/backdrop.js';
import { hyperframesLauncher, renderHyperframesShot, HYPERFRAMES_MAX_SHOT_SECONDS } from '../lib/hyperframes.js';
import {findRawAsset,listRawAssets,materializeRawAsset,pickRawAsset,rawAssetLibraryRoot,readAssetManifest} from '../lib/assets.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const server = new Server({name:'video-editor-mcp',version:'0.2.0'},{capabilities:{tools:{}}});

const transformProperties={
  x:{type:'number',description:'Horizontal anchor as a percentage of the frame (50 = centre). With align "left"/"right" it is the block edge. Omit it to let the editor auto-place the layer around the layers already on screen.'},
  y:{type:'number',description:'Vertical centre as a percentage of the frame (50 = centre, keep text inside 15-70). Omit it to let the editor auto-place the layer in a free band.'},
  scale:{type:'number',description:'Scale multiplier (0.05-8).'},
  rotation:{type:'number',description:'Rotation in degrees.'},
  opacity:{type:'number',description:'Opacity 0-1.'},
  easing:{type:'string',enum:['linear','easeIn','easeOut','easeInOut','spring']},
  speed:{type:'number',description:'Animation pacing multiplier (0.1-5).'},
  keyframes:{type:'array',description:'Optional property keyframes relative to the clip start.',items:{type:'object',properties:{frame:{type:'number'},x:{type:'number'},y:{type:'number'},scale:{type:'number'},rotation:{type:'number'},opacity:{type:'number'}},required:['frame']}},
};

const schemas=[
{name:'get_project_context',description:'Read project timeline (including motion-graphics and cartoon tracks), word-level transcript, and the overlay preset catalog.',inputSchema:{type:'object',properties:{projectId:{type:'string'}},required:['projectId']}},
{name:'get_brief',description:'Read the complete user brief saved as brief.md for this project. The agent prompt inlines only an excerpt when the brief is long; call this with offset/limit to read the omitted middle before making structural or copy decisions.',inputSchema:{type:'object',properties:{projectId:{type:'string'},offset:{type:'number',description:'Character offset to start from (default 0).'},limit:{type:'number',description:'Characters to return (default 8000, max 20000).'}},required:['projectId']}},
{name:'remove_silences',description:'Remove long gaps between transcript words and close the timeline.',inputSchema:{type:'object',properties:{projectId:{type:'string'},minSilenceSec:{type:'number',default:0.7}},required:['projectId']}},
{name:'cut_video_segment',description:'Remove a time range and ripple later clips (video, b-roll, captions and overlays) left.',inputSchema:{type:'object',properties:{projectId:{type:'string'},startSec:{type:'number'},endSec:{type:'number'}},required:['projectId','startSec','endSec']}},
{name:'insert_broll',description:'Place a project asset as a B-roll overlay.',inputSchema:{type:'object',properties:{projectId:{type:'string'},startSec:{type:'number'},durationSec:{type:'number'},assetFilename:{type:'string'}},required:['projectId','startSec','durationSec','assetFilename']}},
{name:'generate_captions',description:'Generate caption clips from word-level transcript.',inputSchema:{type:'object',properties:{projectId:{type:'string'},style:{type:'string',enum:['hormozi','minimal','cinematic']}},required:['projectId','style']}},
{name:'apply_zoom_effect',description:'Set punch-in scale for a video clip.',inputSchema:{type:'object',properties:{projectId:{type:'string'},clipId:{type:'string'},targetScale:{type:'number'}},required:['projectId','clipId','targetScale']}},
{name:'add_motion_graphic',description:`Place an animated motion graphic on the motionGraphics track. Presets: ${MOTION_GRAPHIC_CATALOG.map((preset)=>`${preset.value} (${preset.description})`).join('; ')}. Choose the preset and copy that serve this line; there is no required preset order or cadence. x/y are optional: omit them and the editor places the layer in a free band around the layers already on screen; pass them when the composition needs a specific anchor. Copy blocks size themselves from their text, and align "left"/"right" makes x the block edge. Keep text inside y 15-70 (below y 74 is the caption/UI band) and never overlap another layer at the same moment. Keyframes are optional: use them when the beat wants a specific entrance.`,inputSchema:{type:'object',properties:{projectId:{type:'string'},preset:{type:'string',enum:MOTION_GRAPHIC_PRESETS as unknown as string[]},startSec:{type:'number'},durationSec:{type:'number'},text:{type:'string'},subtext:{type:'string'},accent:{type:'string',description:'Accent/shape colour (hex).'},textColor:{type:'string'},align:{type:'string',enum:['left','center','right']},direction:{type:'string',enum:['left','right','up','down']},progress:{type:'number',description:'Progress 0-1 for the progress preset.'},assetFilename:{type:'string',description:'Optional transparent PNG/SVG in the project assets folder.'},setting:{type:'string',enum:SCENE_SETTINGS as unknown as string[],description:'scene preset: the place.'},mood:{type:'string',enum:SCENE_MOODS as unknown as string[],description:'scene preset: sky/light.'},weather:{type:'string',enum:SCENE_WEATHERS as unknown as string[],description:'scene preset: particles/atmosphere.'},subject:{type:'string',enum:SCENE_SUBJECTS as unknown as string[],description:'scene preset: silhouette standing in the place.'},...transformProperties},required:['projectId','preset','startSec','durationSec']}},
{name:'add_cartoon_animation',description:`Place a layered cartoon animation on the cartoons track. Presets: ${CARTOON_PRESET_CATALOG.map((preset)=>`${preset.value} (${preset.description})`).join('; ')}. Characters: ${CARTOON_CHARACTER_CATALOG.map((character)=>character.value).join(', ')}. Characters blink, squash and sway automatically. Pick pose/expression per beat, keep the character above the y 74 caption band, and place it where it supports the sentence rather than filling a recurring slot.`,inputSchema:{type:'object',properties:{projectId:{type:'string'},preset:{type:'string',enum:CARTOON_PRESETS as unknown as string[]},startSec:{type:'number'},durationSec:{type:'number'},character:{type:'string',enum:CARTOON_CHARACTERS as unknown as string[]},pose:{type:'string',enum:CARTOON_POSES as unknown as string[]},expression:{type:'string',enum:CARTOON_EXPRESSIONS as unknown as string[]},effect:{type:'string',enum:CARTOON_EFFECTS as unknown as string[]},palette:{type:'string',enum:CARTOON_PALETTES as unknown as string[]},text:{type:'string',description:'Speech bubble / popup text.'},subtext:{type:'string'},speechStartSec:{type:'number',description:'Speech timing relative to the clip start.'},speechEndSec:{type:'number'},assetFilename:{type:'string',description:'Optional transparent PNG/SVG or sprite sheet in assets/.'},spriteColumns:{type:'number'},spriteRows:{type:'number'},spriteFps:{type:'number'},...transformProperties},required:['projectId','preset','startSec','durationSec']}},
{name:'review_edit',description:'Check the current option for monotony before finishing: cast/pose/expression variety, repeated presets, still stretches, static characters and long static backdrops. Returns ok plus a list of issues with clip ids. Call it before your final answer, fix every "fix" issue, and call it again.',inputSchema:{type:'object',properties:{projectId:{type:'string'}},required:['projectId']}},
{name:'render_hyperframes_shot',description:'Render a cinematic hero shot with HyperFrames (HTML + GSAP → MP4) and place it on the B-roll track at startSec, above the scene backdrop and below text/captions. html = only the inside of the root composition: <style>, timed markup (class="clip" data-start data-duration, unique ids) and a <script> building const tl = gsap.timeline({paused:true}) with fromTo tweens. Returns check errors to fix (nothing placed) or the placed clip. Takes ~4x the shot length to render.',inputSchema:{type:'object',properties:{projectId:{type:'string'},name:{type:'string',description:'Short shot name, e.g. title-dragon. Reuse it when fixing check errors.'},startSec:{type:'number'},durationSec:{type:'number',description:`Shot length in seconds (max ${HYPERFRAMES_MAX_SHOT_SECONDS}).`},html:{type:'string'},force:{type:'boolean',description:'Render even with check errors (last resort).'}},required:['projectId','name','startSec','durationSec','html']}},
{name:'generate_backdrop',description:'Paint a full-frame 9:16 background image with AI (Gemini image model) from a visual description of the place and mood, e.g. "ruined black castle on a mountain under a blood-red stormy sky, lightning, dark fantasy". Never include text. Returns assetFilename to use with add_motion_graphic preset image. Fails when no image API/quota is available: then use preset scene instead.',inputSchema:{type:'object',properties:{projectId:{type:'string'},description:{type:'string'}},required:['projectId','description']}},
{name:'update_overlay',description:'Change an existing motion graphic or cartoon clip by id (from get_project_context, add_* results or review_edit). Pass only the fields to change, e.g. character, pose, expression, x, y, scale, startSec, durationSec, text, keyframes, setting, mood, weather, subject.',inputSchema:{type:'object',properties:{projectId:{type:'string'},clipId:{type:'string'},setting:{type:'string',enum:SCENE_SETTINGS as unknown as string[],description:'scene preset: the place.'},mood:{type:'string',enum:SCENE_MOODS as unknown as string[],description:'scene preset: sky/light.'},weather:{type:'string',enum:SCENE_WEATHERS as unknown as string[],description:'scene preset: particles/atmosphere.'},subject:{type:'string',enum:SCENE_SUBJECTS as unknown as string[],description:'scene preset: silhouette standing in the place.'},startSec:{type:'number'},durationSec:{type:'number'},text:{type:'string'},subtext:{type:'string'},accent:{type:'string'},character:{type:'string',enum:CARTOON_CHARACTERS as unknown as string[]},pose:{type:'string',enum:CARTOON_POSES as unknown as string[]},expression:{type:'string',enum:CARTOON_EXPRESSIONS as unknown as string[]},effect:{type:'string',enum:CARTOON_EFFECTS as unknown as string[]},palette:{type:'string',enum:CARTOON_PALETTES as unknown as string[]},assetFilename:{type:'string'},...transformProperties},required:['projectId','clipId']}},
{name:'remove_overlay',description:'Delete motion graphic / cartoon / caption / sfx clips by id. The voice-over clip cannot be removed.',inputSchema:{type:'object',properties:{projectId:{type:'string'},clipIds:{type:'array',items:{type:'string'}}},required:['projectId','clipIds']}},
{name:'list_raw_assets',description:'List the local raw asset library (sound FX, transparent stickers, background images). Every entry carries id, file, tags, category, roles and durationSec, so pick an asset by the beat it serves (intro, accent, transition, punchline, ambient, notice, sticker, backdrop). Call this before add_sfx or before referencing a sticker/image so you never invent a path.',inputSchema:{type:'object',properties:{kind:{type:'string',enum:['sfx','overlay','image']},category:{type:'string'},role:{type:'string',enum:['intro','accent','transition','punchline','ambient','notice','sticker','backdrop']},tags:{type:'array',items:{type:'string'},description:'All tags must match.'},query:{type:'string',description:'Free-text keyword (any language the pack uses: Indonesian for sfx/elemen, English for stiker-3d), matched against id, label and tags.'},limit:{type:'number',description:'Max entries (default 60, max 300). The library has 1800+ assets: filter by kind/category/query instead of listing everything.'}},required:[]}},
{name:'add_sfx',description:'Place a sound effect from the raw asset library on the audio track. Get the id from list_raw_assets. Add the hits this edit needs at the moments that earn them (volume 0.3-0.5 keeps the voice over on top); the clip is never allowed to run past the asset length or the timeline end.',inputSchema:{type:'object',properties:{projectId:{type:'string'},assetId:{type:'string',description:'Asset id from list_raw_assets, e.g. sfx-pop.'},role:{type:'string',description:'Used instead of assetId to let the library pick the best asset for a beat (intro, accent, transition, punchline, ambient, notice).'},startSec:{type:'number'},durationSec:{type:'number',description:'Optional; defaults to the measured asset duration and is capped at it.'},volume:{type:'number',description:'Mix level 0-1 (suggested 0.3-0.5 under narration).'}},required:['projectId','startSec']}}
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

type AutoPlacement={x:number;y:number;scale:number;align:'left'|'center'|'right'};

/** Stable FNV-1a hash so one call always auto-places identically in preview and re-render. */
function placementSeed(...parts:Array<string|number>):number{
  let hash=2166136261;
  for(const char of parts.join('|')){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619);}
  return Math.abs(hash);
}

/**
 * Default position for a layer the director did not place explicitly.
 *
 * Fixed defaults (x 50 / y 30 for every graphic, x 76 / y 56 for every cartoon) stacked every beat in
 * the same two slots, so a Claude-built timeline still read like a template. The anchor here is seeded
 * by the preset, the moment it lands and its copy, and it avoids the layers already on screen at that
 * time while staying inside the readable band (y 15-70).
 */
function autoPlace(t:Timeline,kind:'motion-graphic'|'cartoon',preset:string,startFrame:number,durationInFrames:number,seedText:string):AutoPlacement{
  const seed=placementSeed(kind,preset,seedText,startFrame,Math.round(t.fps));
  const rand=(salt:number)=>{const v=Math.sin((seed%100000)*0.0001*(salt+1)*127.1)*43758.5453;return v-Math.floor(v);};
  const between=(salt:number,min:number,max:number)=>Math.round((min+rand(salt)*(max-min))*10)/10;
  const pick=<T,>(items:readonly T[],salt:number)=>items[Math.abs(Math.floor(rand(salt)*items.length))%items.length];
  const alignFor=(x:number):'left'|'center'|'right'=>x<45?'left':x>55?'right':'center';
  const end=startFrame+durationInFrames;
  const occupied=[
    ...t.tracks.motionGraphics.filter(c=>c.startFrame<end&&startFrame<c.startFrame+c.durationInFrames).map(c=>c.y),
    ...t.tracks.cartoons.filter(c=>c.startFrame<end&&startFrame<c.startFrame+c.durationInFrames).map(c=>c.y),
  ];
  const clearance=kind==='cartoon'?18:10;
  // Draw a few seeded anchors in the requested band and keep the first one that is still free.
  const clearBand=(min:number,max:number,salt:number)=>{
    const anchors=Array.from({length:8},(_,index)=>between(salt+index,min,max));
    return anchors.find(y=>occupied.every(other=>Math.abs(other-y)>=clearance))??anchors[0];
  };
  if(kind==='cartoon'){
    if(preset==='character'){
      const side=rand(1)>0.5?'right':'left';
      return {x:side==='right'?between(2,68,80):between(2,20,32),y:clearBand(50,60,3),scale:between(4,0.54,0.68),align:'center'};
    }
    if(preset==='popup'){
      const side=rand(5)>0.5?'right':'left';
      return {x:side==='right'?between(6,60,71):between(6,30,42),y:clearBand(30,42,7),scale:between(8,0.7,0.86),align:side==='right'?'right':'left'};
    }
    if(preset==='effect')return {x:between(10,42,58),y:clearBand(36,50,11),scale:between(12,0.95,1.12),align:'center'};
    return {x:rand(13)>0.5?between(13,18,28):between(13,72,82),y:clearBand(54,66,15),scale:between(16,0.44,0.56),align:'center'};
  }
  if(preset==='wipe'||preset==='zoom'||preset==='image'||preset==='scene')return {x:50,y:50,scale:1,align:'center'};
  if(preset==='progress')return {x:50,y:between(18,15,22),scale:between(19,0.8,0.92),align:'center'};
  if(preset==='sticker'){
    const side=rand(20)>0.5?'right':'left';
    return {x:side==='right'?between(20,74,84):between(20,16,26),y:clearBand(26,44,21),scale:between(22,0.2,0.3),align:'center'};
  }
  const x=pick([34,42,50,58,66] as const,23);
  return {x,y:clearBand(17,60,24),scale:between(25,0.94,1.06),align:alignFor(x)};
}

async function assetSrc(projectId:string,filename:unknown){
  if(filename===undefined||filename===null||filename==='')return undefined;
  const name=String(filename).replaceAll('\\','/').replace(/^\/+/,'');
  // A bare filename still means <project>/assets/<file>; a relative path must stay inside assets/,
  // so the staged raw assets (`assets/overlays/sticker-star.svg`) can be referenced too.
  const relative=name.includes('/')?name:`assets/${name}`;
  if(relative.startsWith('assets/')&&!relative.split('/').some(segment=>segment==='..'||!segment)){
    const exists=await fs.access(path.join(projectDir(projectId),...relative.split('/'))).then(()=>true,()=>false);
    if(exists){
      if(!/\.(png|svg|webp|gif|jpe?g)$/i.test(relative))throw Error('assetFilename must be a PNG, SVG, WebP, GIF or JPEG image');
      return relative;
    }
  }
  // Not staged yet: resolve it in the raw asset library by id, library path or basename and copy it in.
  const manifest=await readAssetManifest();
  const asset=findRawAsset(manifest,name)
    ??manifest.assets.find(candidate=>candidate.kind!=='sfx'&&(candidate.file===name||candidate.file===relative.replace(/^assets\//,'')))
    ??manifest.assets.find(candidate=>candidate.kind!=='sfx'&&path.basename(candidate.file)===path.basename(relative));
  if(!asset)throw Error('assetFilename must be an image inside the project assets folder or the raw asset library');
  return materializeRawAsset(projectId,asset);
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

server.setRequestHandler(CallToolRequestSchema,async(req)=>{const a=req.params.arguments as any;try{
// The raw asset library is global, so listing it must work without a project id.
if(req.params.name==='list_raw_assets'){const manifest=await readAssetManifest();const all=listRawAssets(manifest,{kind:a.kind,category:text(a.category,40),role:text(a.role,20) as any,tags:Array.isArray(a.tags)?a.tags.map(String):undefined});const q=(text(a.query,60)||'').toLowerCase().trim();const words=q?q.split(/\s+/):[];const assets=words.length?all.filter(x=>{const hay=[x.id,x.label,...(x.tags||[])].join(' ').toLowerCase();return words.every(w=>hay.includes(w));}):all;const limit=Math.min(300,Math.max(1,Number(a.limit)||60));return {content:[{type:'text',text:JSON.stringify({library:rawAssetLibraryRoot(),count:assets.length,shown:Math.min(limit,assets.length),...(assets.length>limit?{note:'Truncated. Narrow with kind, category, tags or query.'}:{}),assets:assets.slice(0,limit)})}]};}
const id=String(a.projectId);const t=await readTimeline(id);let result:unknown;
switch(req.params.name){
case'get_project_context':result={timeline:t,transcript:await readTranscript(id),overlayCatalog:{motionGraphics:MOTION_GRAPHIC_CATALOG,cartoons:CARTOON_PRESET_CATALOG,characters:CARTOON_CHARACTER_CATALOG},rawAssets:await(async()=>{const all=listRawAssets(await readAssetManifest());const counts:Record<string,number>={};for(const x of all){const k=`${x.kind}/${x.category}`;counts[k]=(counts[k]||0)+1;}const core=all.filter(x=>x.generated).map(asset=>({id:asset.id,kind:asset.kind,file:asset.file,label:asset.label,tags:asset.tags,roles:asset.roles,durationSec:asset.durationSec}));return {library:rawAssetLibraryRoot(),total:all.length,countsByKindCategory:counts,note:'Large library: call list_raw_assets with kind/category/query (e.g. query "whoosh", category "sticker-3d" query "fire") to find the asset you need. Built-in assets are listed below.',assets:core};})()};break;
case'get_brief':{const brief=await fs.readFile(path.join(projectDir(id),'brief.md'),'utf8').catch(()=> '');const offset=Math.max(0,Math.round(Number(a.offset)||0));const limit=Math.min(20000,Math.max(500,Math.round(Number(a.limit)||8000)));result={totalChars:brief.length,offset,text:brief.slice(offset,offset+limit),nextOffset:offset+limit<brief.length?offset+limit:null};break;}
case'review_edit':result=reviewVariety(t);break;
case'render_hyperframes_shot':{
  if(!hyperframesLauncher())throw Error('HyperFrames tidak tersedia di server ini. Pakai preset scene.');
  const html=typeof a.html==='string'?a.html:'';
  if(html.length<40||html.length>120000)throw Error('html must be the shot body (40-120000 characters)');
  const durationSec=clamp(a.durationSec,0.5,HYPERFRAMES_MAX_SHOT_SECONDS,4);
  const shot=await renderHyperframesShot(id,{name:text(a.name,40)||'shot',html,durationSec,width:t.width||1080,height:t.height||1920,force:a.force===true});
  if(!shot.ok){
    result={placed:false,stage:shot.stage,errors:shot.errors,warnings:shot.warnings.slice(0,6),detail:shot.detail,next:'Fix these issues in the html and call render_hyperframes_shot again with the same name.'};
    break;
  }
  const fresh=await readTimeline(id);
  const clip={id:randomUUID(),src:`assets/${shot.assetFilename}`,startFrame:frame(clamp(a.startSec,0,100000,0),fresh),durationInFrames:Math.max(1,frame(shot.durationSec,fresh)),opacity:1,source:'hyperframes' as const};
  fresh.tracks.broll.push(clip);
  await writeTimeline(id,fresh);
  result={placed:true,clipId:clip.id,assetFilename:shot.assetFilename,startSec:clip.startFrame/fresh.fps,durationSec:shot.durationSec,renderSec:shot.renderSec,cached:shot.cached,warnings:shot.warnings.slice(0,6)};
  break;
}
case'generate_backdrop':{
  const description=text(a.description,600);
  if(!description)throw Error('description is required');
  result=await generateBackdrop(id,description);
  break;
}
case'update_overlay':{
  const clip=[...t.tracks.motionGraphics,...t.tracks.cartoons].find(c=>c.id===a.clipId) as (MotionGraphicClip|CartoonClip)|undefined;
  if(!clip)throw Error('clipId not found on the motionGraphics or cartoons track');
  if(a.startSec!==undefined)clip.startFrame=frame(clamp(a.startSec,0,100000,clip.startFrame/t.fps),t);
  if(a.durationSec!==undefined)clip.durationInFrames=Math.max(1,frame(clamp(a.durationSec,0.1,3600,clip.durationInFrames/t.fps),t));
  for(const key of ['x','y'] as const)if(a[key]!==undefined)clip[key]=clamp(a[key],-200,300,clip[key]);
  if(a.scale!==undefined)clip.scale=clamp(a.scale,0.05,8,clip.scale);
  if(a.rotation!==undefined)clip.rotation=clamp(a.rotation,-1440,1440,clip.rotation);
  if(a.opacity!==undefined)clip.opacity=clamp(a.opacity,0,1,clip.opacity);
  if(a.speed!==undefined)clip.speed=clamp(a.speed,0.1,5,clip.speed??1);
  if(a.easing!==undefined)clip.easing=oneOf(['linear','easeIn','easeOut','easeInOut','spring'] as const,a.easing,clip.easing);
  if(a.keyframes!==undefined){const k=keyframes(a.keyframes);if(k)clip.keyframes=k;else delete clip.keyframes;}
  if(text(a.text,240))clip.text=text(a.text,240);
  if(text(a.subtext,160))clip.subtext=text(a.subtext,160);
  if(a.assetFilename!==undefined){const src=await assetSrc(id,a.assetFilename);if(src)clip.src=src;}
  if(clip.kind==='motion-graphic'){
    if(text(a.accent,32))clip.accent=text(a.accent,32);
    if(a.setting!==undefined)clip.setting=oneOf(SCENE_SETTINGS,a.setting,clip.setting??'mountains');
    if(a.mood!==undefined)clip.mood=oneOf(SCENE_MOODS,a.mood,clip.mood??'night');
    if(a.weather!==undefined)clip.weather=oneOf(SCENE_WEATHERS,a.weather,clip.weather??'none');
    if(a.subject!==undefined)clip.subject=oneOf(SCENE_SUBJECTS,a.subject,clip.subject??'none');
  }
  else{
    if(a.character!==undefined)clip.character=oneOf(CARTOON_CHARACTERS,a.character,clip.character??'milo');
    if(a.pose!==undefined)clip.pose=oneOf(CARTOON_POSES,a.pose,clip.pose??'idle');
    if(a.expression!==undefined)clip.expression=oneOf(CARTOON_EXPRESSIONS,a.expression,clip.expression??'happy');
    if(a.effect!==undefined)clip.effect=oneOf(CARTOON_EFFECTS,a.effect,clip.effect??'none');
    if(a.palette!==undefined)clip.palette=oneOf(CARTOON_PALETTES,a.palette,clip.palette??'sunset');
  }
  await writeTimeline(id,t);
  result={clip};
  break;
}
case'remove_overlay':{
  const ids=new Set(Array.isArray(a.clipIds)?a.clipIds.map(String):[]);
  if(!ids.size)throw Error('clipIds must list at least one id');
  let removed=0;
  const keep=<T extends {id:string}>(clips:T[],guard:(c:T)=>boolean=()=>true)=>clips.filter(c=>{if(ids.has(c.id)&&guard(c)){removed++;return false;}return true;});
  t.tracks.motionGraphics=keep(t.tracks.motionGraphics);
  t.tracks.cartoons=keep(t.tracks.cartoons);
  t.tracks.captions=keep(t.tracks.captions);
  t.tracks.broll=keep(t.tracks.broll);
  t.tracks.audio=keep(t.tracks.audio,c=>c.kind!=='voiceover');
  await writeTimeline(id,t);
  result={removed};
  break;
}
case'add_sfx':{
  const manifest=await readAssetManifest();
  const requested=text(a.assetId,80);
  const asset=requested?findRawAsset(manifest,requested):pickRawAsset(manifest,{kind:'sfx',role:text(a.role,20) as any||'accent'});
  if(!asset||asset.kind!=='sfx')throw Error('SFX asset not found; call list_raw_assets with kind "sfx"');
  const src=await materializeRawAsset(id,asset);
  const assetFrames=Math.max(1,Math.round(asset.durationSec*t.fps));
  const requestedFrames=Number.isFinite(Number(a.durationSec))&&Number(a.durationSec)>0?frame(Number(a.durationSec),t):assetFrames;
  const clip={id:randomUUID(),src,startFrame:frame(clamp(a.startSec,0,100000,0),t),durationInFrames:Math.max(1,Math.min(requestedFrames,assetFrames+Math.round(t.fps*0.25))),volume:clamp(a.volume,0,1,asset.volume??0.4),kind:'sfx' as const};
  t.tracks.audio.push(clip);
  await writeTimeline(id,t);
  result={clip,asset:{id:asset.id,label:asset.label,durationSec:asset.durationSec},count:t.tracks.audio.length};
  break;
}
case'remove_silences':{const tr=await readTranscript(id);const threshold=Number(a.minSilenceSec??.7);for(let i=tr.words.length-1;i>0;i--){const gap=tr.words[i].start-tr.words[i-1].end;if(gap>=threshold)await cut(t,tr.words[i-1].end,tr.words[i].start);}await writeTimeline(id,t);result={removedGaps:true,timeline:t};break;}
case'cut_video_segment':await cut(t,Number(a.startSec),Number(a.endSec));await writeTimeline(id,t);result=t;break;
case'insert_broll':{const filename=String(a.assetFilename);if(path.basename(filename)!==filename)throw Error('assetFilename must be a filename in the project assets folder');const abs=path.join(projectDir(id),'assets',filename);await fs.access(abs);t.tracks.broll.push({id:randomUUID(),src:`assets/${filename}`,startFrame:frame(Number(a.startSec),t),durationInFrames:frame(Number(a.durationSec),t),opacity:1});await writeTimeline(id,t);result=t;break;}
case'generate_captions':{const tr=await readTranscript(id);const style=a.style as CaptionStyle;const words=tr.words;const lines=[];for(let i=0;i<words.length;i+=5){const group=words.slice(i,i+5);if(group.length)lines.push({id:randomUUID(),text:group.map(w=>w.word).join(' '),startFrame:frame(group[0].start,t),durationInFrames:Math.max(1,frame(group[group.length-1].end-group[0].start,t)),style});}t.tracks.captions=lines;await writeTimeline(id,t);result={count:lines.length};break;}
case'apply_zoom_effect':{const c=t.tracks.video.find(x=>x.id===a.clipId);if(!c)throw Error('Clip not found');const scale=Number(a.targetScale);if(scale<1||scale>3)throw Error('targetScale must be 1..3');c.scale=scale;await writeTimeline(id,t);result=c;break;}
case'add_motion_graphic':{
  const src=await assetSrc(id,a.assetFilename);
  const startFrame=frame(clamp(a.startSec,0,100000,0),t);
  const preset=oneOf(MOTION_GRAPHIC_PRESETS,a.preset,'title');
  const durationInFrames=Math.max(1,frame(clamp(a.durationSec,0.1,3600,2),t));
  const placed=autoPlace(t,'motion-graphic',preset,startFrame,durationInFrames,`${text(a.text,240)||''}${text(a.subtext,160)||''}`);
  const clip:MotionGraphicClip={
    id:randomUUID(),
    kind:'motion-graphic',
    preset,
    startFrame,
    durationInFrames,
    x:a.x===undefined?placed.x:clamp(a.x,-200,300,placed.x),
    y:a.y===undefined?placed.y:clamp(a.y,-200,300,placed.y),
    scale:a.scale===undefined?placed.scale:clamp(a.scale,0.05,8,placed.scale),
    rotation:clamp(a.rotation,-1440,1440,0),
    opacity:clamp(a.opacity,0,1,1),
    easing:oneOf(['linear','easeIn','easeOut','easeInOut','spring'] as const,a.easing,'easeOut'),
    speed:clamp(a.speed,0.1,5,1),
    ...(text(a.text,240)?{text:text(a.text,240)}:{}),
    ...(text(a.subtext,160)?{subtext:text(a.subtext,160)}:{}),
    ...(text(a.accent,32)?{accent:text(a.accent,32)}:{}),
    ...(text(a.textColor,32)?{textColor:text(a.textColor,32)}:{}),
    align:a.align===undefined?placed.align:oneOf(['left','center','right'] as const,a.align,placed.align),
    direction:oneOf(['left','right','up','down'] as const,a.direction,'right'),
    progress:clamp(a.progress,0,1,1),
    ...(src?{src}:{}),
    ...(preset==='scene'?{
      setting:oneOf(SCENE_SETTINGS,a.setting,'mountains'),
      mood:oneOf(SCENE_MOODS,a.mood,'night'),
      weather:oneOf(SCENE_WEATHERS,a.weather,'none'),
      subject:oneOf(SCENE_SUBJECTS,a.subject,'none'),
    }:{}),
    ...(keyframes(a.keyframes)?{keyframes:keyframes(a.keyframes)}:{}),
  };
  const textPresets=['title','hook','callout','kinetic','highlight','steps'];
  if(textPresets.includes(clip.preset)&&!clip.text)throw Error(`text is required for the ${clip.preset} preset (no placeholder copy is rendered).`);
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
  const cartoonPreset=oneOf(CARTOON_PRESETS,a.preset,'character');
  const placed=autoPlace(t,'cartoon',cartoonPreset,startFrame,durationInFrames,text(a.text,240)||cartoonPreset);
  const clip:CartoonClip={
    id:randomUUID(),
    kind:'cartoon',
    preset:cartoonPreset,
    startFrame,
    durationInFrames,
    x:a.x===undefined?placed.x:clamp(a.x,-200,300,placed.x),
    y:a.y===undefined?placed.y:clamp(a.y,-200,300,placed.y),
    scale:a.scale===undefined?placed.scale:clamp(a.scale,0.05,8,placed.scale),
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
