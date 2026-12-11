import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import ffmpeg from 'fluent-ffmpeg';
import {ensureProject,projectDir,projectFilePath,readTimeline,writeTimeline,writeProjectJson} from './projects';
import {emptyTimeline} from '../types/timeline';
import {transcribeAudio} from './stt';
import {resolveFfmpegTools} from './executables';
import type {Transcript} from '../types/timeline';

/** Error carrying the HTTP status the ingest route should return. */
export class IngestError extends Error {
  status: number;
  code: 'DEPENDENCY' | 'MEDIA' | 'STT' | 'UNKNOWN';
  constructor(message: string, status: number, code: IngestError['code'] = 'MEDIA') {
    super(message);
    this.name = 'IngestError';
    this.status = status;
    this.code = code;
  }
}

const metadata=(file:string)=>new Promise<ffmpeg.FfprobeData>((resolve,reject)=>{
  ffmpeg.ffprobe(file,(error,data)=>error?reject(error):resolve(data));
});

export async function ingestProjectVideo(id:string,filename:string){
  await ensureProject(id);
  const root=projectDir(id);
  let src:string;
  try{
    src=projectFilePath(id,filename);
  }catch(error){
    throw new IngestError(`Invalid media path: ${error instanceof Error?error.message:String(error)}`,400,'MEDIA');
  }
  let realRoot:string,realSource:string;
  try{
    realRoot=await fs.realpath(root);
    realSource=await fs.realpath(src);
  }catch(error){
    if((error as NodeJS.ErrnoException)?.code==='ENOENT'){
      throw new IngestError(`Media file not found inside the project: ${filename}`,404,'MEDIA');
    }
    throw new IngestError(`Could not access ${filename}: ${error instanceof Error?error.message:String(error)}`,422,'MEDIA');
  }
  if(!realSource.startsWith(`${realRoot}${path.sep}`))throw new IngestError('Input video must resolve to a file inside the project directory',422,'MEDIA');

  let ffmpegPath:string,ffprobePath:string;
  try{
    ({ffmpeg:ffmpegPath,ffprobe:ffprobePath}=await resolveFfmpegTools());
  }catch(error){
    throw new IngestError(error instanceof Error?error.message:String(error),503,'DEPENDENCY');
  }
  ffmpeg.setFfmpegPath(ffmpegPath);
  ffmpeg.setFfprobePath(ffprobePath);

  let probe:ffmpeg.FfprobeData;
  try{probe=await metadata(realSource)}catch(error){
    throw new IngestError(`ffprobe could not read ${filename}: ${error instanceof Error?error.message:String(error)}. Confirm the file is a supported video and ffprobe is executable.`,422,'MEDIA');
  }
  const video=probe.streams.find(stream=>stream.codec_type==='video');
  const audioStream=probe.streams.find(stream=>stream.codec_type==='audio');
  const duration=Number(probe.format.duration??0);
  if(!video)throw new IngestError(`No video stream found in ${filename}`,422,'MEDIA');
  if(!audioStream)throw new IngestError(`No audio stream found in ${filename}; the configured STT pipeline needs an audio track.`,422,'MEDIA');
  if(!Number.isFinite(duration)||duration<=0)throw new IngestError(`ffprobe returned an invalid duration for ${filename}`,422,'MEDIA');

  const audio=path.join(root,'audio.wav');
  const temporaryAudio=path.join(root,`.audio-${process.pid}-${randomUUID()}.wav`);
  try{
    await new Promise<void>((resolve,reject)=>ffmpeg(realSource).noVideo().audioCodec('pcm_s16le').audioFrequency(16000).audioChannels(1).save(temporaryAudio).on('end',()=>resolve()).on('error',error=>reject(new IngestError(`FFmpeg audio extraction failed: ${error.message}`,422,'MEDIA'))));
    await fs.rename(temporaryAudio,audio);
  }catch(error){
    await fs.rm(temporaryAudio,{force:true}).catch(()=>{});
    if(error instanceof IngestError)throw error;
    throw new IngestError(`FFmpeg audio extraction failed for ${filename}: ${error instanceof Error?error.message:String(error)}`,422,'MEDIA');
  }

  let transcript:Transcript;
  try{transcript=await transcribeAudio(audio)}catch(error){
    const reason=error instanceof Error?error.message:String(error);
    transcript={words:[],fullText:'',language:'und',sttProvider:'unavailable'};
    const timeline=emptyTimeline(id,path.parse(filename).name,root);
    timeline.tracks.video=[{id:'source-1',src:filename.split(path.sep).join('/'),startFrame:0,durationInFrames:Math.round(duration*timeline.fps),trimStartFrame:0,trimEndFrame:0,scale:1}];
    await writeTimeline(id,timeline);
    await writeProjectJson(id,'transcript.json',{...transcript,sttStatus:'error',sttError:reason,audioFile:'audio.wav',sourceDurationSec:duration});
    throw new IngestError(`Media was ingested, but speech-to-text failed: ${reason}`,502,'STT');
  }

  const timeline=emptyTimeline(id,path.parse(filename).name,root);
  timeline.tracks.video=[{id:'source-1',src:filename.split(path.sep).join('/'),startFrame:0,durationInFrames:Math.round(duration*timeline.fps),trimStartFrame:0,trimEndFrame:0,scale:1}];
  await writeTimeline(id,timeline);
  await writeProjectJson(id,'transcript.json',{...transcript,sttStatus:'complete',audioFile:'audio.wav',sourceDurationSec:duration});
  return {timeline,metadata:{duration,width:video.width,height:video.height},transcript};
}

/** Ensure a project has a usable timeline even before ingest (used when creating from the UI). */
export async function ensureTimeline(id:string){
  const existing=await readTimeline(id).catch(()=>null);
  return existing;
}
