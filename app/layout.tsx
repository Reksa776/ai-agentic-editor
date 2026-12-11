import './globals.css';
import type { Metadata } from 'next';
export const metadata:Metadata={title:'Agentic Video Editor',description:'Local LAN AI video editing studio'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="id"><body>{children}</body></html>}
