import React from 'react';
import {Composition} from 'remotion';
import {normalizeTimeline, timelineDurationFrames, type Timeline} from '../types/timeline';
import {TimelineComposition} from './TimelineComposition';

export type RemotionInput = {timeline:Timeline; mediaBaseUrl:string; mediaToken?:string};
const placeholder=normalizeTimeline({projectId:'placeholder',name:'Preview',fps:30,width:1080,height:1920,paths:{linuxRoot:'',clientRoot:''},tracks:{video:[],broll:[],captions:[],audio:[],motionGraphics:[],cartoons:[]}});

export const Root:React.FC = () => <Composition id="Timeline" component={TimelineComposition} durationInFrames={1} fps={30} width={1080} height={1920} defaultProps={{timeline:placeholder,mediaBaseUrl:'',mediaToken:''}} calculateMetadata={({props})=>({durationInFrames:timelineDurationFrames(normalizeTimeline(props.timeline)),fps:props.timeline.fps,width:props.timeline.width,height:props.timeline.height})}/>;
