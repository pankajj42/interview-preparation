import type { Metadata } from 'next';
import RevisionView from '@/components/RevisionView';

export const metadata: Metadata = { title: 'Revision' };
export default function Page() { return <RevisionView />; }
