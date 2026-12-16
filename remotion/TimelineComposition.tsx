import React from 'react';
import {AbsoluteFill, Audio, Sequence, Video, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {normalizeTimeline, type CaptionClip, type Timeline, type VideoClip} from '../types/timeline';
import {MotionGraphic} from './motion/MotionGraphic';
import {Cartoon} from './motion/Cartoon';
import {SAFE_ZONE, clamp, microCamera} from './motion/anim';
import {SceneBackdrop} from './scene/SceneBackdrop';

const BACKDROP_PRESETS=new Set(['scene','image']);

export function TimelineComposition({timeline: rawTimeline,mediaBaseUrl,mediaToken}:{timeline:Timeline;mediaBaseUrl:string;mediaToken?:string}){
  const timeline=normalizeTimeline(rawTimeline);
  // `mediaToken` is the internal access token from the render route: the headless renderer has no
  // editor session cookie, so middleware would otherwise reject every asset with 401 UNAUTHENTICATED.
  const src=(asset:string)=>`${mediaBaseUrl}/media/${encodeURIComponent(timeline.projectId)}/${asset.split('/').map(encodeURIComponent).join('/')}${mediaToken?`?mediaToken=${encodeURIComponent(mediaToken)}`:''}`;
  // The scene backdrop is topic-derived and animated for the whole composition. It fills footage-free
  // options and the gaps between footage clips without asking Remotion for any media file.
  return <AbsoluteFill style={{backgroundColor:'black',overflow:'hidden'}}>
    <SceneBackdrop scene={timeline.scene}/>
    {timeline.tracks.video.map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><Footage clip={c} src={src(c.src)}/></Sequence>)}
    {/* Backdrops (painted scenes, image plates) sit behind B-roll and HyperFrames shots, which sit behind every other graphic. */}
    {timeline.tracks.motionGraphics.filter(c=>BACKDROP_PRESETS.has(c.preset)).map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><MotionGraphic clip={c} resolveSrc={src}/></Sequence>)}
    {timeline.tracks.broll.map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><Broll clip={c} src={src(c.src)}/></Sequence>)}
    <Vignette/>
    {timeline.tracks.motionGraphics.filter(c=>!BACKDROP_PRESETS.has(c.preset)).map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><MotionGraphic clip={c} resolveSrc={src}/></Sequence>)}
    {timeline.tracks.cartoons.map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><Cartoon clip={c} resolveSrc={src}/></Sequence>)}
    {timeline.tracks.captions.map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><Caption clip={c}/></Sequence>)}
    {timeline.tracks.audio.map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><Audio src={src(c.src)} volume={c.volume}/></Sequence>)}
  </AbsoluteFill>;
}

/**
 * Main footage with a responsive cut: the first frames punch in slightly (snap on the beat) and the
 * rest of the clip keeps a slow micro-zoom/pan so a held shot never looks frozen. Full-bleed cover
 * keeps the 9:16 frame edge-to-edge like TikTok/Reels instead of letterboxing it.
 */
function Footage({clip,src}:{clip:VideoClip;src:string}){
  const frame=useCurrentFrame();
  const {fps}=useVideoConfig();
  const camera=microCamera(frame,clip.durationInFrames);
  const snap=spring({frame,fps,config:{damping:16,stiffness:220,mass:0.4},durationInFrames:Math.max(3,Math.round(fps*0.26))});
  const scale=(clip.scale??1)*camera.scale*(1+(1-clamp(snap,0,1))*0.07);
  return <Video src={src} startFrom={clip.trimStartFrame} playbackRate={clip.speed??1} muted={false}
    style={{width:'100%',height:'100%',objectFit:'cover',transform:`scale(${scale}) translate(${camera.x}%, ${camera.y}%)`}}/>;
}

/** B-roll keeps its own gentle drift so a cutaway still has motion. */
function Broll({clip,src}:{clip:{durationInFrames:number;opacity:number;source?:'hyperframes'};src:string}){
  const frame=useCurrentFrame();
  // A HyperFrames shot already carries its own camera and edges: play it untouched, with short fades.
  if(clip.source==='hyperframes'){
    const fade=Math.min(6,Math.floor(clip.durationInFrames/4));
    const opacity=Math.min(fade?Math.min(1,frame/fade):1,fade?Math.min(1,(clip.durationInFrames-frame)/fade):1)*clip.opacity;
    return <Video src={src} muted style={{width:'100%',height:'100%',objectFit:'cover',opacity}}/>;
  }
  const camera=microCamera(frame,clip.durationInFrames);
  return <Video src={src} muted style={{width:'100%',height:'100%',objectFit:'cover',opacity:clip.opacity,transform:`scale(${camera.scale}) translate(${-camera.x}%, ${camera.y}%)`}}/>;
}

/** Soft edge shading: the frame reads deeper and overlay text keeps its contrast. */
function Vignette(){
  return <AbsoluteFill style={{background:'radial-gradient(ellipse at 50% 46%, rgba(0,0,0,0) 42%, rgba(0,0,0,.42) 100%)', pointerEvents:'none'}}/>;
}

/**
 * There is deliberately no built-in top progress bar any more: the old one painted the same rainbow
 * line on every render regardless of the brief. A progress bar is now only what the timeline itself
 * contains (the `progress` preset), so a composition without one really has none.
 */

/**
 * Film subtitle for cinematic/story briefs: sentence case, one calm fade, no colour pills, letter-
 * spaced serif in a soft shadow, sitting low in the safe zone like a trailer subtitle.
 */
function CinematicCaption({clip}:{clip:CaptionClip}){
  const frame=useCurrentFrame();
  const {fps,width}=useVideoConfig();
  const fade=Math.max(2,Math.round(fps*0.18));
  const opacity=interpolate(frame,[0,fade,Math.max(fade+1,clip.durationInFrames-fade),clip.durationInFrames],[0,1,1,0],{extrapolateLeft:'clamp',extrapolateRight:'clamp'});
  const rise=interpolate(frame,[0,fade*2],[8,0],{extrapolateLeft:'clamp',extrapolateRight:'clamp'});
  const fontSize=Math.round(width*0.046);
  return <AbsoluteFill style={{alignItems:'center',justifyContent:'flex-end',paddingBottom:`${100-SAFE_ZONE.bottom+3}%`}}>
    <div style={{position:'absolute',left:0,right:0,bottom:0,height:'26%',background:'linear-gradient(to top, rgba(0,0,0,.7), rgba(0,0,0,0))'}}/>
    <div style={{position:'relative',maxWidth:'80%',textAlign:'center',fontFamily:'Georgia, "Times New Roman", serif',fontSize,fontWeight:600,lineHeight:1.25,letterSpacing:0.6,color:'#f5efe6',textShadow:'0 2px 6px rgba(0,0,0,.95), 0 0 22px rgba(0,0,0,.7)',opacity,transform:`translateY(${rise}px)`}}>{clip.text}</div>
  </AbsoluteFill>;
}

/**
 * TikTok/Reels caption: 2-4 words per chunk, the word being spoken highlighted in a solid pill, a fast
 * pop on every new word, and the whole block kept in the middle-bottom safe zone — above the TikTok
 * action bar / IG caption UI and clear of the right-hand icon column and the top status bar.
 */
function Caption({clip}:{clip:CaptionClip}){
  const frame=useCurrentFrame();
  const {fps,width}=useVideoConfig();
  const words=clip.text.split(/\s+/).filter(Boolean);
  if(!words.length) return null;
  if(clip.style==='cinematic') return <CinematicCaption clip={clip}/>;
  const hormozi=clip.style==='hormozi';
  // The accent rotates per chunk inside one tight palette, so a run of captions is not the same
  // yellow pill on every line; the style (size, weight, position) stays constant for readability.
  const seed=Array.from(clip.id+clip.text).reduce((sum,char)=>((sum*31+char.charCodeAt(0))|0),7);
  const accents=hormozi?['#fde047','#fb923c','#a3e635']:['#22d3ee','#a3e635','#f0abfc'];
  const accent=accents[Math.abs(seed)%accents.length];
  // A short rise lands each chunk instead of swapping one static block for the next.
  const enter=spring({frame,fps,config:{damping:14,stiffness:190,mass:0.5},durationInFrames:Math.max(4,Math.round(fps*0.24))});
  const baseColor='#ffffff';
  const fontSize=Math.round(width*0.058);
  const total=Math.max(1,clip.durationInFrames);
  // Each word owns an equal slice of the caption's lifetime, so the highlight walks the chunk in sync
  // with the narration slice that produced it.
  const activeIndex=clamp(Math.floor((frame/Math.max(1,total))*words.length),0,words.length-1);
  return <AbsoluteFill style={{alignItems:'center',justifyContent:'flex-end',paddingBottom:`${100-SAFE_ZONE.bottom+4}%`}}>
    <div style={{position:'absolute',left:0,right:0,bottom:0,height:'30%',background:'linear-gradient(to top, rgba(0,0,0,.62), rgba(0,0,0,0))'}}/>
    <div style={{position:'relative',maxWidth:'82%',textAlign:'center',fontFamily:'"Arial Black", Arial, Helvetica, sans-serif',fontSize,fontWeight:900,textTransform:'uppercase',lineHeight:1.08,color:baseColor,letterSpacing:-0.5,textShadow:'0 4px 10px rgba(0,0,0,.85), 0 0 26px rgba(0,0,0,.55)',transform:`translateY(${(1-clamp(enter,0,1))*12}px)`}}>
      {words.map((word,index)=>{
        const delay=index*Math.max(1,Math.round(fps*0.06));
        const pop=spring({frame:frame-delay,fps,config:{damping:12,stiffness:220,mass:0.5},durationInFrames:Math.max(4,Math.round(fps*0.22))});
        const visible=clamp(pop,0,1);
        const active=index===activeIndex;
        // A real inline-block spacer between words keeps the gap even when the active word grows
        // into a pill (margin/padding alone collapse and words read as one long run).
        return <React.Fragment key={`${word}-${index}`}>
          {index>0?<span style={{display:'inline-block',width:'.3em',height:'1px'}}/>:null}
          <span style={{display:'inline-block',padding:active?'0 .12em':'0',borderRadius:fontSize*0.28,background:active?accent:'transparent',color:active?'#0b0b0f':baseColor,transform:`scale(${(0.86+0.14*visible)*(active?1.05:1)})`,opacity:visible,textShadow:active?'none':'inherit'}}>{word}</span>
        </React.Fragment>;
      })}
    </div>
  </AbsoluteFill>;
}
