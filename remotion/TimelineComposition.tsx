import React from 'react';
import {AbsoluteFill, Audio, Sequence, Video, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {normalizeTimeline, timelineDurationFrames, type CaptionClip, type Timeline, type VideoClip} from '../types/timeline';
import {MotionGraphic} from './motion/MotionGraphic';
import {Cartoon} from './motion/Cartoon';
import {SAFE_ZONE, clamp, microCamera} from './motion/anim';

export function TimelineComposition({timeline: rawTimeline,mediaBaseUrl,mediaToken}:{timeline:Timeline;mediaBaseUrl:string;mediaToken?:string}){
  const timeline=normalizeTimeline(rawTimeline);
  // `mediaToken` is the internal access token from the render route: the headless renderer has no
  // editor session cookie, so middleware would otherwise reject every asset with 401 UNAUTHENTICATED.
  const src=(asset:string)=>`${mediaBaseUrl}/media/${encodeURIComponent(timeline.projectId)}/${asset.split('/').map(encodeURIComponent).join('/')}${mediaToken?`?mediaToken=${encodeURIComponent(mediaToken)}`:''}`;
  // Footage-free options have an empty video track; an animated gradient backdrop keeps them
  // renderable without asking Remotion for any media file.
  const hasFootage=timeline.tracks.video.length>0||timeline.tracks.broll.length>0;
  const durationFrames=timelineDurationFrames(timeline);
  return <AbsoluteFill style={{backgroundColor:'black',overflow:'hidden'}}>
    <Backdrop animated={!hasFootage}/>
    {timeline.tracks.video.map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><Footage clip={c} src={src(c.src)}/></Sequence>)}
    {timeline.tracks.broll.map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><Broll clip={c} src={src(c.src)}/></Sequence>)}
    <Vignette/>
    {timeline.tracks.motionGraphics.map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><MotionGraphic clip={c} resolveSrc={src}/></Sequence>)}
    {timeline.tracks.cartoons.map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><Cartoon clip={c} resolveSrc={src}/></Sequence>)}
    {timeline.tracks.captions.map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><Caption clip={c}/></Sequence>)}
    {timeline.tracks.audio.map(c=><Sequence key={c.id} from={c.startFrame} durationInFrames={c.durationInFrames} layout="none"><Audio src={src(c.src)} volume={c.volume}/></Sequence>)}
    <TopProgress durationInFrames={durationFrames}/>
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
function Broll({clip,src}:{clip:{durationInFrames:number;opacity:number};src:string}){
  const frame=useCurrentFrame();
  const camera=microCamera(frame,clip.durationInFrames);
  return <Video src={src} muted style={{width:'100%',height:'100%',objectFit:'cover',opacity:clip.opacity,transform:`scale(${camera.scale}) translate(${-camera.x}%, ${camera.y}%)`}}/>;
}

/** Slow drifting gradient + glow so a footage-free scene is never a flat, static colour. */
function Backdrop({animated}:{animated:boolean}){
  const frame=useCurrentFrame();
  const pan=animated?Math.sin(frame/150)*5:0;
  const zoom=animated?1.06+Math.sin(frame/230)*0.04:1;
  const glowX=animated?38+Math.sin(frame/110)*10:30;
  const glowY=animated?24+Math.cos(frame/140)*8:22;
  return <AbsoluteFill style={{transform:`translate(${pan}%, ${pan*0.6}%) scale(${zoom})`}}>
    <AbsoluteFill style={{background:'radial-gradient(circle at 30% 22%, #312e81 0%, #1e1b4b 42%, #0b0a17 100%)'}}/>
    <AbsoluteFill style={{background:`radial-gradient(circle at ${glowX}% ${glowY}%, rgba(34,211,238,.22) 0%, transparent 46%)`}}/>
    <AbsoluteFill style={{background:`radial-gradient(circle at ${100-glowX}% ${84-glowY}%, rgba(244,114,182,.18) 0%, transparent 44%)`}}/>
    {animated?<AbsoluteFill style={{background:'linear-gradient(200deg, rgba(163,230,53,.12) 0%, transparent 38%)',opacity:0.5+Math.sin(frame/70)*0.2}}/>:null}
  </AbsoluteFill>;
}

/** Soft edge shading: the frame reads deeper and overlay text keeps its contrast. */
function Vignette(){
  return <AbsoluteFill style={{background:'radial-gradient(ellipse at 50% 46%, rgba(0,0,0,0) 42%, rgba(0,0,0,.42) 100%)', pointerEvents:'none'}}/>;
}

/** Thin full-length progress line pinned to the very top edge, above the status-bar safe zone. */
function TopProgress({durationInFrames}:{durationInFrames:number}){
  const frame=useCurrentFrame();
  const progress=clamp(frame/Math.max(1,durationInFrames-1),0,1);
  return <AbsoluteFill style={{justifyContent:'flex-start',alignItems:'stretch',pointerEvents:'none'}}>
    <div style={{height:6,width:'100%',background:'rgba(255,255,255,.16)'}}>
      <div style={{height:'100%',width:`${progress*100}%`,background:'linear-gradient(90deg,#22d3ee,#a3e635,#f472b6)',borderRadius:'0 99px 99px 0',boxShadow:'0 0 16px rgba(34,211,238,.75)'}}/>
    </div>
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
  const hormozi=clip.style==='hormozi';
  const accent=hormozi?'#fde047':'#22d3ee';
  const baseColor='#ffffff';
  const fontSize=Math.round(width*0.058);
  const total=Math.max(1,clip.durationInFrames);
  // Each word owns an equal slice of the caption's lifetime, so the highlight walks the chunk in sync
  // with the narration slice that produced it.
  const activeIndex=clamp(Math.floor((frame/Math.max(1,total))*words.length),0,words.length-1);
  return <AbsoluteFill style={{alignItems:'center',justifyContent:'flex-end',paddingBottom:`${100-SAFE_ZONE.bottom+4}%`}}>
    <div style={{position:'absolute',left:0,right:0,bottom:0,height:'30%',background:'linear-gradient(to top, rgba(0,0,0,.62), rgba(0,0,0,0))'}}/>
    <div style={{position:'relative',maxWidth:'82%',textAlign:'center',fontFamily:'"Arial Black", Arial, Helvetica, sans-serif',fontSize,fontWeight:900,textTransform:'uppercase',lineHeight:1.08,color:baseColor,letterSpacing:-0.5,textShadow:'0 4px 10px rgba(0,0,0,.85), 0 0 26px rgba(0,0,0,.55)'}}>
      {words.map((word,index)=>{
        const delay=index*Math.max(1,Math.round(fps*0.06));
        const pop=spring({frame:frame-delay,fps,config:{damping:12,stiffness:220,mass:0.5},durationInFrames:Math.max(4,Math.round(fps*0.22))});
        const visible=clamp(pop,0,1);
        const active=index===activeIndex;
        return <span key={`${word}-${index}`} style={{display:'inline-block',margin:'0 .08em',padding:active?'0 .16em':'0',borderRadius:fontSize*0.28,background:active?accent:'transparent',color:active?'#0b0b0f':baseColor,transform:`scale(${(0.86+0.14*visible)*(active?1.05:1)})`,opacity:visible,textShadow:active?'none':'inherit'}}>{word}</span>;
      })}
    </div>
  </AbsoluteFill>;
}
