'use client';
import React from 'react';
import type {Timeline} from '@/types/timeline';
import {TimelineComposition} from '@/remotion/TimelineComposition';
export function Composition({timeline,mediaBaseUrl=''}:{timeline:Timeline;mediaBaseUrl?:string}){return <TimelineComposition timeline={timeline} mediaBaseUrl={mediaBaseUrl}/>}
